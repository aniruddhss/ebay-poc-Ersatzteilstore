import '../shared/constants.js';
import '../shared/url-utils.js';
import '../db/indexeddb.js';

const {
  JOB_STATUS,
  DOWNLOAD_STATUS,
  MSG,
  DEFAULT_OPTIONS,
  DOWNLOAD_ROOT,
  WATCHDOG_ALARM_NAME
} = globalThis.EbayScraperConstants;

const {
  detectStoreFromUrl,
  normalizePageUrl,
  sanitizePathSegment,
  guessExtensionFromUrl
} = globalThis.EbayUrlUtils;

const DB = globalThis.EbayScraperDB;

let activeRunnerJobId = null;
const pendingDownloadWaiters = new Map(); // downloadId -> { resolve, timer }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getActiveJobId() {
  const res = await chrome.storage.local.get('activeJobId');
  return res?.activeJobId || null;
}

async function setActiveJobId(jobId) {
  await chrome.storage.local.set({ activeJobId: jobId || null });
}

function broadcastJobState(job) {
  chrome.runtime.sendMessage({
    type: MSG.JOB_PROGRESS_EVENT,
    job
  }).catch(() => {
    // Popup/library UI may be closed; ignore no-receiver errors
  });
}

async function saveAndBroadcastJob(job) {
  const saved = await DB.saveJob(job);
  broadcastJobState(saved);
  return saved;
}

async function ensureContentScripts(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: MSG.PING });
    if (ping?.ok) return true;
  } catch {
    // Inject content scripts dynamically
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: [
      'src/shared/constants.js',
      'src/shared/url-utils.js',
      'src/content/extractor.js',
      'src/content/content-script.js'
    ]
  });

  // Verify ping after injection
  for (let i = 0; i < 5; i += 1) {
    try {
      const ping = await chrome.tabs.sendMessage(tabId, { type: MSG.PING });
      if (ping?.ok) return true;
    } catch {
      await sleep(150);
    }
  }
  throw new Error('Could not establish communication with eBay page content script.');
}

async function sendTabMessageWithEnsure(tabId, payload) {
  await ensureContentScripts(tabId);
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Tab content script did not reply within 18s'));
    }, 18000);

    try {
      chrome.tabs.sendMessage(tabId, payload, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          reject(new Error(lastErr.message || 'Message channel closed'));
        } else {
          resolve(response);
        }
      });
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    }
  });
}

async function navigateCrawlingTab(job, targetUrl) {
  let tabExists = false;
  let previousUrl = '';
  let alreadyLoadingTarget = false;
  if (job.crawlingTabId) {
    try {
      const existing = await chrome.tabs.get(job.crawlingTabId);
      tabExists = true;
      previousUrl = existing.url || existing.pendingUrl || '';
      if (existing.pendingUrl && normalizePageUrl(existing.pendingUrl) === normalizePageUrl(targetUrl)) {
        alreadyLoadingTarget = true;
      }
    } catch {
      tabExists = false;
    }
  }

  if (tabExists && previousUrl === targetUrl && !alreadyLoadingTarget) {
    const currentTab = await chrome.tabs.get(job.crawlingTabId);
    if (currentTab.status === 'complete') {
      await sleep(250);
      return currentTab;
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeTabId = tabExists ? job.crawlingTabId : null;
    const startedAt = Date.now();
    const timeoutMs = 45000;
    const expectingUrlChange = tabExists && !alreadyLoadingTarget && normalizePageUrl(previousUrl) !== normalizePageUrl(targetUrl);
    let sawNavigationActivity = !tabExists || alreadyLoadingTarget;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timed out waiting for page load after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const pollInterval = setInterval(async () => {
      if (settled || !activeTabId) return;
      try {
        const t = await chrome.tabs.get(activeTabId);
        const elapsed = Date.now() - startedAt;
        const urlChanged = !expectingUrlChange || normalizePageUrl(t.url || '') !== normalizePageUrl(previousUrl);
        if (t.status === 'loading') sawNavigationActivity = true;

        if (t.status === 'complete' && urlChanged && t.url && t.url !== 'about:blank') {
          finish(t);
          return;
        }

        // Background tabs (active: false) can be throttled by Chrome while slow ad pixels hang onload.
        // After 5s, check document.readyState directly via scripting.
        if (elapsed >= 5000 && urlChanged && t.url && t.url !== 'about:blank') {
          const probe = await chrome.scripting.executeScript({
            target: { tabId: activeTabId },
            func: () => ({
              readyState: document.readyState,
              hasMain: Boolean(document.body && document.body.children.length > 0)
            })
          }).catch(() => null);
          const state = probe?.[0]?.result;
          if (state && (state.readyState === 'complete' || (elapsed >= 8000 && state.readyState === 'interactive' && state.hasMain))) {
            finish(t);
          }
        }
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Crawling tab was closed'));
        }
      }
    }, 1000);

    function finish(tab) {
      if (settled) return;
      settled = true;
      cleanup();
      setTimeout(() => resolve(tab), 350);
    }

    function onUpdated(updatedTabId, changeInfo, tab) {
      if (!activeTabId || updatedTabId !== activeTabId) return;
      if (changeInfo.status === 'loading' || changeInfo.url) {
        sawNavigationActivity = true;
      }
      const urlChanged = !expectingUrlChange || normalizePageUrl(tab.url || '') !== normalizePageUrl(previousUrl);
      if (changeInfo.status === 'complete' && tab.url && tab.url !== 'about:blank' && (sawNavigationActivity || urlChanged)) {
        finish(tab);
      }
    }

    function onRemoved(removedTabId) {
      if (!activeTabId || removedTabId !== activeTabId) return;
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Crawling tab was closed'));
    }

    function cleanup() {
      clearTimeout(timer);
      clearInterval(pollInterval);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    if (!tabExists) {
      chrome.tabs.create({ url: targetUrl, active: false })
        .then(async (created) => {
          activeTabId = created.id;
          job.crawlingTabId = created.id;
          chrome.tabs.update(created.id, { autoDiscardable: false }).catch(() => {});
          await saveAndBroadcastJob(job);
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          }
        });
    } else if (!alreadyLoadingTarget) {
      chrome.tabs.update(activeTabId, { url: targetUrl }).catch((err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      });
    }
  });
}

