(function initConstants(root) {
  const DB_NAME = 'ebay_store_scraper_db';
  const DB_VERSION = 1;

  const OBJECT_STORES = {
    STORES: 'Stores',
    PRODUCTS: 'Products',
    PRODUCT_IMAGES: 'ProductImages',
    SCRAPE_JOBS: 'ScrapeJobs'
  };

  const JOB_STATUS = {
    RUNNING: 'running',
    PAUSED: 'paused',
    STOPPED: 'stopped',
    COMPLETED: 'completed',
    ERROR: 'error'
  };

  const DOWNLOAD_STATUS = {
    PENDING: 'pending',
    DOWNLOADING: 'downloading',
    COMPLETED: 'completed',
    FAILED: 'failed'
  };

  const MSG = {
    PING: 'EBAY_SCRAPER_PING',
    INSPECT_STORE_CONTEXT: 'EBAY_SCRAPER_INSPECT_STORE_CONTEXT',
    EXTRACT_LISTING_PAGE: 'EBAY_SCRAPER_EXTRACT_LISTING_PAGE',
    EXTRACT_PRODUCT_DETAIL: 'EBAY_SCRAPER_EXTRACT_PRODUCT_DETAIL',
    GET_ACTIVE_TAB_INFO: 'EBAY_SCRAPER_GET_ACTIVE_TAB_INFO',
    START_SCRAPE: 'EBAY_SCRAPER_START_SCRAPE',
    PAUSE_SCRAPE: 'EBAY_SCRAPER_PAUSE_SCRAPE',
    RESUME_SCRAPE: 'EBAY_SCRAPER_RESUME_SCRAPE',
    STOP_SCRAPE: 'EBAY_SCRAPER_STOP_SCRAPE',
    GET_JOB_STATE: 'EBAY_SCRAPER_GET_JOB_STATE',
    JOB_PROGRESS_EVENT: 'EBAY_SCRAPER_JOB_PROGRESS_EVENT',
    CLEAR_ALL_DATA: 'EBAY_SCRAPER_CLEAR_ALL_DATA',
    CLEAR_STORE_DATA: 'EBAY_SCRAPER_CLEAR_STORE_DATA',
    DELETE_PRODUCT: 'EBAY_SCRAPER_DELETE_PRODUCT'
  };

  const DEFAULT_OPTIONS = {
    fullGallery: true,
    delayMs: 1200,
    maxProducts: 0,
    downloadImages: false
  };

  const CHALLENGE_PATTERNS = [
    /please verify yourself/i,
    /verify you are human/i,
    /checking your browser/i,
    /pardon our interruption/i,
    /security measure/i,
    /robot or human/i,
    /bitte bestätigen sie, dass sie kein roboter sind/i,
    /sicherheitsabfrage/i,
    /sicherheitsüberprüfung/i,
    /zugriff verweigert/i,
    /access denied/i,
    /captcha/i
  ];

  root.EbayScraperConstants = {
    DB_NAME,
    DB_VERSION,
    OBJECT_STORES,
    JOB_STATUS,
    DOWNLOAD_STATUS,
    MSG,
    DEFAULT_OPTIONS,
    CHALLENGE_PATTERNS,
    DOWNLOAD_ROOT: 'ebay-store-scraper',
    WATCHDOG_ALARM_NAME: 'ebay_scraper_watchdog'
  };
})(globalThis);
