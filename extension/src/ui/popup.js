import '../shared/constants.js';
import '../shared/url-utils.js';
import '../db/indexeddb.js';
import './library-view.js';

const { MSG, JOB_STATUS } = globalThis.EbayScraperConstants;
const DB = globalThis.EbayScraperDB;

const tabBtns = document.querySelectorAll('.tab-btn');
const tabScraper = document.getElementById('tab-scraper');
const tabLibrary = document.getElementById('tab-library');
const popupLibCountPill = document.getElementById('popupLibCountPill');
const storeStatusBadge = document.getElementById('storeStatusBadge');
const detectedStoreName = document.getElementById('detectedStoreName');
const detectedUrl = document.getElementById('detectedUrl');
const recheckTabBtn = document.getElementById('recheckTabBtn');
const startScrapeBtn = document.getElementById('startScrapeBtn');
const downloadImagesToggle = document.getElementById('downloadImagesToggle');
const fullGalleryToggle = document.getElementById('fullGalleryToggle');
const delayMsInput = document.getElementById('delayMsInput');
const maxProductsInput = document.getElementById('maxProductsInput');
const pauseBtn = document.getElementById('pauseBtn');
const resumeBtn = document.getElementById('resumeBtn');
const stopBtn = document.getElementById('stopBtn');
const jobStatusBadge = document.getElementById('jobStatusBadge');
const phaseStep1 = document.getElementById('phaseStep1');
const phaseStep2 = document.getElementById('phaseStep2');
const phaseStep3 = document.getElementById('phaseStep3');
const progStore = document.getElementById('progStore');
const progPageUrl = document.getElementById('progPageUrl');
const progPages = document.getElementById('progPages');
const progDiscovered = document.getElementById('progDiscovered');
const progSaved = document.getElementById('progSaved');
const progImgOk = document.getElementById('progImgOk');
const progImgFail = document.getElementById('progImgFail');
const progProdFail = document.getElementById('progProdFail');
const progActivity = document.getElementById('progActivity');
const progErrorBox = document.getElementById('progErrorBox');
const progErrorMsg = document.getElementById('progErrorMsg');
const progErrorList = document.getElementById('progErrorList');
const openSidePanelBtn = document.getElementById('openSidePanelBtn');
const openLibraryTabBtn = document.getElementById('openLibraryTabBtn');

let currentJob = null;
let libraryHandle = null;

function setStatusBadge(el, status) {
  el.className = 'badge';
  if (status === JOB_STATUS.RUNNING) el.classList.add('badge-info');
  else if (status === JOB_STATUS.COMPLETED) el.classList.add('badge-success');
  else if (status === JOB_STATUS.PAUSED) el.classList.add('badge-warn');
  else if (status === JOB_STATUS.ERROR || status === JOB_STATUS.STOPPED) el.classList.add('badge-danger');
  else el.classList.add('badge-neutral');
  el.textContent = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Idle';
}

function updatePhaseTrack(job) {
  [phaseStep1, phaseStep2, phaseStep3].forEach((el) => {
    el.className = 'phase-step';
  });
  if (!job) return;

  if (job.currentStatus === JOB_STATUS.COMPLETED) {
    phaseStep1.classList.add('done');
    phaseStep2.classList.add('done');
    phaseStep3.classList.add('done');
    return;
  }

  if (job.phase === 'scraping_listings') {
    phaseStep1.classList.add('active');
  } else if (job.phase === 'scraping_galleries') {
    phaseStep1.classList.add('done');
    phaseStep2.classList.add('active');
  } else if (job.phase === 'downloading_only' || job.phase === 'done') {
    phaseStep1.classList.add('done');
    phaseStep2.classList.add('done');
    phaseStep3.classList.add('active');
  }
}

function renderJob(job) {
  currentJob = job;
  updatePhaseTrack(job);

  if (!job) {
    setStatusBadge(jobStatusBadge, null);
    pauseBtn.disabled = true;
    resumeBtn.disabled = true;
    stopBtn.disabled = true;
    return;
  }

  setStatusBadge(jobStatusBadge, job.currentStatus);
  progStore.textContent = job.storeName || job.storeId || '—';
  progPageUrl.textContent = job.currentPageUrl || '—';
  progPageUrl.title = job.currentPageUrl || '';
  progPages.textContent = String(job.pagesProcessed || 0);
  progDiscovered.textContent = String(job.productsDiscovered || 0);
  progSaved.textContent = String(job.productsSaved || 0);
  progImgOk.textContent = String(job.imagesDownloaded || 0);
  progImgFail.textContent = String(job.failedImages || 0);
  progProdFail.textContent = String((job.failedProducts || []).length);
  progActivity.textContent = job.currentActivity || '—';

  const isRunning = job.currentStatus === JOB_STATUS.RUNNING;
  const isPaused = job.currentStatus === JOB_STATUS.PAUSED;

  pauseBtn.disabled = !isRunning;
  resumeBtn.disabled = !isPaused;
  stopBtn.disabled = !(isRunning || isPaused);

  const errors = job.errorLogs || [];
  if (job.errorMessage || errors.length > 0) {
    progErrorBox.classList.remove('hidden');
    progErrorMsg.textContent = job.errorMessage || `${errors.length} error(s) recorded`;
    progErrorList.innerHTML = errors
      .slice(-8)
      .reverse()
      .map((e) => `<li>${e.itemId ? `[${e.itemId}] ` : ''}${e.message}</li>`)
      .join('');
  } else {
    progErrorBox.classList.add('hidden');
  }
}