async function interruptibleDelay(jobId, delayMs) {
  const step = 200;
  let elapsed = 0;
  while (elapsed < delayMs) {
    const latest = await DB.getJob(jobId);
    if (!latest || latest.currentStatus !== JOB_STATUS.RUNNING) {
      return false;
    }
    const chunk = Math.min(step, delayMs - elapsed);
    await sleep(chunk);
    elapsed += chunk;
  }
  const finalCheck = await DB.getJob(jobId);
  return Boolean(finalCheck && finalCheck.currentStatus === JOB_STATUS.RUNNING);
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || typeof delta.id !== 'number') return;
  const waiter = pendingDownloadWaiters.get(delta.id);
  if (!waiter) return;

  if (delta.state?.current === 'complete') {
    clearTimeout(waiter.timer);
    pendingDownloadWaiters.delete(delta.id);
    waiter.resolve({ ok: true, error: null });
  } else if (delta.state?.current === 'interrupted') {
    clearTimeout(waiter.timer);
    pendingDownloadWaiters.delete(delta.id);
    waiter.resolve({
      ok: false,
      error: delta.error?.current || 'Download interrupted'
    });
  }
});

function waitForChromeDownload(downloadId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingDownloadWaiters.delete(downloadId);
      resolve({ ok: false, error: 'Download timed out' });
    }, timeoutMs);

    pendingDownloadWaiters.set(downloadId, { resolve, timer });

    // Check immediately in case download already finished before listener attached
    chrome.downloads.search({ id: downloadId }).then((results) => {
      const item = results?.[0];
      if (!item) return;
      if (item.state === 'complete') {
        clearTimeout(timer);
        pendingDownloadWaiters.delete(downloadId);
        resolve({ ok: true, error: null });
      } else if (item.state === 'interrupted') {
        clearTimeout(timer);
        pendingDownloadWaiters.delete(downloadId);
        resolve({ ok: false, error: item.error || 'Download interrupted' });
      }
    }).catch(() => {});
  });
}

