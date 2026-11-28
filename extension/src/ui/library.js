import '../shared/constants.js';
import '../shared/url-utils.js';
import '../db/indexeddb.js';
import './library-view.js';

const { MSG, JOB_STATUS } = globalThis.EbayScraperConstants;

const banner = document.getElementById('liveJobBanner');
const bannerStore = document.getElementById('bannerStore');
const bannerStatus = document.getElementById('bannerStatus');
const bannerActivity = document.getElementById('bannerActivity');
const bannerCounts = document.getElementById('bannerCounts');
const bannerPauseBtn = document.getElementById('bannerPauseBtn');
const bannerResumeBtn = document.getElementById('bannerResumeBtn');
const bannerStopBtn = document.getElementById('bannerStopBtn');
const sideScrapeBtn = document.getElementById('sideScrapeBtn');
const refreshBtn = document.getElementById('refreshBtn');

let libraryHandle = null;
let currentJob = null;

function renderJobBanner(job) {
  currentJob = job;
  if (!job) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  bannerStore.textContent = job.storeName || job.storeId;
  bannerStatus.textContent = job.currentStatus
    ? job.currentStatus.charAt(0).toUpperCase() + job.currentStatus.slice(1)
    : 'Idle';
  bannerStatus.className = 'badge ' + (
    job.currentStatus === JOB_STATUS.COMPLETED ? 'badge-success' :
    job.currentStatus === JOB_STATUS.PAUSED ? 'badge-warn' :
    (job.currentStatus === JOB_STATUS.ERROR || job.currentStatus === JOB_STATUS.STOPPED) ? 'badge-danger' : 'badge-info'
  );
  bannerActivity.textContent = job.currentActivity || '';
  bannerCounts.textContent = `Pages: ${job.pagesProcessed || 0} · Products: ${job.productsDiscovered || 0} · Images: ${job.imagesDownloaded || 0}`;

  const isRunning = job.currentStatus === JOB_STATUS.RUNNING;
  const isPaused = job.currentStatus === JOB_STATUS.PAUSED;
  bannerPauseBtn.classList.toggle('hidden', !isRunning);
  bannerResumeBtn.classList.toggle('hidden', !isPaused);
  bannerStopBtn.classList.toggle('hidden', !(isRunning || isPaused));
}

async function syncJobState() {
  try {
    const res = await chrome.runtime.sendMessage({ type: MSG.GET_JOB_STATE });
    if (res?.ok) renderJobBanner(res.activeJob);
  } catch {
    // Ignore
  }
}

async function init() {
  libraryHandle = await globalThis.EbayLibraryView.mountLibrary(document.getElementById('fullLibraryMount'));
  await syncJobState();
}

sideScrapeBtn.addEventListener('click', async () => {
  sideScrapeBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({
      type: MSG.START_SCRAPE,
      options: { fullGallery: true, delayMs: 1200, maxProducts: 0, downloadImages: true }
    });
    if (res?.ok) {
      renderJobBanner(res.job);
    } else if (res?.error) {
      banner.classList.remove('hidden');
      bannerStore.textContent = 'Cannot start scrape';
      bannerStatus.className = 'badge badge-warn';
      bannerStatus.textContent = 'Notice';
      bannerActivity.textContent = res.error;
    }
  } finally {
    sideScrapeBtn.disabled = false;
  }
});

bannerPauseBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.PAUSE_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJobBanner(res.job);
});

bannerResumeBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.RESUME_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJobBanner(res.job);
});

bannerStopBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: MSG.STOP_SCRAPE, jobId: currentJob?.jobId });
  if (res?.ok) renderJobBanner(res.job);
});

refreshBtn.addEventListener('click', async () => {
  await syncJobState();
  await libraryHandle?.refresh();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === MSG.JOB_PROGRESS_EVENT && message.job) {
    renderJobBanner(message.job);
    libraryHandle?.refresh();
  }
});

init();
