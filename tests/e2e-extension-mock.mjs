import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const EXTENSION_PATH = path.resolve('D:/ebaypoc/extension');
const PROFILE_DIR = path.resolve('D:/ebaypoc/.test-chrome-e2e-profile');

// Tiny valid 1x1 PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

async function launchBrowser(clean = false) {
  if (clean && fs.existsSync(PROFILE_DIR)) {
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
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  return { context, sw, extensionId };
}

function makeStoreHtml(pageNum) {
  if (pageNum === 1) {
    return `<!doctype html><html><head><title>Test Shop | eBay.de Shops</title></head><body>
      <main id="mainContent">
        <h1 class="str-header__title">Test Ersatzteil Shop</h1>
        <ul class="srp-results">
          <li class="s-card">
            <a href="https://www.ebay.de/itm/Pumpe-A/111111111111"><img src="https://i.ebayimg.com/images/g/H111/s-l500.jpg" /><span class="s-card__title">Umwälzpumpe A</span></a>
            <span class="s-card__price">45,00 €</span>
            <span class="s-card__subtitle">Neu</span>
          </li>
          <li class="s-card">
            <a href="https://www.ebay.de/itm/Heizung-B/222222222222"><img src="https://i.ebayimg.com/images/g/H222/s-l500.jpg" /><span class="s-card__title">Heizstab B</span></a>
            <span class="s-card__price">29,90 €</span>
          </li>
        </ul>
        <nav class="pagination">
          <ol class="pagination__items">
            <li><a aria-current="page" href="https://www.ebay.de/str/testshop?_pgn=1">1</a></li>
            <li><a href="https://www.ebay.de/str/testshop?_pgn=2">2</a></li>
          </ol>
          <a class="pagination__next" href="https://www.ebay.de/str/testshop?_pgn=2">Weiter</a>
        </nav>
      </main></body></html>`;
  }
  if (pageNum === 2) {
    return `<!doctype html><html><head><title>Test Shop Seite 2 | eBay.de Shops</title></head><body>
      <main id="mainContent">
        <h1 class="str-header__title">Test Ersatzteil Shop</h1>
        <ul class="srp-results">
          <li class="s-card">
            <a href="https://www.ebay.de/itm/Dichtung-C/333333333333"><img src="https://i.ebayimg.com/images/g/H333/s-l500.jpg" /><span class="s-card__title">Türdichtung C</span></a>
            <span class="s-card__price">14,50 €</span>
          </li>
        </ul>
        <nav class="pagination">
          <ol class="pagination__items">
            <li><a href="https://www.ebay.de/str/testshop?_pgn=1">1</a></li>
            <li><a aria-current="page" href="https://www.ebay.de/str/testshop?_pgn=2">2</a></li>
          </ol>
          <button class="pagination__next pagination__next--disabled" disabled>Weiter</button>
        </nav>
      </main></body></html>`;
  }
  return '';
}

function makeItemHtml(itemId) {
  const hashMap = { '111111111111': 'H111', '222222222222': 'H222', '333333333333': 'H333' };
  const primaryHash = hashMap[itemId] || `G_${itemId}_1`;
  return `<!doctype html><html><head><title>Item ${itemId} | eBay.de</title></head><body>
    <main>
      <h1 class="x-item-title__mainTitle">Ersatzteil ${itemId} Original</h1>
      <div class="x-price-primary"><span class="ux-textspans">EUR 39,95</span></div>
      <div class="x-item-condition-text"><span class="ux-textspans">Brandneu</span></div>
      <div class="d-quantity__availability">5 verfügbar</div>
      <div class="ux-image-carousel-container">
        <img data-zoom-src="https://i.ebayimg.com/images/g/${primaryHash}/s-l1600.jpg" src="https://i.ebayimg.com/images/g/${primaryHash}/s-l500.jpg" />
        <img data-zoom-src="https://i.ebayimg.com/images/g/G_${itemId}_2/s-l1600.jpg" src="https://i.ebayimg.com/images/g/G_${itemId}_2/s-l500.jpg" />
      </div>
      <div class="vi-evo-row" aria-label="Ähnliche Artikel">
        <img src="https://i.ebayimg.com/images/g/REC_OTHER/s-l1600.jpg" />
      </div>
    </main></body></html>`;
}

async function attachMockRoutes(context) {
  await context.route('https://www.ebay.de/**', async (route) => {
    const url = route.request().url();
    console.log('[route ebay]', url);
    if (url.includes('/str/testshop')) {
      const pgn = new URL(url).searchParams.get('_pgn') === '2' ? 2 : 1;
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: makeStoreHtml(pgn) });
      return;
    }
    const itm = url.match(/\/itm\/(\d+)/);
    if (itm) {
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: makeItemHtml(itm[1]) });
      return;
    }
    await route.continue();
  });

  await context.route('https://i.ebayimg.com/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
  });
}