async function downloadSingleImageWithRetry(imgRecord, storeName, maxRetries = 2) {
  const storeFolder = sanitizePathSegment(storeName || imgRecord.storeId || 'ebay-store', 'ebay-store');
  const itemFolder = sanitizePathSegment(imgRecord.itemId, 'item');
  const posStr = String(imgRecord.imagePosition || 1).padStart(2, '0');
  const ext = guessExtensionFromUrl(imgRecord.imageUrl);
  const relativeFilename = `${DOWNLOAD_ROOT}/${storeFolder}/${itemFolder}/image-${posStr}.${ext}`;

  // If already successfully downloaded, avoid repeating the download
  if (imgRecord.downloadStatus === DOWNLOAD_STATUS.COMPLETED && imgRecord.localFilename) {
    return { ok: true, localFilename: imgRecord.localFilename };
  }

  await DB.updateImageRecord(imgRecord.id, {
    downloadStatus: DOWNLOAD_STATUS.DOWNLOADING,
    localFilename: relativeFilename,
    error: null
  });

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const downloadId = await chrome.downloads.download({
        url: imgRecord.imageUrl,
        filename: relativeFilename,
        conflictAction: 'overwrite',
        saveAs: false
      });

      const outcome = await waitForChromeDownload(downloadId, 30000);
      if (outcome.ok) {
        await DB.updateImageRecord(imgRecord.id, {
          downloadStatus: DOWNLOAD_STATUS.COMPLETED,
          localFilename: relativeFilename,
          downloadId,
          downloadedAt: new Date().toISOString(),
          error: null
        });
        return { ok: true, localFilename: relativeFilename };
      }
      lastError = outcome.error || 'Download failed';
    } catch (err) {
      lastError = err?.message || String(err);
    }

    if (attempt < maxRetries) {
      await sleep(500 * (attempt + 1));
    }
  }

  await DB.updateImageRecord(imgRecord.id, {
    downloadStatus: DOWNLOAD_STATUS.FAILED,
    localFilename: relativeFilename,
    error: lastError || 'Unknown download error'
  });
  return { ok: false, error: lastError || 'Unknown download error' };
}

async function downloadImagesForItems(job, itemIds) {
  if (!itemIds?.length) return;
  // If downloadImages option is not explicitly false, treat it as true
  if (job.options?.downloadImages === false) return;

  const pending = await DB.getPendingImagesForStoreOrItem(job.storeId, itemIds);
  for (const imgRecord of pending) {
    const latestJob = await DB.getJob(job.jobId);
    if (!latestJob || latestJob.currentStatus !== JOB_STATUS.RUNNING) {
      return;
    }

    job.currentActivity = `Downloading image ${imgRecord.imagePosition} for item ${imgRecord.itemId}...`;
    await saveAndBroadcastJob(job);

    const result = await downloadSingleImageWithRetry(imgRecord, job.storeName, 2);
    if (result.ok) {
      job.imagesDownloaded += 1;
    } else {
      job.failedImages += 1;
      job.errorLogs.push({
        timestamp: new Date().toISOString(),
        url: imgRecord.imageUrl,
        itemId: imgRecord.itemId,
        message: `Image download failed: ${result.error}`
      });
    }
    await saveAndBroadcastJob(job);
    await sleep(80);
  }
}

async function pauseJobWithError(job, errorMessage, url = '') {
  job.currentStatus = JOB_STATUS.PAUSED;
  job.errorMessage = errorMessage;
  job.currentActivity = `Paused: ${errorMessage}`;
  job.errorLogs.push({
    timestamp: new Date().toISOString(),
    url: url || job.currentPageUrl,
    itemId: null,
    message: errorMessage
  });
  await saveAndBroadcastJob(job);
}

