# eBay Store Scraper — Chrome Extension (Manifest V3)

A fast, lightweight, and completely local Google Chrome extension designed to scrape eBay store product listings, extract high-resolution image galleries, and persist everything directly in your browser.

No Python backends, no external databases, no Docker, and no cloud dependencies. Everything runs inside your current Chrome browser session.

---

## Features

- **Zero-Paste Store Detection**: Automatically identifies the eBay store from your currently active tab (`/str/...`, `/sch/...`, `/usr/...`).
- **Autonomous Pagination**: Discovers product listings, extracts the next-page URLs, and traverses multi-page catalogs automatically.
- **Untouched Browsing Tab**: Crawling runs in a separate background crawling tab so your original tab remains untouched.
- **Full Image Gallery Extraction**: Inspects product detail pages for full multi-photo carousels (excluding recommendation carousels).
- **Local Image Downloads**: Automatically downloads images organized into your standard `Downloads/` directory:
  ```text
  Downloads/
    ebay-store-scraper/
      <store-name>/
        <item-id>/
          image-01.jpg
          image-02.jpg
  ```
- **Local IndexedDB Database**: Persistent storage for Stores, Products, Images, and Job logs that survives Chrome restarts.
- **Product Library & Explorer**: Search by title or item ID, filter by store chips, sort by price or image count, inspect item specifics, and preview image galleries.
- **Easy Data Reset**: Clear results for a specific store or reset the entire local database in one click.
- **CSV & Excel Export**: Export all extracted products or currently filtered views into CSV (with UTF-8 BOM for Excel) or XML Spreadsheet (.xls) right in your browser.
- **Session Continuity**: Uses your existing Chrome session, cookies, and login without launching fresh blank browser profiles.

---

## How to Install & Enable (For You or Sharing with Someone)

