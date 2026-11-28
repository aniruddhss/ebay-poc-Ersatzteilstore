# eBay Store Scraper — Chrome Extension

A simple, fast Google Chrome extension to scrape products, prices, and image links from any eBay store without any coding or technical setup.

---

## 🚀 Quick Start Guide (For Non-Technical Users)

Follow these 4 simple steps to start scraping eBay stores:

### Step 1: Download & Unzip the Extension
1. Download **`ebay-store-scraper-extension.zip`** from this repository (click on the file and click **Download raw file** or click the green **Code** button -> **Download ZIP**).
2. Right-click the downloaded zip file and select **Extract All...** to unzip it into a folder on your computer (e.g. your Downloads or Documents folder).
3. Open the extracted folder. You should see files like `manifest.json`, `icons`, and `src`.

### Step 2: Install into Google Chrome (Takes 30 Seconds)
1. Open Google Chrome.
2. In the address bar at the top, type:
   ```text
   chrome://extensions
   ```
   and press **Enter**.
3. In the top-right corner, turn **ON** the switch that says **Developer mode**.
4. In the top-left corner, click the **Load unpacked** button.
5. In the file picker, select the extracted extension folder (the folder containing `manifest.json`) and click **Select Folder**.
6. That's it! **eBay Store Scraper** is now installed.

> **Tip:** Click the puzzle piece icon (🧩) in the top-right corner of Chrome, then click the **Pin** icon next to **eBay Store Scraper** so it stays visible on your toolbar.

---

### Step 3: Scrape an eBay Store
1. Open any eBay store page in Chrome (e.g. `https://www.ebay.de/str/k11ersatzteilshop` or any other store).
2. Click the **eBay Store Scraper** icon on your Chrome toolbar.
3. The popup will automatically detect the store and show a green **Store Ready** badge.
4. Click the blue **SCRAPE THIS STORE** button.
5. Watch the live progress counter:
   - The extension will automatically move through pages 1, 2, 3, etc. in a quiet background tab.
   - Your original tab stays untouched.
   - Products, titles, prices, and high-resolution image links are saved automatically.

---

### Step 4: Export to Google Sheets or Excel
1. Click the **Library** tab at the top of the extension popup (or click **Open as Tab**).
2. You can search products, inspect pictures, or filter by store.
3. Click **Export to CSV** or **Export to Excel**:
   - Open the downloaded CSV or Excel file.
   - You can upload or paste directly into **Google Sheets**.
   - All product images are clean web links, so you can view them directly or use `=IMAGE(cell)` in Google Sheets!

---

## ⚙️ Settings Explained in Plain English

- **Download images to disk** *(Default: OFF)*:
  - **OFF (Recommended):** Scrapes all product image links so your spreadsheet is clean and you don't fill up your computer's hard drive.
  - **ON:** Downloads the actual `.jpg` and `.webp` image files directly into your computer's `Downloads/ebay-store-scraper/` folder.
- **Full gallery discovery** *(Default: ON)*:
  - Visits each item page to collect all photos from multi-image galleries, item condition, and technical specifics.
- **Delay between requests**:
  - The pause between page requests (default is 1200ms / 1.2 seconds) to keep browsing smooth and natural.
- **Max products**:
  - Leave as `0` to scrape the entire store catalog, or enter a number (e.g. `50`) if you only want a quick test sample.

---

## 🧹 Clearing Data
- Want to start over or delete old scraped products?
- Open the **Library** view, and click:
  - **Clear This Store**: Clears products only for the store currently being viewed.
  - **Clear Everything**: Wipes all stored data cleanly so the extension starts fresh.

---

## 💻 Technical Details & Architecture (For Developers)

- **Manifest Version:** Chrome Extension Manifest V3.
- **Runtime:** 100% in-browser JavaScript (no Python, no Node backend, no Docker, no external servers).
- **Storage:** IndexedDB database (`ebay_store_scraper_db`) with transactional object stores for `Stores`, `Products`, `ProductImages`, and `ScrapeJobs`.
- **Crawling:** Coordinates non-intrusive crawling using Chrome Tabs API (`active: false`, `autoDiscardable: false`), dynamic lazy-load hydration, and multi-strategy DOM extraction.
- **Anti-Bot Safety:** Detects challenges cleanly via `detectPageHealth` without attempting unauthorized bypasses.
- **Testing:** Comprehensive unit and DOM mock tests via `node --test tests/*.test.js`.