async function runJobLoop(jobId) {
  if (activeRunnerJobId === jobId) return;
  activeRunnerJobId = jobId;

  await chrome.alarms.create(WATCHDOG_ALARM_NAME, { periodInMinutes: 1 });

  try {
    let job = await DB.getJob(jobId);
    if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

    const visitedSet = new Set((job.visitedPages || []).map((u) => normalizePageUrl(u)));
    const discoveredSet = new Set(job.discoveredItemIds || []);
    const galleryProcessedSet = new Set(job.galleryProcessedItemIds || []);

    // PHASE 1: Listing Pages & Pagination
    while (job.phase === 'scraping_listings') {
      job = await DB.getJob(jobId);
      if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

      const targetUrl = job.currentPageUrl;
      job.currentActivity = `Loading listing page ${job.pagesProcessed + 1}: ${targetUrl}`;
      await saveAndBroadcastJob(job);

      let loadedTab;
      try {
        loadedTab = await navigateCrawlingTab(job, targetUrl);
      } catch (err) {
        await pauseJobWithError(job, err?.message || 'Failed to load listing page', targetUrl);
        return;
      }

      // Refresh status after async navigation
      job = await DB.getJob(jobId);
      if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

      let extraction;
      try {
        extraction = await sendTabMessageWithEnsure(job.crawlingTabId, {
          type: MSG.EXTRACT_LISTING_PAGE
        });
      } catch (err) {
        await pauseJobWithError(job, err?.message || 'Failed to extract listing page DOM', targetUrl);
        return;
      }

      if (!extraction || !extraction.ok) {
        await pauseJobWithError(
          job,
          extraction?.error || 'eBay page could not be scraped cleanly.',
          loadedTab?.url || targetUrl
        );
        return;
      }

      // Check if store landing page should redirect to "Alle Artikel"
      if (job.pagesProcessed === 0 && extraction.allItemsCheck?.shouldRedirectToAllItems && extraction.allItemsCheck.allItemsUrl) {
        const allNorm = normalizePageUrl(extraction.allItemsCheck.allItemsUrl);
        if (!visitedSet.has(allNorm)) {
          visitedSet.add(normalizePageUrl(targetUrl));
          if (loadedTab?.url) visitedSet.add(normalizePageUrl(loadedTab.url));
          job.visitedPages = Array.from(visitedSet);

          if (extraction.store?.storeName && (!job.storeName || job.storeName === job.storeSlug)) {
            job.storeName = extraction.store.storeName;
          }
          await DB.upsertStore({
            storeId: job.storeId,
            storeName: job.storeName,
            storeUrl: job.startUrl,
            domain: extraction.store?.domain || 'www.ebay.de'
          });

          job.currentPageUrl = extraction.allItemsCheck.allItemsUrl;
          job.currentActivity = extraction.allItemsCheck.reason;
          await saveAndBroadcastJob(job);
          continue;
        }
      }

      // Update store name if DOM resolved a nicer name
      if (extraction.store?.storeName && (!job.storeName || job.storeName === job.storeSlug)) {
        job.storeName = extraction.store.storeName;
      }
      await DB.upsertStore({
        storeId: job.storeId,
        storeName: job.storeName,
        storeUrl: job.startUrl,
        domain: extraction.store?.domain || 'www.ebay.de'
      });

      const pageProducts = extraction.products || [];
      const pageFingerprint = pageProducts.map((p) => p.itemId).sort().join(',');

      // Duplicate page detection (same exact product set as previous page with 0 new items)
      let newOnPage = 0;
      const pageSavedIds = [];
      const maxProducts = Number(job.options?.maxProducts || 0);

      for (const item of pageProducts) {
        if (maxProducts > 0 && discoveredSet.size >= maxProducts && !discoveredSet.has(item.itemId)) {
          break;
        }
        const isNewInJob = !discoveredSet.has(item.itemId);
        if (isNewInJob) {
          discoveredSet.add(item.itemId);
          newOnPage += 1;
        }

        const upsertRes = await DB.upsertProduct({
          ...item,
          storeId: job.storeId,
          storeName: job.storeName || item.storeName
        });

        if (item.mainImageUrl) {
          await DB.upsertProductImages(item.itemId, job.storeId, [
            {
              imageUrl: item.mainImageUrl,
              imagePosition: 1,
              isPrimary: true
            }
          ]);
        }

        if (upsertRes.isNew || isNewInJob) {
          job.productsSaved += 1;
        }
        pageSavedIds.push(item.itemId);

        if (job.options?.fullGallery && !galleryProcessedSet.has(item.itemId)) {
          const alreadyQueued = job.pendingGalleryQueue.some((q) => q.itemId === item.itemId);
          if (!alreadyQueued) {
            job.pendingGalleryQueue.push({
              itemId: item.itemId,
              productUrl: upsertRes.product.productUrl,
              storeId: job.storeId,
              storeName: job.storeName
            });
          }
        }
      }

      job.discoveredItemIds = Array.from(discoveredSet);
      job.productsDiscovered = discoveredSet.size;
      await DB.recomputeStoreProductCount(job.storeId);

      // Download listing images progressively as items are discovered
      if (job.options?.downloadImages && pageSavedIds.length > 0) {
        await downloadImagesForItems(job, pageSavedIds);
      }

      // Record visited page
      visitedSet.add(normalizePageUrl(targetUrl));
      if (loadedTab?.url) visitedSet.add(normalizePageUrl(loadedTab.url));
      job.visitedPages = Array.from(visitedSet);
      job.lastCompletedPageUrl = targetUrl;
      job.pagesProcessed += 1;

      const isDuplicatePage =
        job.pagesProcessed > 1 &&
        Boolean(pageFingerprint) &&
        pageFingerprint === job.lastPageFingerprint &&
        newOnPage === 0;
      job.lastPageFingerprint = pageFingerprint;

      const reachedTestLimit = maxProducts > 0 && discoveredSet.size >= maxProducts;
      const nextUrl = extraction.pagination?.nextPageUrl || null;
      const nextNorm = nextUrl ? normalizePageUrl(nextUrl) : null;
      const isPaginationLoop = Boolean(nextNorm && visitedSet.has(nextNorm));

      if (reachedTestLimit || isDuplicatePage || !extraction.pagination?.hasNextPage || !nextUrl || isPaginationLoop) {
        job.phase = job.options?.fullGallery ? 'scraping_galleries' : 'done';
        job.currentActivity = isDuplicatePage
          ? 'Duplicate listing page detected; moving to next phase'
          : (isPaginationLoop
            ? 'Pagination loop prevented; listing discovery complete'
            : `Listing discovery complete (${job.pagesProcessed} pages, ${job.productsDiscovered} products)`);
        await saveAndBroadcastJob(job);
        break;
      }

      job.currentPageUrl = nextUrl;
      job.currentActivity = `Page ${job.pagesProcessed} saved (${job.productsDiscovered} products). Waiting before next page...`;
      await saveAndBroadcastJob(job);

      const shouldContinue = await interruptibleDelay(jobId, Number(job.options?.delayMs ?? 1200));
      if (!shouldContinue) return;
    }

    // PHASE 2: Product Detail Pages & Full Gallery Images
    while (job.phase === 'scraping_galleries') {
      job = await DB.getJob(jobId);
      if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

      if (!job.pendingGalleryQueue || job.pendingGalleryQueue.length === 0) {
        job.phase = 'done';
        await saveAndBroadcastJob(job);
        break;
      }

      const nextItem = job.pendingGalleryQueue[0];
      job.currentPageUrl = nextItem.productUrl;
      job.currentActivity = `Inspecting product gallery ${galleryProcessedSet.size + 1}/${job.productsDiscovered}: ${nextItem.itemId}`;
      await saveAndBroadcastJob(job);

      try {
        await navigateCrawlingTab(job, nextItem.productUrl);
      } catch (err) {
        await pauseJobWithError(job, err?.message || `Failed loading product ${nextItem.itemId}`, nextItem.productUrl);
        return;
      }

      job = await DB.getJob(jobId);
      if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

      let detail;
      try {
        detail = await sendTabMessageWithEnsure(job.crawlingTabId, {
          type: MSG.EXTRACT_PRODUCT_DETAIL
        });
      } catch (err) {
        detail = { ok: false, blocked: false, error: err?.message || 'Detail extraction failed' };
      }

      if (!detail?.ok) {
        if (detail?.blocked) {
          await pauseJobWithError(job, detail.error || 'Access challenge on product page', nextItem.productUrl);
          return;
        }
        job.failedProducts.push({
          itemId: nextItem.itemId,
          productUrl: nextItem.productUrl,
          message: detail?.error || 'Failed to extract product detail',
          timestamp: new Date().toISOString()
        });
        job.errorLogs.push({
          timestamp: new Date().toISOString(),
          url: nextItem.productUrl,
          itemId: nextItem.itemId,
          message: detail?.error || 'Failed to extract product detail'
        });
        // Still attempt to download listing thumbnail if available
        await downloadImagesForItems(job, [nextItem.itemId]);
      } else {
        await DB.upsertProduct({
          itemId: nextItem.itemId,
          storeId: job.storeId,
          storeName: job.storeName || detail.storeName,
          title: detail.title,
          price: detail.price,
          numericPrice: detail.numericPrice,
          currency: detail.currency,
          condition: detail.condition,
          availability: detail.availability,
          description: detail.description,
          productUrl: detail.productUrl || nextItem.productUrl,
          mainImageUrl: detail.galleryImages?.[0]?.imageUrl || '',
          galleryScraped: true
        });

        if (detail.galleryImages && detail.galleryImages.length > 0) {
          await DB.upsertProductImages(nextItem.itemId, job.storeId, detail.galleryImages);
        }

        await downloadImagesForItems(job, [nextItem.itemId]);
      }

      galleryProcessedSet.add(nextItem.itemId);
      job.galleryProcessedItemIds = Array.from(galleryProcessedSet);
      job.pendingGalleryQueue.shift();
      await saveAndBroadcastJob(job);

      if (job.pendingGalleryQueue.length > 0) {
        const shouldContinue = await interruptibleDelay(jobId, Math.max(500, Number(job.options?.delayMs ?? 1200)));
        if (!shouldContinue) return;
      }
    }

    // Final sweep for any remaining pending images in this job
    job = await DB.getJob(jobId);
    if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

    if (job.options?.downloadImages && job.discoveredItemIds?.length) {
      await downloadImagesForItems(job, job.discoveredItemIds);
    }

    job = await DB.getJob(jobId);
    if (!job || job.currentStatus !== JOB_STATUS.RUNNING) return;

    job.currentStatus = JOB_STATUS.COMPLETED;
    job.phase = 'done';
    const imgMsg = job.options?.downloadImages
      ? `${job.imagesDownloaded} images downloaded to disk`
      : 'image URLs collected (ready for Google Sheets/CSV export)';
    job.currentActivity = `Completed: ${job.productsDiscovered} products across ${job.pagesProcessed} pages, ${imgMsg}`;
    await DB.recomputeStoreProductCount(job.storeId);
    await saveAndBroadcastJob(job);

    if (job.crawlingTabId) {
      chrome.tabs.remove(job.crawlingTabId).catch(() => {});
    }
    await chrome.alarms.clear(WATCHDOG_ALARM_NAME);
  } finally {
    if (activeRunnerJobId === jobId) {
      activeRunnerJobId = null;
    }
  }
}

