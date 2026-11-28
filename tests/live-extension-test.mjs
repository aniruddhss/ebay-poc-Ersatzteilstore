import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const EXTENSION_PATH = path.resolve('D:/ebaypoc/extension');
const PROFILE_DIR = path.resolve('D:/ebaypoc/.test-chrome-profile');
const STORES = [
  'https://www.ebay.de/str/etvggmbhersatzteilehausgerate',
  'https://www.ebay.de/str/k11ersatzteilshop',
  'https://www.ebay.de/str/ersatzteilwelt24'
];

async function launchBrowserWithExtension(cleanProfile = false) {
  if (cleanProfile && fs.existsSync(PROFILE_DIR)) {
    fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  const executablePath = path.join(
    process.env.LOCALAPPDATA || '',
    'ms-playwright',
    'chromium-1234',
    'chrome-win64',
    'chrome.exe'
  );

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    executablePath: fs.existsSync(executablePath) ? executablePath : undefined,
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-first-run',
      '--no-default-browser-check'
    ],
    viewport: { width: 1280, height: 860 }
  });

  let sw = context.serviceWorkers()[0];
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  }
  const extensionId = new URL(sw.url()).host;
  return { context, sw, extensionId };
}

async function waitForJobFinish(sw, jobId, maxWaitMs = 120000) {
  const deadline = Date.now() + maxWaitMs;
  let finalJob = null;
  let lastLog = '';
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    finalJob = await sw.evaluate((jid) => globalThis.EbayScraperDB.getJob(jid), jobId);
    if (!finalJob) break;
    const summary = `status=${finalJob.currentStatus} phase=${finalJob.phase} pages=${finalJob.pagesProcessed} discovered=${finalJob.productsDiscovered} saved=${finalJob.productsSaved} imgOk=${finalJob.imagesDownloaded} imgFail=${finalJob.failedImages} | ${finalJob.currentActivity}`;
    if (summary !== lastLog) {
      console.log('  [progress]', summary);
      lastLog = summary;
    }
    if (['completed', 'paused', 'stopped', 'error'].includes(finalJob.currentStatus)) {
      break;
    }
  }
  return finalJob;
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push({ path: full, size: fs.statSync(full).size });
  }
  return out;
}