async function main() {
  let { context, sw, extensionId } = await launchBrowser(true);
  try {
    await attachMockRoutes(context);

    const storeTab = await context.newPage();
    await storeTab.goto('https://www.ebay.de/str/testshop', { waitUntil: 'domcontentloaded' });
    await storeTab.waitForTimeout(800);
    await storeTab.bringToFront();

    // Ensure Playwright attaches context.route to extension-created tabs before navigation starts
    await sw.evaluate(() => {
      const origCreate = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async (opts) => {
        if (opts?.url && opts.url.startsWith('https://www.ebay.de/')) {
          const target = opts.url;
          const tab = await origCreate({ ...opts, url: 'about:blank' });
          await new Promise((r) => setTimeout(r, 250));
          return await chrome.tabs.update(tab.id, { url: target });
        }
        return await origCreate(opts);
      };
    });

    // Open popup UI in another tab to test UI rendering + controls, then bring storeTab to front
    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/src/ui/popup.html`, { waitUntil: 'domcontentloaded' });
    await storeTab.bringToFront();
    await popupPage.evaluate(() => window.location.reload());
    await popupPage.waitForTimeout(800);

    // Check popup detected store when storeTab is focused
    await storeTab.bringToFront();
    const detected = await popupPage.evaluate(async () => {
      return await chrome.runtime.sendMessage({ type: 'EBAY_SCRAPER_GET_ACTIVE_TAB_INFO' });
    });
    assert.equal(detected.ok, true);
    assert.equal(detected.detected.isStorePage, true);
    assert.equal(detected.detected.storeName, 'Test Ersatzteil Shop');

    // Start scrape (fullGallery: true, downloadImages: false in mock test to avoid polluting user's Downloads folder)
    const startRes = await popupPage.evaluate(async () => {
      return await chrome.runtime.sendMessage({
        type: 'EBAY_SCRAPER_START_SCRAPE',
        options: { fullGallery: true, delayMs: 350, maxProducts: 0, downloadImages: false }
      });
    });
    assert.equal(startRes.ok, true);

    let job;
    for (let i = 0; i < 90; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      job = await sw.evaluate((id) => globalThis.EbayScraperDB.getJob(id), startRes.job.jobId);
      if (job.currentStatus === 'completed' || job.currentStatus === 'paused') break;
    }

    if (job.currentStatus !== 'completed') {
      const tabsInfo = await sw.evaluate(() =>
        chrome.tabs.query({}).then((ts) => ts.map((t) => ({ id: t.id, url: t.url, pendingUrl: t.pendingUrl, status: t.status })))
      );
      console.error('Job did not complete:', JSON.stringify({ job, tabsInfo }, null, 2));
    }
    assert.equal(job.currentStatus, 'completed');
    assert.equal(job.pagesProcessed, 2);
    assert.equal(job.productsDiscovered, 3);

    // Verify gallery images (2 per item = 6 images total, excluding recommendation image)
    const dbCheck = await sw.evaluate(async () => {
      const prods = await globalThis.EbayScraperDB.getProducts({ limit: 50 });
      const stats = await globalThis.EbayScraperDB.getStats();
      const first = await globalThis.EbayScraperDB.getProductWithImages('111111111111');
      return { prods, stats, first };
    });
    assert.equal(dbCheck.prods.total, 3);
    assert.equal(dbCheck.stats.totalImages, 6);
    assert.equal(dbCheck.first.images.length, 2);
    assert.equal(dbCheck.first.product.condition, 'Brandneu');

    // Verify original storeTab remained untouched on page 1 URL
    assert.equal(storeTab.url(), 'https://www.ebay.de/str/testshop');

    // Re-scrape to confirm idempotent deduplication (count remains 3, images remain 6)
    await storeTab.bringToFront();
    const res2 = await popupPage.evaluate(async () => {
      return await chrome.runtime.sendMessage({
        type: 'EBAY_SCRAPER_START_SCRAPE',
        options: { fullGallery: true, delayMs: 300, maxProducts: 0, downloadImages: false }
      });
    });
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const j = await sw.evaluate((id) => globalThis.EbayScraperDB.getJob(id), res2.job.jobId);
      if (j.currentStatus === 'completed') break;
    }
    const statsAfterRescrape = await sw.evaluate(() => globalThis.EbayScraperDB.getStats());
    assert.equal(statsAfterRescrape.productCount, 3);
    assert.equal(statsAfterRescrape.totalImages, 6);

    // Close Chromium and reopen to verify IndexedDB persistence + Library UI
    await context.close();
    const reopened = await launchBrowser(false);
    context = reopened.context;
    sw = reopened.sw;
    const libPage = await context.newPage();
    await libPage.goto(`chrome-extension://${reopened.extensionId}/src/ui/library.html`, { waitUntil: 'domcontentloaded' });
    await libPage.waitForTimeout(1000);

    const uiState = await libPage.evaluate(() => ({
      stores: document.getElementById('libStatStores')?.textContent,
      products: document.getElementById('libStatProducts')?.textContent,
      cards: document.querySelectorAll('.product-card').length
    }));
    assert.equal(uiState.stores, '1');
    assert.equal(uiState.products, '3');
    assert.equal(uiState.cards, 3);

    // Test search, clear, sort, store chips, detail gallery stage & prev/next navigation in UI
    assert.equal(await libPage.locator('#libStoreChips .chip-btn').count(), 2);
    await libPage.selectOption('#libSortSelect', 'title_asc');
    await libPage.waitForTimeout(200);
    await libPage.fill('#libSearchInput', '222222222222');
    await libPage.waitForTimeout(300);
    assert.equal(await libPage.locator('.product-card').count(), 1);
    await libPage.click('#libSearchClearBtn');
    await libPage.waitForTimeout(300);
    assert.equal(await libPage.locator('.product-card').count(), 3);

    await libPage.locator('.product-card').first().click();
    await libPage.waitForTimeout(300);
    assert.equal(await libPage.locator('.gallery-item').count(), 2);
    await libPage.locator('.gallery-item').nth(1).click();
    await libPage.waitForTimeout(200);
    assert.equal(await libPage.locator('.stage-counter').textContent(), '2 / 2');

    // Navigate to next product via detail bar
    await libPage.click('#libNextItemBtn');
    await libPage.waitForTimeout(250);
    assert.equal(await libPage.locator('.stage-counter').textContent(), '1 / 2');

    // Verify popup UI renders live pill count and library tab
    const popupCheck = await context.newPage();
    await popupCheck.goto(`chrome-extension://${reopened.extensionId}/src/ui/popup.html`, { waitUntil: 'domcontentloaded' });
    await popupCheck.waitForTimeout(800);
    assert.equal(await popupCheck.locator('#popupLibCountPill').textContent(), '3');
    await popupCheck.click('[data-tab="library"]');
    await popupCheck.waitForTimeout(500);
    assert.equal(await popupCheck.locator('#popupLibraryMount .product-card').count(), 3);
    await popupCheck.close();

    // Test Export buttons and Clearing Scraped Results
    libPage.on('dialog', (dialog) => dialog.accept());
    await libPage.click('#libBackBtn');
    await libPage.waitForTimeout(300);
    assert.equal(await libPage.locator('#libExportCsvBtn').isVisible(), true);
    assert.equal(await libPage.locator('#libExportXlsBtn').isVisible(), true);
    assert.equal(await libPage.locator('#libClearResultsBtn').isVisible(), true);

    const exportRows = await sw.evaluate(() => globalThis.EbayScraperDB.getAllExportRows());
    assert.equal(exportRows.length, 3);
    assert.equal(exportRows[0].imageUrls.length, 2);

    await libPage.click('#libClearResultsBtn');
    await libPage.waitForTimeout(500);

    const clearedStats = await sw.evaluate(() => globalThis.EbayScraperDB.getStats());
    assert.equal(clearedStats.productCount, 0);
    assert.equal(clearedStats.storeCount, 0);
    assert.equal(clearedStats.totalImages, 0);
    assert.equal(await libPage.locator('.empty-state').isVisible(), true);

    console.log('E2E Extension Verification PASSED:', JSON.stringify({ jobSummary: { pages: job.pagesProcessed, products: job.productsDiscovered, status: job.currentStatus }, statsAfterRescrape, uiState, clearedStats }));
  } finally {
    await context.close().catch(() => {});
    fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
    fs.rmSync(path.resolve('D:/ebaypoc/.test-chrome-profile'), { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('E2E test failed:', err);
  process.exit(1);
});