async function startScrape(optionsInput = {}) {
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab?.url) {
    throw new Error('No active browser tab detected.');
  }

  const detected = detectStoreFromUrl(activeTab.url);
  if (!detected.isStorePage) {
    throw new Error('The active tab is not an eBay Store page. Open an eBay store URL (e.g. ebay.de/str/...) first.');
  }

  // Stop any previously running job
  const prevJobId = await getActiveJobId();
  if (prevJobId) {
    const prevJob = await DB.getJob(prevJobId);
    if (prevJob && prevJob.currentStatus === JOB_STATUS.RUNNING) {
      prevJob.currentStatus = JOB_STATUS.STOPPED;
      prevJob.currentActivity = 'Stopped because a new scrape was started';
      await saveAndBroadcastJob(prevJob);
    }
  }

  // Try passive read-only extraction of the already-loaded active tab first
  // so we don't interfere with the user's tab or make a duplicate request for Page 1.
  let domStoreName = detected.storeNameGuess;
  let passivePage1 = null;
  try {
    const extraction = await sendTabMessageWithEnsure(activeTab.id, {
      type: MSG.EXTRACT_LISTING_PAGE,
      skipScroll: true
    });
    if (extraction?.ok) {
      passivePage1 = extraction;
      if (extraction.store?.storeName) {
        domStoreName = extraction.store.storeName;
      }
    }
  } catch {
    // Non-fatal: crawling tab will load and extract Page 1
  }

  const options = {
    ...DEFAULT_OPTIONS,
    ...optionsInput,
    downloadImages: optionsInput.downloadImages !== undefined ? Boolean(optionsInput.downloadImages) : DEFAULT_OPTIONS.downloadImages,
    fullGallery: optionsInput.fullGallery !== undefined ? Boolean(optionsInput.fullGallery) : true,
    delayMs: Math.max(300, Number(optionsInput.delayMs ?? DEFAULT_OPTIONS.delayMs)),
    maxProducts: Math.max(0, Number(optionsInput.maxProducts ?? 0))
  };

  await DB.upsertStore({
    storeId: detected.storeId,
    storeName: domStoreName,
    storeUrl: detected.canonicalStoreUrl || activeTab.url,
    domain: detected.domain
  });

  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const job = {
    jobId,
    storeId: detected.storeId,
    storeSlug: detected.storeSlug,
    storeName: domStoreName,
    startUrl: activeTab.url,
    currentPageUrl: activeTab.url,
    visitedPages: [],
    lastCompletedPageUrl: null,
    lastPageFingerprint: '',
    pagesProcessed: 0,
    productsDiscovered: 0,
    productsSaved: 0,
    discoveredItemIds: [],
    galleryProcessedItemIds: [],
    pendingGalleryQueue: [],
    imagesDownloaded: 0,
    failedImages: 0,
    currentStatus: JOB_STATUS.RUNNING,
    phase: 'scraping_listings',
    currentActivity: 'Starting scrape in dedicated crawling tab...',
    errorMessage: null,
    errorLogs: [],
    failedProducts: [],
    options,
    crawlingTabId: null,
    startedAt: now,
    updatedAt: now
  };

  // Seed Page 1 immediately if passive extraction succeeded on the active tab
  if (passivePage1 && (passivePage1.products?.length > 0 || passivePage1.allItemsCheck?.shouldRedirectToAllItems)) {
    if (passivePage1.allItemsCheck?.shouldRedirectToAllItems && passivePage1.allItemsCheck.allItemsUrl) {
      job.visitedPages = [normalizePageUrl(activeTab.url)];
      job.currentPageUrl = passivePage1.allItemsCheck.allItemsUrl;
      job.currentActivity = passivePage1.allItemsCheck.reason;
    } else {
      const discoveredSet = new Set();
      const pageSavedIds = [];
      for (const item of passivePage1.products || []) {
        if (options.maxProducts > 0 && discoveredSet.size >= options.maxProducts) break;
        discoveredSet.add(item.itemId);
        const upsertRes = await DB.upsertProduct({
          ...item,
          storeId: job.storeId,
          storeName: job.storeName || item.storeName
        });
        if (item.mainImageUrl) {
          await DB.upsertProductImages(item.itemId, job.storeId, [
            { imageUrl: item.mainImageUrl, imagePosition: 1, isPrimary: true }
          ]);
        }
        job.productsSaved += 1;
        pageSavedIds.push(item.itemId);
        if (options.fullGallery) {
          job.pendingGalleryQueue.push({
            itemId: item.itemId,
            productUrl: upsertRes.product.productUrl,
            storeId: job.storeId,
            storeName: job.storeName
          });
        }
      }
      job.discoveredItemIds = Array.from(discoveredSet);
      job.productsDiscovered = discoveredSet.size;
      job.pagesProcessed = 1;
      job.visitedPages = [normalizePageUrl(activeTab.url)];
      job.lastCompletedPageUrl = activeTab.url;
      job.lastPageFingerprint = (passivePage1.products || []).map((p) => p.itemId).sort().join(',');
      await DB.recomputeStoreProductCount(job.storeId);

      const reachedLimit = options.maxProducts > 0 && discoveredSet.size >= options.maxProducts;
      if (!reachedLimit && passivePage1.pagination?.hasNextPage && passivePage1.pagination?.nextPageUrl) {
        job.currentPageUrl = passivePage1.pagination.nextPageUrl;
        job.currentActivity = `Page 1 extracted (${discoveredSet.size} products). Opening crawling tab for page 2...`;
      } else {
        job.phase = options.fullGallery ? 'scraping_galleries' : 'downloading_only';
        job.currentActivity = `Page 1 extracted (${discoveredSet.size} products). Processing images...`;
      }
    }
  }

  await setActiveJobId(jobId);
  await saveAndBroadcastJob(job);

  // Start async loop
  runJobLoop(jobId).catch(async (err) => {
    const latest = await DB.getJob(jobId);
    if (latest && latest.currentStatus === JOB_STATUS.RUNNING) {
      await pauseJobWithError(latest, err?.message || String(err));
    }
  });

  return job;
}