async function runLiveTest() {
  console.log('Launching Chromium with unpacked extension:', EXTENSION_PATH);
  let { context, sw, extensionId } = await launchBrowserWithExtension(true);
  console.log('Loaded extension ID:', extensionId);

  const results = [];

  try {
    const storePage = await context.newPage();

    for (const storeUrl of STORES) {
      console.log('\n========================================');
      console.log('Testing store:', storeUrl);
      await storePage.goto(storeUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await storePage.waitForTimeout(2500);
      await storePage.bringToFront();

      const pageDiag = await storePage.evaluate(() => ({
        title: document.title,
        url: window.location.href,
        bodySnippet: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300)
      }));
      console.log('Page title:', pageDiag.title);
      console.log('Final URL:', pageDiag.url);

      const activeDetection = await sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return {
          tabUrl: tab?.url || '',
          detected: globalThis.EbayUrlUtils.detectStoreFromUrl(tab?.url || '')
        };
      });
      console.log('Active tab detection:', JSON.stringify(activeDetection.detected));

      const extractCheck = await sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: [
            'src/shared/constants.js',
            'src/shared/url-utils.js',
            'src/content/extractor.js',
            'src/content/content-script.js'
          ]
        }).catch(() => {});
        return await chrome.tabs.sendMessage(tab.id, {
          type: globalThis.EbayScraperConstants.MSG.EXTRACT_LISTING_PAGE
        });
      });

      if (!extractCheck?.ok) {
        console.log('Blocked or error on store:', extractCheck?.error);
        console.log('Body snippet:', pageDiag.bodySnippet);
        results.push({
          storeUrl,
          accessible: false,
          blocked: Boolean(extractCheck?.blocked),
          error: extractCheck?.error || 'Unknown error',
          title: pageDiag.title,
          bodySnippet: pageDiag.bodySnippet
        });
        continue;
      }

      const p1Count = extractCheck.products?.length || 0;
      console.log('Initial extraction:', {
        storeName: extractCheck.store?.storeName,
        cardsFound: p1Count,
        hasNextPage: extractCheck.pagination?.hasNextPage,
        nextPageUrl: extractCheck.pagination?.nextPageUrl
      });

      const libPage = await context.newPage();
      await libPage.goto(`chrome-extension://${extensionId}/src/ui/popup.html`, { waitUntil: 'domcontentloaded' });

      // Step 1: Verify multi-page pagination (page 1 -> page 2)
      const paginationLimit = p1Count > 0 ? p1Count + 10 : 58;
      console.log(`Phase A: Pagination scrape test (maxProducts=${paginationLimit}, fullGallery=false)...`);
      await storePage.bringToFront();
      const startPageJob = await libPage.evaluate(async (maxProducts) => {
        return await chrome.runtime.sendMessage({
          type: 'EBAY_SCRAPER_START_SCRAPE',
          options: {
            fullGallery: false,
            delayMs: 800,
            maxProducts,
            downloadImages: false
          }
        });
      }, paginationLimit);

      const pageJobResult = await waitForJobFinish(sw, startPageJob.job.jobId, 120000);

      // Step 2: Verify full gallery + Chrome downloads (3 items)
      console.log('Phase B: Full gallery + image download test (maxProducts=3, fullGallery=true)...');
      await storePage.bringToFront();
      const startGalleryJob = await libPage.evaluate(async () => {
        return await chrome.runtime.sendMessage({
          type: 'EBAY_SCRAPER_START_SCRAPE',
          options: {
            fullGallery: true,
            delayMs: 1000,
            maxProducts: 3,
            downloadImages: true
          }
        });
      });

      const galleryJobResult = await waitForJobFinish(sw, startGalleryJob.job.jobId, 120000);

      const dbBeforeDedup = await sw.evaluate(async (sid) => {
        const prods = await globalThis.EbayScraperDB.getProducts({ storeId: sid, limit: 500 });
        return prods.total;
      }, pageJobResult.storeId);

      // Step 3: Verify deduplication on repeat scrape
      console.log('Phase C: Re-scrape deduplication verification (maxProducts=5)...');
      await storePage.bringToFront();
      const startDedupJob = await libPage.evaluate(async () => {
        return await chrome.runtime.sendMessage({
          type: 'EBAY_SCRAPER_START_SCRAPE',
          options: {
            fullGallery: false,
            delayMs: 500,
            maxProducts: 5,
            downloadImages: false
          }
        });
      });
      await waitForJobFinish(sw, startDedupJob.job.jobId, 60000);

      const dbAfter = await sw.evaluate(async (sid) => {
        const prods = await globalThis.EbayScraperDB.getProducts({ storeId: sid, limit: 500 });
        const stats = await globalThis.EbayScraperDB.getStats();
        // Find a product with galleryScraped === true
        const galleryItem = prods.items.find((p) => p.galleryScraped) || prods.items[0];
        const detail = galleryItem ? await globalThis.EbayScraperDB.getProductWithImages(galleryItem.itemId) : null;
        return { totalForStore: prods.total, stats, detail };
      }, pageJobResult.storeId);

      await libPage.close();

      results.push({
        storeUrl,
        accessible: true,
        storeId: pageJobResult.storeId,
        storeName: pageJobResult.storeName,
        paginationTest: {
          status: pageJobResult.currentStatus,
          pagesProcessed: pageJobResult.pagesProcessed,
          productsDiscovered: pageJobResult.productsDiscovered,
          errorMessage: pageJobResult.errorMessage
        },
        galleryAndDownloadTest: {
          status: galleryJobResult.currentStatus,
          productsDiscovered: galleryJobResult.productsDiscovered,
          imagesDownloaded: galleryJobResult.imagesDownloaded,
          failedImages: galleryJobResult.failedImages,
          errorMessage: galleryJobResult.errorMessage
        },
        dbTotalBeforeDedup: dbBeforeDedup,
        dbTotalAfterDedup: dbAfter.totalForStore,
        sampleGalleryProduct: dbAfter.detail
          ? {
              itemId: dbAfter.detail.product.itemId,
              title: dbAfter.detail.product.title,
              price: dbAfter.detail.product.price,
              condition: dbAfter.detail.product.condition,
              galleryScraped: dbAfter.detail.product.galleryScraped,
              imageCount: dbAfter.detail.images.length,
              images: dbAfter.detail.images.map((im) => ({
                pos: im.imagePosition,
                status: im.downloadStatus,
                localFilename: im.localFilename
              }))
            }
          : null
      });
    }

    // Step 4: Verify IndexedDB persistence across Chrome restart
    console.log('\n========================================');
    console.log('Closing Chromium and reopening to verify IndexedDB persistence...');
    await context.close();

    const reopened = await launchBrowserWithExtension(false);
    context = reopened.context;
    sw = reopened.sw;
    extensionId = reopened.extensionId;

    const libCheckPage = await context.newPage();
    await libCheckPage.goto(`chrome-extension://${extensionId}/src/ui/library.html`, { waitUntil: 'domcontentloaded' });
    await libCheckPage.waitForTimeout(1500);
    const persistedStats = await libCheckPage.evaluate(async () => ({
      storesText: document.getElementById('libStatStores')?.textContent,
      productsText: document.getElementById('libStatProducts')?.textContent,
      imagesText: document.getElementById('libStatImages')?.textContent,
      dbStats: await globalThis.EbayScraperDB.getStats()
    }));

    const dlRoot = path.join(os.homedir(), 'Downloads', 'ebay-store-scraper');
    const downloadedFiles = listFilesRecursive(dlRoot);

    console.log('\n=== SUMMARY ===');
    console.log(JSON.stringify({
      results,
      persistedStats,
      downloadedFilesCount: downloadedFiles.length,
      downloadedFilesSample: downloadedFiles.slice(0, 10)
    }, null, 2));
  } finally {
    await context.close().catch(() => {});
  }
}

runLiveTest().catch((err) => {
  console.error('Live test failed:', err);
  process.exit(1);
});
