(function initIndexedDB(root) {
  const {
    DB_NAME,
    DB_VERSION,
    OBJECT_STORES,
    DOWNLOAD_STATUS
  } = root.EbayScraperConstants;
  const { extractImageHash, getEbayImageResolutionScore } = root.EbayUrlUtils;

  let dbPromise = null;

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains(OBJECT_STORES.STORES)) {
          const storesOS = db.createObjectStore(OBJECT_STORES.STORES, { keyPath: 'storeId' });
          storesOS.createIndex('domain', 'domain', { unique: false });
          storesOS.createIndex('lastScrapedAt', 'lastScrapedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(OBJECT_STORES.PRODUCTS)) {
          const productsOS = db.createObjectStore(OBJECT_STORES.PRODUCTS, { keyPath: 'itemId' });
          productsOS.createIndex('storeId', 'storeId', { unique: false });
          productsOS.createIndex('discoveredAt', 'discoveredAt', { unique: false });
          productsOS.createIndex('lastUpdatedAt', 'lastUpdatedAt', { unique: false });
          productsOS.createIndex('title', 'title', { unique: false });
        }

        if (!db.objectStoreNames.contains(OBJECT_STORES.PRODUCT_IMAGES)) {
          const imagesOS = db.createObjectStore(OBJECT_STORES.PRODUCT_IMAGES, { keyPath: 'id' });
          imagesOS.createIndex('itemId', 'itemId', { unique: false });
          imagesOS.createIndex('storeId', 'storeId', { unique: false });
          imagesOS.createIndex('downloadStatus', 'downloadStatus', { unique: false });
          imagesOS.createIndex('imageUrl', 'imageUrl', { unique: false });
        }

        if (!db.objectStoreNames.contains(OBJECT_STORES.SCRAPE_JOBS)) {
          const jobsOS = db.createObjectStore(OBJECT_STORES.SCRAPE_JOBS, { keyPath: 'jobId' });
          jobsOS.createIndex('storeId', 'storeId', { unique: false });
          jobsOS.createIndex('currentStatus', 'currentStatus', { unique: false });
          jobsOS.createIndex('startedAt', 'startedAt', { unique: false });
          jobsOS.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('Failed to open IndexedDB'));
      };
    });
    return dbPromise;
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  }

  function buildImageId(itemId, imageUrl) {
    const hash = extractImageHash(imageUrl);
    if (hash) return `${itemId}::hash:${hash}`;
    // Strip query string if non-eBayimg URL
    const clean = String(imageUrl || '').split('?')[0];
    return `${itemId}::url:${clean}`;
  }

  async function upsertStore(storeData) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.STORES], 'readwrite');
    const os = tx.objectStore(OBJECT_STORES.STORES);
    const existing = await reqToPromise(os.get(storeData.storeId));
    const now = new Date().toISOString();

    const record = {
      storeId: storeData.storeId,
      storeName: storeData.storeName || existing?.storeName || storeData.storeId,
      storeUrl: storeData.storeUrl || existing?.storeUrl || '',
      domain: storeData.domain || existing?.domain || 'www.ebay.de',
      totalProducts: typeof storeData.totalProducts === 'number'
        ? storeData.totalProducts
        : (existing?.totalProducts || 0),
      lastScrapedAt: storeData.lastScrapedAt || now,
      createdAt: existing?.createdAt || storeData.createdAt || now
    };

    os.put(record);
    await txDone(tx);
    return record;
  }

  async function recomputeStoreProductCount(storeId) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCTS, OBJECT_STORES.STORES], 'readwrite');
    const prodIndex = tx.objectStore(OBJECT_STORES.PRODUCTS).index('storeId');
    const count = await reqToPromise(prodIndex.count(storeId));
    const storesOS = tx.objectStore(OBJECT_STORES.STORES);
    const existing = await reqToPromise(storesOS.get(storeId));
    if (existing) {
      existing.totalProducts = count;
      existing.lastScrapedAt = new Date().toISOString();
      storesOS.put(existing);
    }
    await txDone(tx);
    return count;
  }

  /**
   * Idempotently insert or update a product keyed by itemId.
   * Returns { product, isNew, updated }.
   */
  async function upsertProduct(productInput) {
    if (!productInput || !productInput.itemId) {
      throw new Error('upsertProduct requires itemId');
    }
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCTS], 'readwrite');
    const os = tx.objectStore(OBJECT_STORES.PRODUCTS);
    const existing = await reqToPromise(os.get(productInput.itemId));
    const now = new Date().toISOString();

    const merged = {
      itemId: productInput.itemId,
      storeId: productInput.storeId || existing?.storeId || '',
      storeName: productInput.storeName || existing?.storeName || '',
      title: productInput.title || existing?.title || '',
      price: productInput.price || existing?.price || '',
      numericPrice: typeof productInput.numericPrice === 'number'
        ? productInput.numericPrice
        : (existing?.numericPrice ?? null),
      currency: productInput.currency || existing?.currency || '',
      productUrl: productInput.productUrl || existing?.productUrl || '',
      mainImageUrl: productInput.mainImageUrl || existing?.mainImageUrl || '',
      description: productInput.description || existing?.description || '',
      condition: productInput.condition || existing?.condition || '',
      availability: productInput.availability || existing?.availability || '',
      listingPageUrl: productInput.listingPageUrl || existing?.listingPageUrl || '',
      discoveredAt: existing?.discoveredAt || productInput.discoveredAt || now,
      lastUpdatedAt: now,
      imageCount: typeof productInput.imageCount === 'number'
        ? productInput.imageCount
        : (existing?.imageCount || 0),
      galleryScraped: Boolean(productInput.galleryScraped || existing?.galleryScraped)
    };

    os.put(merged);
    await txDone(tx);
    return {
      product: merged,
      isNew: !existing,
      updated: Boolean(existing)
    };
  }

  /**
   * Idempotently insert/update product images without losing completed download states
   * or creating duplicate records for the same image hash/URL.
   */
  async function upsertProductImages(itemId, storeId, imageEntries) {
    if (!itemId || !Array.isArray(imageEntries) || imageEntries.length === 0) {
      return [];
    }
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCT_IMAGES, OBJECT_STORES.PRODUCTS], 'readwrite');
    const imgOS = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES);
    const imgIndex = imgOS.index('itemId');
    const existingList = await reqToPromise(imgIndex.getAll(itemId));
    const existingMap = new Map(existingList.map((r) => [r.id, r]));

    const results = [];
    const seenIds = new Set();

    for (let i = 0; i < imageEntries.length; i += 1) {
      const entry = typeof imageEntries[i] === 'string'
        ? { imageUrl: imageEntries[i], imagePosition: i + 1, isPrimary: i === 0 }
        : imageEntries[i];

      if (!entry || !entry.imageUrl) continue;
      const id = buildImageId(itemId, entry.imageUrl);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const existing = existingMap.get(id);
      let chosenUrl = entry.imageUrl;
      if (existing && existing.imageUrl) {
        const existingScore = getEbayImageResolutionScore(existing.imageUrl);
        const incomingScore = getEbayImageResolutionScore(entry.imageUrl);
        if (existingScore > incomingScore) {
          chosenUrl = existing.imageUrl;
        }
      }

      const record = {
        id,
        itemId,
        storeId: storeId || existing?.storeId || '',
        imageUrl: chosenUrl,
        localFilename: existing?.localFilename || entry.localFilename || '',
        imagePosition: entry.imagePosition || existing?.imagePosition || (existingMap.size + results.length + 1),
        isPrimary: typeof entry.isPrimary === 'boolean' ? entry.isPrimary : Boolean(existing?.isPrimary || i === 0),
        downloadStatus: existing?.downloadStatus === DOWNLOAD_STATUS.COMPLETED
          ? DOWNLOAD_STATUS.COMPLETED
          : (existing?.downloadStatus || DOWNLOAD_STATUS.PENDING),
        downloadedAt: existing?.downloadedAt || null,
        downloadId: existing?.downloadId || null,
        error: existing?.downloadStatus === DOWNLOAD_STATUS.COMPLETED ? null : (existing?.error || null)
      };

      imgOS.put(record);
      existingMap.set(id, record);
      results.push(record);
    }

    // Ensure non-colliding sequential imagePosition across all stored images for this item
    const allForItem = Array.from(existingMap.values()).sort((a, b) => {
      if ((a.imagePosition || 0) !== (b.imagePosition || 0)) {
        return (a.imagePosition || 0) - (b.imagePosition || 0);
      }
      return (a.isPrimary ? 0 : 1) - (b.isPrimary ? 0 : 1);
    });
    const usedPositions = new Set(
      allForItem.filter((img) => img.downloadStatus === DOWNLOAD_STATUS.COMPLETED).map((img) => img.imagePosition)
    );
    let nextPos = 1;
    for (const img of allForItem) {
      if (img.downloadStatus === DOWNLOAD_STATUS.COMPLETED) continue;
      while (usedPositions.has(nextPos)) nextPos += 1;
      img.imagePosition = nextPos;
      usedPositions.add(nextPos);
      imgOS.put(img);
    }

    // Update product imageCount and mainImageUrl if needed
    const prodOS = tx.objectStore(OBJECT_STORES.PRODUCTS);
    const prod = await reqToPromise(prodOS.get(itemId));
    if (prod) {
      prod.imageCount = allForItem.length;
      if (allForItem[0]?.imageUrl) {
        const currentScore = getEbayImageResolutionScore(prod.mainImageUrl);
        const bestScore = getEbayImageResolutionScore(allForItem[0].imageUrl);
        if (!prod.mainImageUrl || bestScore >= currentScore) {
          prod.mainImageUrl = allForItem[0].imageUrl;
        }
      }
      prod.lastUpdatedAt = new Date().toISOString();
      prodOS.put(prod);
    }

    await txDone(tx);
    return Array.from(existingMap.values()).sort((a, b) => a.imagePosition - b.imagePosition);
  }

  async function updateImageRecord(imageId, patch) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCT_IMAGES], 'readwrite');
    const os = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES);
    const existing = await reqToPromise(os.get(imageId));
    if (!existing) {
      await txDone(tx);
      return null;
    }
    const updated = { ...existing, ...patch };
    os.put(updated);
    await txDone(tx);
    return updated;
  }

  async function getImagesForItem(itemId) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCT_IMAGES], 'readonly');
    const index = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES).index('itemId');
    const list = await reqToPromise(index.getAll(itemId));
    return (list || []).sort((a, b) => (a.imagePosition || 0) - (b.imagePosition || 0));
  }

  async function getPendingImagesForStoreOrItem(storeId, itemIds = null) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCT_IMAGES], 'readonly');
    const index = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES).index('storeId');
    const list = await reqToPromise(index.getAll(storeId));
    const idSet = Array.isArray(itemIds) && itemIds.length ? new Set(itemIds) : null;
    return (list || [])
      .filter((img) => {
        if (img.downloadStatus === DOWNLOAD_STATUS.COMPLETED) return false;
        if (idSet && !idSet.has(img.itemId)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.itemId !== b.itemId) return a.itemId.localeCompare(b.itemId);
        return (a.imagePosition || 0) - (b.imagePosition || 0);
      });
  }

  async function saveJob(job) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.SCRAPE_JOBS], 'readwrite');
    const os = tx.objectStore(OBJECT_STORES.SCRAPE_JOBS);
    const record = {
      ...job,
      updatedAt: new Date().toISOString()
    };
    os.put(record);
    await txDone(tx);
    return record;
  }

  async function getJob(jobId) {
    if (!jobId) return null;
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.SCRAPE_JOBS], 'readonly');
    return await reqToPromise(tx.objectStore(OBJECT_STORES.SCRAPE_JOBS).get(jobId));
  }

  async function getAllJobs() {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.SCRAPE_JOBS], 'readonly');
    const list = await reqToPromise(tx.objectStore(OBJECT_STORES.SCRAPE_JOBS).getAll());
    return (list || []).sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  }

  async function getAllStores() {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.STORES], 'readonly');
    const list = await reqToPromise(tx.objectStore(OBJECT_STORES.STORES).getAll());
    return (list || []).sort((a, b) => (b.lastScrapedAt || '').localeCompare(a.lastScrapedAt || ''));
  }

  async function getProduct(itemId) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCTS], 'readonly');
    return await reqToPromise(tx.objectStore(OBJECT_STORES.PRODUCTS).get(itemId));
  }

  async function getProducts({ storeId = '', search = '', sortBy = 'newest', limit = 200, offset = 0 } = {}) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCTS], 'readonly');
    const os = tx.objectStore(OBJECT_STORES.PRODUCTS);
    let items;
    if (storeId) {
      items = await reqToPromise(os.index('storeId').getAll(storeId));
    } else {
      items = await reqToPromise(os.getAll());
    }

    let filtered = items || [];
    const q = (search || '').trim().toLowerCase();
    if (q) {
      filtered = filtered.filter((p) =>
        (p.title || '').toLowerCase().includes(q) ||
        (p.itemId || '').toLowerCase().includes(q) ||
        (p.storeName || '').toLowerCase().includes(q)
      );
    }

    filtered.sort((a, b) => {
      if (sortBy === 'price_asc') {
        const pa = typeof a.numericPrice === 'number' ? a.numericPrice : Number.POSITIVE_INFINITY;
        const pb = typeof b.numericPrice === 'number' ? b.numericPrice : Number.POSITIVE_INFINITY;
        return pa - pb;
      }
      if (sortBy === 'price_desc') {
        const pa = typeof a.numericPrice === 'number' ? a.numericPrice : -1;
        const pb = typeof b.numericPrice === 'number' ? b.numericPrice : -1;
        return pb - pa;
      }
      if (sortBy === 'images_desc') {
        return (b.imageCount || 0) - (a.imageCount || 0);
      }
      if (sortBy === 'title_asc') {
        return (a.title || '').localeCompare(b.title || '');
      }
      return (b.lastUpdatedAt || b.discoveredAt || '').localeCompare(a.lastUpdatedAt || a.discoveredAt || '');
    });
    const total = filtered.length;
    const paged = limit > 0 ? filtered.slice(offset, offset + limit) : filtered.slice(offset);
    return { total, items: paged };
  }

  async function getProductWithImages(itemId) {
    const [product, images] = await Promise.all([
      getProduct(itemId),
      getImagesForItem(itemId)
    ]);
    return product ? { product, images } : null;
  }

  async function getAllExportRows({ storeId = '', search = '' } = {}) {
    const db = await openDatabase();
    const tx = db.transaction([OBJECT_STORES.PRODUCTS, OBJECT_STORES.PRODUCT_IMAGES], 'readonly');
    const prodStore = tx.objectStore(OBJECT_STORES.PRODUCTS);
    const imgStore = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES);

    let prods;
    if (storeId) {
      prods = await reqToPromise(prodStore.index('storeId').getAll(storeId));
    } else {
      prods = await reqToPromise(prodStore.getAll());
    }

    const allImages = await reqToPromise(imgStore.getAll());
    const imagesByItem = new Map();
    for (const img of (allImages || [])) {
      if (!imagesByItem.has(img.itemId)) {
        imagesByItem.set(img.itemId, []);
      }
      imagesByItem.get(img.itemId).push(img);
    }

    let list = prods || [];
    const q = (search || '').trim().toLowerCase();
    if (q) {
      list = list.filter((p) =>
        (p.title || '').toLowerCase().includes(q) ||
        (p.itemId || '').toLowerCase().includes(q) ||
        (p.storeName || '').toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => (b.lastUpdatedAt || b.discoveredAt || '').localeCompare(a.lastUpdatedAt || a.discoveredAt || ''));

    return list.map((p) => {
      const itemImgs = (imagesByItem.get(p.itemId) || []).sort((a, b) => (a.imagePosition || 0) - (b.imagePosition || 0));
      const imageUrls = itemImgs.map((i) => i.imageUrl).filter(Boolean);
      const localFiles = itemImgs.map((i) => i.localFilename).filter(Boolean);
      return {
        ...p,
        imageUrls,
        localFiles
      };
    });
  }

  async function getStats() {
    const db = await openDatabase();
    const tx = db.transaction([
      OBJECT_STORES.STORES,
      OBJECT_STORES.PRODUCTS,
      OBJECT_STORES.PRODUCT_IMAGES,
      OBJECT_STORES.SCRAPE_JOBS
    ], 'readonly');

    const [storeCount, productCount, images, jobs] = await Promise.all([
      reqToPromise(tx.objectStore(OBJECT_STORES.STORES).count()),
      reqToPromise(tx.objectStore(OBJECT_STORES.PRODUCTS).count()),
      reqToPromise(tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES).getAll()),
      reqToPromise(tx.objectStore(OBJECT_STORES.SCRAPE_JOBS).getAll())
    ]);

    let completedImages = 0;
    let failedImages = 0;
    for (const img of images || []) {
      if (img.downloadStatus === DOWNLOAD_STATUS.COMPLETED) completedImages += 1;
      else if (img.downloadStatus === DOWNLOAD_STATUS.FAILED) failedImages += 1;
    }

    return {
      storeCount,
      productCount,
      totalImages: (images || []).length,
      completedImages,
      failedImages,
      jobCount: (jobs || []).length
    };
  }

  async function clearAllData() {
    const db = await openDatabase();
    const tx = db.transaction([
      OBJECT_STORES.STORES,
      OBJECT_STORES.PRODUCTS,
      OBJECT_STORES.PRODUCT_IMAGES,
      OBJECT_STORES.SCRAPE_JOBS
    ], 'readwrite');
    tx.objectStore(OBJECT_STORES.STORES).clear();
    tx.objectStore(OBJECT_STORES.PRODUCTS).clear();
    tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES).clear();
    tx.objectStore(OBJECT_STORES.SCRAPE_JOBS).clear();
    await txDone(tx);
    return true;
  }

  async function clearStoreData(storeId) {
    if (!storeId) return false;
    const db = await openDatabase();
    const tx = db.transaction([
      OBJECT_STORES.STORES,
      OBJECT_STORES.PRODUCTS,
      OBJECT_STORES.PRODUCT_IMAGES,
      OBJECT_STORES.SCRAPE_JOBS
    ], 'readwrite');

    tx.objectStore(OBJECT_STORES.STORES).delete(storeId);

    const prodStore = tx.objectStore(OBJECT_STORES.PRODUCTS);
    const prodList = await reqToPromise(prodStore.index('storeId').getAll(storeId));
    for (const p of (prodList || [])) {
      prodStore.delete(p.itemId);
    }

    const imgStore = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES);
    const imgList = await reqToPromise(imgStore.index('storeId').getAll(storeId));
    for (const img of (imgList || [])) {
      imgStore.delete(img.id);
    }

    const jobStore = tx.objectStore(OBJECT_STORES.SCRAPE_JOBS);
    const jobList = await reqToPromise(jobStore.index('storeId').getAll(storeId));
    for (const j of (jobList || [])) {
      jobStore.delete(j.jobId);
    }

    await txDone(tx);
    return true;
  }

  async function deleteProduct(itemId) {
    if (!itemId) return false;
    const db = await openDatabase();
    const tx = db.transaction([
      OBJECT_STORES.PRODUCTS,
      OBJECT_STORES.PRODUCT_IMAGES,
      OBJECT_STORES.STORES
    ], 'readwrite');

    const prodStore = tx.objectStore(OBJECT_STORES.PRODUCTS);
    const existing = await reqToPromise(prodStore.get(itemId));
    const storeId = existing?.storeId;

    prodStore.delete(itemId);

    const imgStore = tx.objectStore(OBJECT_STORES.PRODUCT_IMAGES);
    const imgList = await reqToPromise(imgStore.index('itemId').getAll(itemId));
    for (const img of (imgList || [])) {
      imgStore.delete(img.id);
    }

    await txDone(tx);

    if (storeId) {
      await recomputeStoreProductCount(storeId);
    }
    return true;
  }

  root.EbayScraperDB = {
    openDatabase,
    buildImageId,
    upsertStore,
    recomputeStoreProductCount,
    upsertProduct,
    upsertProductImages,
    updateImageRecord,
    getImagesForItem,
    getPendingImagesForStoreOrItem,
    saveJob,
    getJob,
    getAllJobs,
    getAllStores,
    getProduct,
    getProducts,
    getProductWithImages,
    getAllExportRows,
    getStats,
    clearAllData,
    clearStoreData,
    deleteProduct
  };
})(globalThis);