async function pauseScrape(jobIdInput) {
  const jobId = jobIdInput || await getActiveJobId();
  const job = await DB.getJob(jobId);
  if (!job) throw new Error('No active scrape job found.');
  job.currentStatus = JOB_STATUS.PAUSED;
  job.currentActivity = 'Paused by user';
  await chrome.alarms.clear(WATCHDOG_ALARM_NAME);
  return await saveAndBroadcastJob(job);
}

async function resumeScrape(jobIdInput) {
  const jobId = jobIdInput || await getActiveJobId();
  const job = await DB.getJob(jobId);
  if (!job) throw new Error('No scrape job found to resume.');
  if (job.currentStatus === JOB_STATUS.COMPLETED || job.currentStatus === JOB_STATUS.STOPPED) {
    throw new Error(`Cannot resume a job with status "${job.currentStatus}".`);
  }

  job.currentStatus = JOB_STATUS.RUNNING;
  job.errorMessage = null;
  job.currentActivity = 'Resuming scrape...';
  await setActiveJobId(job.jobId);
  await saveAndBroadcastJob(job);

  runJobLoop(job.jobId).catch(async (err) => {
    const latest = await DB.getJob(job.jobId);
    if (latest && latest.currentStatus === JOB_STATUS.RUNNING) {
      await pauseJobWithError(latest, err?.message || String(err));
    }
  });

  return job;
}