### Step 1: Get the Extension Folder
- **Option A (From Zip Archive)**:
  1. Download `ebay-store-scraper-extension.zip`.
  2. Extract the zip file to a folder on your computer (for example, `C:\ebay-store-scraper\`).
  3. Ensure the extracted folder contains `manifest.json`, `icons/`, and `src/`.
- **Option B (From Git/Source)**:
  The extension files reside in the `extension/` directory of this repository.

### Step 2: Open Chrome Extensions
1. In Google Chrome, open a new tab and navigate to:
   ```text
   chrome://extensions
   ```
2. In the top-right corner, toggle **Developer mode** to **ON**.

### Step 3: Load the Unpacked Extension
1. Click the **Load unpacked** button in the top-left corner.
2. Select the extracted folder (the directory containing `manifest.json`).
3. You will now see **eBay Store Scraper** in your installed extensions list.

### Step 4: Pin for Easy Access (Recommended)
1. Click the puzzle icon (**Extensions**) in Chrome's top toolbar.
2. Click the **Pin** icon next to **eBay Store Scraper** so it appears on your toolbar.

---

## How to Use

### 1. Start a Scrape
1. Open any eBay store in Chrome, for example:
   - `https://www.ebay.de/str/k11ersatzteilshop`
   - `https://www.ebay.de/str/ersatzteilwelt24`
   - Any other eBay store (`ebay.de`, `ebay.com`, `ebay.co.uk`, etc.)
2. Click the **eBay Store Scraper** extension icon on your toolbar.
3. The popup will display **Store Ready** along with the detected store name and URL.
4. (Optional) Adjust settings:
   - **Download images to disk**: Off by default. Keep OFF if you only want clean image URLs for Google Sheets, CSV, or Excel export without filling your hard drive. Turn ON if you want the extension to download actual image files into your `Downloads/ebay-store-scraper/` folder.
   - **Full gallery discovery**: Enabled by default to collect all high-res photos & item specifications from product pages.
   - **Crawl settings**: Set custom request delays (default 1200ms) or limit product counts (enter `0` for full catalog).
5. Click **SCRAPE THIS STORE**.

### 2. Monitor Progress
The extension displays live progress:
- Current activity phase (Listings → Galleries → Downloads)
- Number of pages traversed
- Products discovered and saved
- Images downloaded and download status
- Pause, Resume, and Stop controls

### 3. Browse Your Local Library
1. In the extension popup, click the **Product Library** tab.
2. Or click **Expand** in the top header to open the library in a dedicated full browser tab, or **Side Panel** to keep it pinned alongside your browsing window.
3. Use the **search bar** to find items by name or item ID.
4. Click **store chips** or the store dropdown to filter by seller.
5. Click any product card to inspect its high-resolution image stage, item specifics, and original eBay link. Use `<` and `>` to step through products.

### 4. Exporting Extracted Data (CSV / Excel)
In the Product Library toolbar, click:
- **CSV**: Generates an RFC 4180 compliant CSV with UTF-8 BOM encoding so Microsoft Excel, Google Sheets, and LibreOffice open special characters and German umlauts (`ä, ö, ü, €`) without corruption.
- **Excel**: Generates a formatted Microsoft Excel Workbook (`.xls`) with typed numbers, prices, and styled header columns.
- *Filter-aware*: If you filter by a specific store or search term, the export automatically downloads only the matched items (or all items if "All stores" is selected).

### 5. Clearing Scraped Results
- **Clear a Single Store**: In the Product Library, select a store from the dropdown or click its chip, then click **Clear This Store**.
- **Clear All Results**: Select "All stores", then click **Clear All Results** to reset the local IndexedDB database.
- **Delete an Individual Product**: In the product detail view, click **Delete** to remove that specific item and its images.

---

## Project Structure

```text
├── extension/
│   ├── manifest.json              # Chrome Extension Manifest V3 configuration
│   ├── icons/                     # Extension toolbar & browser icons (16, 48, 128)
│   └── src/
│       ├── background/
│       │   └── service-worker.js  # Crawling orchestrator, tab manager & download queue
│       ├── content/
│       │   ├── extractor.js       # Resilient multi-strategy DOM parser & page validator
│       │   └── content-script.js  # Lazy DOM scrolling & message receiver
│       ├── db/
│       │   └── indexeddb.js       # Persistent IndexedDB storage layer
│       ├── shared/
│       │   ├── constants.js       # State enums, message types & DB constants
│       │   └── url-utils.js       # Store detection, item ID extraction & price parsing
│       └── ui/
│           ├── popup.html / .js   # Main extension popup interface
│           ├── library.html / .js # Full-page & Side Panel library viewer
│           ├── library-view.js    # Shared product browser & gallery viewer
│           └── styles.css         # Modern, responsive design system
├── tests/
│   ├── url-utils.test.js          # Unit tests for URL parsing & price extraction
│   ├── extractor.test.js          # DOM extraction & challenge detection tests
│   ├── e2e-extension-mock.mjs     # End-to-end Chromium integration tests
│   └── live-extension-test.mjs    # Live store verification harness
├── package.json
└── ebay-store-scraper-extension.zip # Pre-packaged distribution archive
```

---

## Development & Testing

If you want to run automated tests or re-pack the extension:

1. **Install dev dependencies** (only required for testing):
   ```bash
   npm install
   ```

2. **Run unit tests**:
   ```bash
   npm test
   ```

3. **Run end-to-end Chromium extension test**:
   ```bash
   npm run test:e2e
   ```

4. **Rebuild the distribution zip**:
   ```bash
   npm run build:zip
   ```

---

## Technical Notes & Anti-Bot Behavior

- **Current Browser Session**: The extension runs inside your personal Chrome browser session. It does not launch a clean, unauthenticated browser profile, which avoids common bot-detection challenges.
- **Bot Challenges & CAPTCHAs**: If eBay issues a security verification ("Sicherheitsmaßnahme" / CAPTCHA), the extension detects it immediately and pauses the crawl safely rather than failing silently or fabricating records. Simply solve the challenge in the tab and click **Resume**.
- **Idempotent Writes**: Re-scraping the same store or page updates existing records and never creates duplicate item IDs.
- **Memory Saver Compatibility**: Dedicated crawling tabs are marked non-discardable so Chrome will not discard them during lengthy scraping jobs.