async function detectActiveTab() {
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_ACTIVE_TAB_INFO });
    if (!res?.ok) throw new Error(res?.error || 'Could not inspect active tab');

    detectedUrl.textContent = res.tabUrl || '—';
    detectedUrl.title = res.tabUrl || '';
    const d = res.detected || {};

    if (d.isStorePage) {
      storeStatusBadge.className = 'badge badge-success';
      storeStatusBadge.innerHTML = `<span class="badge-dot"></span>Store Ready`;
      detectedStoreName.textContent = d.storeName || d.storeSlug || 'eBay Store';
      startScrapeBtn.disabled = false;
    } else if (d.isEbay) {
      storeStatusBadge.className = 'badge badge-warn';
      storeStatusBadge.innerHTML = `<span class="badge-dot"></span>eBay (${d.kind})`;
      detectedStoreName.textContent = 'Navigate to a store page (/str/...)';
      startScrapeBtn.disabled = true;
    } else {
      storeStatusBadge.className = 'badge badge-danger';
      storeStatusBadge.innerHTML = `<span class="badge-dot"></span>Not eBay`;
      detectedStoreName.textContent = 'Open an eBay store tab';
      startScrapeBtn.disabled = true;
    }
  } catch (err) {
    storeStatusBadge.className = 'badge badge-danger';
    storeStatusBadge.textContent = 'Tab error';
    detectedUrl.textContent = err?.message || String(err);
    startScrapeBtn.disabled = true;
  }
}

async function refreshJobState() {
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_JOB_STATE });
    if (res?.ok) {
      renderJob(res.activeJob);
      if (res.stats && typeof res.stats.productCount === 'number') {
        popupLibCountPill.textContent = String(res.stats.productCount);
      }
    } else {
      const stats = await DB.getStats();
      popupLibCountPill.textContent = String(stats.productCount || 0);
    }
  } catch {
    // Ignore transient wakeup errors
  }
}

for (const btn of tabBtns) {
  btn.addEventListener('click', async () => {
    const target = btn.getAttribute('data-tab');
    for (const b of tabBtns) b.classList.toggle('active', b === btn);
    tabScraper.classList.toggle('hidden', target !== 'scraper');
    tabLibrary.classList.toggle('hidden', target !== 'library');

    if (target === 'library') {
      if (!libraryHandle) {
        libraryHandle = await globalThis.EbayLibraryView.mountLibrary(document.getElementById('popupLibraryMount'));
      } else {
        await libraryHandle.refresh();
      }
    }
  });
}

recheckTabBtn.addEventListener('click', () => detectActiveTab());

startScrapeBtn.addEventListener('click', async () => {
  startScrapeBtn.disabled = true;
  progErrorBox.classList.add('hidden');
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.START_SCRAPE,
      options: {
        downloadImages: Boolean(downloadImagesToggle.checked),
        fullGallery: fullGalleryToggle.checked,
        delayMs: parseInt(delayMsInput.value, 10) || 1200,
        maxProducts: parseInt(maxProductsInput.value, 10) || 0
      }
    });
    if (!res?.ok) throw new Error(res?.error || 'Failed to start scrape');
    renderJob(res.job);
  } catch (err) {
    progErrorBox.classList.remove('hidden');
    progErrorMsg.textContent = err?.message || String(err);
  } finally {
    await detectActiveTab();
  }
});

pauseBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.PAUSE_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJob(res.job);
});

resumeBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.RESUME_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJob(res.job);
});

stopBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.STOP_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJob(res.job);
});

openLibraryTabBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/library.html') });
});

openSidePanelBtn.addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.windowId && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      window.close();
    }
  } catch {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/library.html') });
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === MSG.JOB_PROGRESS_EVENT && message.job) {
    renderJob(message.job);
    refreshJobState();
    if (!tabLibrary.classList.contains('hidden') && libraryHandle) {
      libraryHandle.refresh();
    }
  }
});

// Initialize
detectActiveTab();
refreshJobState();
setInterval(refreshJobState, 2000);