async function stopScrape(jobIdInput) {
  const jobId = jobIdInput || await getActiveJobId();
  const job = await DB.getJob(jobId);
  if (!job) throw new Error('No scrape job found.');
  job.currentStatus = JOB_STATUS.STOPPED;
  job.currentActivity = 'Stopped by user';
  await chrome.alarms.clear(WATCHDOG_ALARM_NAME);
  if (job.crawlingTabId) {
    chrome.tabs.remove(job.crawlingTabId).catch(() => {});
  }
  return await saveAndBroadcastJob(job);
}

async function recoverRunningJobIfNeeded() {
  try {
    const jobId = await getActiveJobId();
    if (!jobId) return;
    const job = await DB.getJob(jobId);
    if (job && job.currentStatus === JOB_STATUS.RUNNING && activeRunnerJobId !== jobId) {
      job.currentActivity = 'Recovering interrupted scrape job...';
      await saveAndBroadcastJob(job);
      runJobLoop(jobId).catch(async (err) => {
        const latest = await DB.getJob(jobId);
        if (latest && latest.currentStatus === JOB_STATUS.RUNNING) {
          await pauseJobWithError(latest, err?.message || String(err));
        }
      });
    }
  } catch {
    // Ignore startup recovery errors
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === WATCHDOG_ALARM_NAME) {
    recoverRunningJobIfNeeded();
  }
});

chrome.runtime.onStartup.addListener(() => {
  recoverRunningJobIfNeeded();
});

// Trigger recovery on service worker wakeup
recoverRunningJobIfNeeded();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    try {
      if (message.type === MSG.GET_ACTIVE_TAB_INFO) {
        const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (!activeTab?.url) {
          sendResponse({ ok: true, tabUrl: '', detected: detectStoreFromUrl('') });
          return;
        }
        const detected = detectStoreFromUrl(activeTab.url);
        let storeName = detected.storeNameGuess;
        if (detected.isStorePage) {
          try {
            const ctx = await sendTabMessageWithEnsure(activeTab.id, { type: MSG.INSPECT_STORE_CONTEXT });
            if (ctx?.ok && ctx.store?.storeName) storeName = ctx.store.storeName;
          } catch {
            // Fallback to URL-derived store name
          }
        }
        sendResponse({
          ok: true,
          tabId: activeTab.id,
          tabUrl: activeTab.url,
          tabTitle: activeTab.title || '',
          detected: { ...detected, storeName }
        });
        return;
      }

      if (message.type === MSG.START_SCRAPE) {
        const job = await startScrape(message.options || {});
        sendResponse({ ok: true, job });
        return;
      }

      if (message.type === MSG.PAUSE_SCRAPE) {
        const job = await pauseScrape(message.jobId);
        sendResponse({ ok: true, job });
        return;
      }

      if (message.type === MSG.RESUME_SCRAPE) {
        const job = await resumeScrape(message.jobId);
        sendResponse({ ok: true, job });
        return;
      }

      if (message.type === MSG.STOP_SCRAPE) {
        const job = await stopScrape(message.jobId);
        sendResponse({ ok: true, job });
        return;
      }

      if (message.type === MSG.GET_JOB_STATE) {
        const activeJobId = await getActiveJobId();
        const activeJob = activeJobId ? await DB.getJob(activeJobId) : null;
        const allJobs = await DB.getAllJobs();
        const stats = await DB.getStats();
        sendResponse({
          ok: true,
          activeJob: activeJob || allJobs[0] || null,
          jobs: allJobs.slice(0, 10),
          stats
        });
        return;
      }

      if (message.type === MSG.CLEAR_ALL_DATA) {
        const activeJobId = await getActiveJobId();
        if (activeJobId) {
          try {
            await stopScrape(activeJobId);
          } catch {
            // Ignore if already stopped
          }
        }
        await setActiveJobId(null);
        await DB.clearAllData();
        broadcastJobState(null);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === MSG.CLEAR_STORE_DATA) {
        const storeId = message.storeId;
        const activeJobId = await getActiveJobId();
        if (activeJobId) {
          const activeJob = await DB.getJob(activeJobId);
          if (activeJob && activeJob.storeId === storeId) {
            try {
              await stopScrape(activeJobId);
            } catch {}
            await setActiveJobId(null);
          }
        }
        await DB.clearStoreData(storeId);
        const stats = await DB.getStats();
        sendResponse({ ok: true, stats });
        return;
      }

      if (message.type === MSG.DELETE_PRODUCT) {
        await DB.deleteProduct(message.itemId);
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true;
});
