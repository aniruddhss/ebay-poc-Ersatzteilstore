(function initLibraryView(root) {
  const DB = root.EbayScraperDB;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function statusBadgeClass(status) {
    if (status === 'completed') return 'badge-success';
    if (status === 'failed') return 'badge-danger';
    if (status === 'downloading') return 'badge-info';
    return 'badge-warn';
  }

  function showToast(message) {
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1800);
  }

  function parseSpecs(description) {
    if (!description) return { specs: [], plainText: '' };
    const parts = description.split(' | ').map((s) => s.trim()).filter(Boolean);
    const specs = [];
    const leftover = [];
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx > 0 && idx < 40) {
        specs.push({ key: part.slice(0, idx).trim(), val: part.slice(idx + 1).trim() });
      } else {
        leftover.push(part);
      }
    }
    return { specs, plainText: leftover.join(' | ') };
  }

  function escapeCsvCell(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\n\r;]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function formatProductsCsv(rows) {
    const headers = [
      'Item ID',
      'Title',
      'Price',
      'Numeric Price',
      'Currency',
      'Condition',
      'Availability',
      'Store Name',
      'Store ID',
      'Product URL',
      'Main Image URL',
      'Image Count',
      'All Image URLs',
      'Local Image Files',
      'Description / Specifics',
      'Listing Page URL',
      'Discovered Date',
      'Last Updated Date'
    ];

    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const r of rows) {
      lines.push([
        escapeCsvCell(r.itemId),
        escapeCsvCell(r.title),
        escapeCsvCell(r.price),
        escapeCsvCell(r.numericPrice !== null && r.numericPrice !== undefined ? r.numericPrice : ''),
        escapeCsvCell(r.currency),
        escapeCsvCell(r.condition),
        escapeCsvCell(r.availability),
        escapeCsvCell(r.storeName),
        escapeCsvCell(r.storeId),
        escapeCsvCell(r.productUrl),
        escapeCsvCell(r.mainImageUrl),
        escapeCsvCell(r.imageCount || 0),
        escapeCsvCell((r.imageUrls || []).join('; ')),
        escapeCsvCell((r.localFiles || []).join('; ')),
        escapeCsvCell(r.description),
        escapeCsvCell(r.listingPageUrl),
        escapeCsvCell(r.discoveredAt),
        escapeCsvCell(r.lastUpdatedAt)
      ].join(','));
    }

    // Prepend UTF-8 BOM (\uFEFF) so Excel opens UTF-8 characters properly
    return '\uFEFF' + lines.join('\r\n');
  }

  function escapeXml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function formatProductsXmlSpreadsheet(rows) {
    const headers = [
      'Item ID',
      'Title',
      'Price',
      'Numeric Price',
      'Currency',
      'Condition',
      'Availability',
      'Store Name',
      'Store ID',
      'Product URL',
      'Main Image URL',
      'Image Count',
      'All Image URLs',
      'Local Image Files',
      'Description / Specifics',
      'Listing Page URL',
      'Discovered Date',
      'Last Updated Date'
    ];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0968F6" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Number">
   <NumberFormat ss:Format="#,##0.00"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="eBay Products">
  <Table>
   <Row ss:StyleID="Header">
` + headers.map((h) => `    <Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`).join('\n') + `
   </Row>
`;

    for (const r of rows) {
      xml += '   <Row>\n';
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.itemId)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.title)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.price)}</Data></Cell>\n`;
      if (typeof r.numericPrice === 'number' && Number.isFinite(r.numericPrice)) {
        xml += `    <Cell ss:StyleID="Number"><Data ss:Type="Number">${r.numericPrice}</Data></Cell>\n`;
      } else {
        xml += `    <Cell><Data ss:Type="String"></Data></Cell>\n`;
      }
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.currency)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.condition)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.availability)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.storeName)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.storeId)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.productUrl)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.mainImageUrl)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="Number">${Number(r.imageCount || 0)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml((r.imageUrls || []).join('; '))}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml((r.localFiles || []).join('; '))}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.description)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.listingPageUrl)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.discoveredAt)}</Data></Cell>\n`;
      xml += `    <Cell><Data ss:Type="String">${escapeXml(r.lastUpdatedAt)}</Data></Cell>\n`;
      xml += '   </Row>\n';
    }

    xml += `  </Table>
 </Worksheet>
</Workbook>`;
    return xml;
  }

  function getExportFilename(storeName, ext) {
    const dateStr = new Date().toISOString().slice(0, 10);
    const cleanStore = storeName ? storeName.replace(/[^a-zA-Z0-9_\u00C0-\u017F-]+/g, '_').slice(0, 30) : 'all_stores';
    return `ebay_products_${cleanStore}_${dateStr}.${ext}`;
  }

  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  }

  async function mountLibrary(containerEl) {
    if (!containerEl) return null;

    const PAGE_SIZE = 60;
    let currentLimit = PAGE_SIZE;
    let selectedItemId = null;
    let activeGalleryIdx = 0;
    let currentItemIds = [];

    containerEl.innerHTML = `
      <div class="lib-stats-bar" id="libStatsGrid">
        <div class="stat-box"><div class="stat-num" id="libStatStores">0</div><div class="stat-lbl">Stores</div></div>
        <div class="stat-box"><div class="stat-num" id="libStatProducts">0</div><div class="stat-lbl">Products</div></div>
        <div class="stat-box"><div class="stat-num" id="libStatImages">0</div><div class="stat-lbl">Images Saved</div></div>
      </div>

      <div id="libListView">
        <div class="store-chips" id="libStoreChips"></div>

        <div class="toolbar">
          <div class="search-wrap">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
            </svg>
            <input type="text" id="libSearchInput" placeholder="Search title, item ID, store..." />
            <button type="button" class="search-clear hidden" id="libSearchClearBtn" title="Clear search">&times;</button>
          </div>
          <select id="libStoreFilter" title="Filter by store">
            <option value="">All stores</option>
          </select>
          <select id="libSortSelect" title="Sort products" style="max-width:135px;">
            <option value="newest">Newest</option>
            <option value="price_asc">Price: Low-High</option>
            <option value="price_desc">Price: High-Low</option>
            <option value="images_desc">Most Images</option>
            <option value="title_asc">Title: A-Z</option>
          </select>
        </div>

        <div class="lib-summary-row">
          <span id="libResultSummary"></span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button type="button" class="btn-sec hidden" id="libExportCsvBtn" title="Export products as CSV (Excel compatible)" style="height:26px;padding:0 8px;font-size:11px;">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              CSV
            </button>
            <button type="button" class="btn-sec hidden" id="libExportXlsBtn" title="Export products as Excel Workbook (.xls)" style="height:26px;padding:0 8px;font-size:11px;">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                <polyline points="14 2 14 8 20 8"/>
                <line x1="8" y1="13" x2="16" y2="13"/>
                <line x1="8" y1="17" x2="16" y2="17"/>
              </svg>
              Excel
            </button>
            <button type="button" class="btn-ghost-danger hidden" id="libClearResultsBtn" title="Clear scraped results">Clear Results</button>
          </div>
        </div>

        <div class="product-list" id="libProductList"></div>
        <div class="load-more-wrap hidden" id="libLoadMoreWrap">
          <button type="button" class="btn-sec" id="libLoadMoreBtn">Load more</button>
        </div>
      </div>

      <div id="libDetailView" class="hidden">
        <div class="detail-topbar">
          <div class="detail-nav-group">
            <button type="button" class="btn-sec" id="libBackBtn">&larr; Library</button>
            <button type="button" class="btn-sec" id="libPrevItemBtn" title="Previous product">&lsaquo;</button>
            <button type="button" class="btn-sec" id="libNextItemBtn" title="Next product">&rsaquo;</button>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn-ghost-danger" id="libDeleteProductBtn" title="Delete product from local storage">Delete</button>
            <a id="libDetailExternalUrl" class="product-link" target="_blank" rel="noopener noreferrer">Open on eBay &nearr;</a>
          </div>
        </div>
        <div id="libDetailBody"></div>
      </div>
    `;

    const searchInput = containerEl.querySelector('#libSearchInput');
    const searchClearBtn = containerEl.querySelector('#libSearchClearBtn');
    const storeFilter = containerEl.querySelector('#libStoreFilter');
    const sortSelect = containerEl.querySelector('#libSortSelect');
    const storeChipsEl = containerEl.querySelector('#libStoreChips');
    const productListEl = containerEl.querySelector('#libProductList');
    const summaryEl = containerEl.querySelector('#libResultSummary');
    const exportCsvBtn = containerEl.querySelector('#libExportCsvBtn');
    const exportXlsBtn = containerEl.querySelector('#libExportXlsBtn');
    const clearResultsBtn = containerEl.querySelector('#libClearResultsBtn');
    const loadMoreWrap = containerEl.querySelector('#libLoadMoreWrap');
    const loadMoreBtn = containerEl.querySelector('#libLoadMoreBtn');
    const listViewEl = containerEl.querySelector('#libListView');
    const detailViewEl = containerEl.querySelector('#libDetailView');
    const detailBodyEl = containerEl.querySelector('#libDetailBody');
    const detailExternalUrl = containerEl.querySelector('#libDetailExternalUrl');
    const deleteProductBtn = containerEl.querySelector('#libDeleteProductBtn');
    const backBtn = containerEl.querySelector('#libBackBtn');
    const prevItemBtn = containerEl.querySelector('#libPrevItemBtn');
    const nextItemBtn = containerEl.querySelector('#libNextItemBtn');

    function updatePrevNextButtons() {
      const idx = currentItemIds.indexOf(selectedItemId);
      prevItemBtn.disabled = idx <= 0;
      nextItemBtn.disabled = idx === -1 || idx >= currentItemIds.length - 1;
    }

    async function renderDetail(itemId, resetImageIndex = false) {
      selectedItemId = itemId;
      if (resetImageIndex) activeGalleryIdx = 0;

      const data = await DB.getProductWithImages(itemId);
      if (!data) {
        selectedItemId = null;
        return;
      }

      const { product, images } = data;
      if (activeGalleryIdx >= images.length) activeGalleryIdx = 0;
      const activeImg = images[activeGalleryIdx] || null;

      listViewEl.classList.add('hidden');
      detailViewEl.classList.remove('hidden');
      detailExternalUrl.href = product.productUrl || '#';
      updatePrevNextButtons();

      const parsedDesc = parseSpecs(product.description);

      detailBodyEl.innerHTML = `
        <div class="detail-layout">
          <div class="stage-card">
            <div class="stage-main">
              ${activeImg
                ? `<a href="${escapeHtml(activeImg.imageUrl)}" target="_blank" rel="noopener noreferrer" style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;" title="Open full resolution image">
                    <img id="stageMainImg" src="${escapeHtml(activeImg.imageUrl)}" alt="Product image ${activeImg.imagePosition}" />
                  </a>`
                : `<div style="color:#667085;font-size:12px;">No images recorded</div>`
              }
              ${images.length ? `<div class="stage-counter">${activeGalleryIdx + 1} / ${images.length}</div>` : ''}
              ${activeImg ? `<div class="stage-status-wrap"><span class="badge ${statusBadgeClass(activeImg.downloadStatus)}">${escapeHtml(activeImg.downloadStatus)}</span></div>` : ''}
            </div>
            ${activeImg ? `
              <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:var(--muted);">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(activeImg.localFilename || activeImg.imageUrl)}">
                  ${escapeHtml(activeImg.localFilename || 'Not yet downloaded')}
                </span>
                <a class="product-link" href="${escapeHtml(activeImg.imageUrl)}" target="_blank" rel="noopener noreferrer">Full size &nearr;</a>
              </div>
              ${activeImg.error ? `<div style="margin-top:4px;font-size:11px;color:var(--danger);">${escapeHtml(activeImg.error)}</div>` : ''}
            ` : ''}

            <div class="gallery-grid">
              ${images.map((img, i) => `
                <div class="gallery-item ${i === activeGalleryIdx ? 'active' : ''}" data-gallery-idx="${i}">
                  <img src="${escapeHtml(img.imageUrl)}" alt="Image ${img.imagePosition}" loading="lazy" />
                  <div class="gallery-caption">#${img.imagePosition} &middot; ${escapeHtml(img.downloadStatus)}</div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="card" style="margin-bottom:0;">
            <h2 style="margin:0 0 10px;font-size:15px;line-height:1.35;">${escapeHtml(product.title)}</h2>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:10px;">
              <span class="product-price" style="font-size:16px;">${escapeHtml(product.price || 'Price N/A')}</span>
              <span class="id-pill" data-copy-id="${escapeHtml(product.itemId)}" style="cursor:pointer;" title="Click to copy Item ID">#${escapeHtml(product.itemId)}</span>
              ${product.condition ? `<span class="badge badge-neutral">${escapeHtml(product.condition)}</span>` : ''}
              ${product.availability ? `<span class="badge badge-info">${escapeHtml(product.availability)}</span>` : ''}
            </div>

            <div class="kv-row"><span class="kv-label">Store</span><span class="kv-value">${escapeHtml(product.storeName || product.storeId)}</span></div>
            <div class="kv-row"><span class="kv-label">Images</span><span class="kv-value">${images.length}</span></div>
            <div class="kv-row"><span class="kv-label">Discovered</span><span class="kv-value">${escapeHtml(new Date(product.discoveredAt || product.lastUpdatedAt).toLocaleString())}</span></div>
            <div class="kv-row"><span class="kv-label">Updated</span><span class="kv-value">${escapeHtml(new Date(product.lastUpdatedAt || product.discoveredAt).toLocaleString())}</span></div>

            ${parsedDesc.specs.length ? `
              <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
                <div class="card-title" style="margin-bottom:6px;">Item Specifics</div>
                <div class="specs-grid">
                  ${parsedDesc.specs.map((s) => `
                    <div class="spec-pill">
                      <div class="spec-key">${escapeHtml(s.key)}</div>
                      <div class="spec-val">${escapeHtml(s.val)}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            ${parsedDesc.plainText ? `
              <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:12px;color:var(--text-secondary);">
                ${escapeHtml(parsedDesc.plainText)}
              </div>
            ` : ''}
          </div>
        </div>
      `;

      for (const thumb of detailBodyEl.querySelectorAll('.gallery-item')) {
        thumb.addEventListener('click', () => {
          activeGalleryIdx = parseInt(thumb.getAttribute('data-gallery-idx') || '0', 10);
          renderDetail(selectedItemId, false);
        });
      }

      const copyPill = detailBodyEl.querySelector('[data-copy-id]');
      if (copyPill) {
        copyPill.addEventListener('click', () => {
          navigator.clipboard?.writeText(copyPill.getAttribute('data-copy-id') || '').then(() => {
            showToast('Copied Item ID');
          }).catch(() => {});
        });
      }
    }

    async function refresh() {
      const [stats, stores, productsRes] = await Promise.all([
        DB.getStats(),
        DB.getAllStores(),
        DB.getProducts({
          storeId: storeFilter.value,
          search: searchInput.value,
          sortBy: sortSelect.value,
          limit: currentLimit,
          offset: 0
        })
      ]);

      containerEl.querySelector('#libStatStores').textContent = String(stats.storeCount);
      containerEl.querySelector('#libStatProducts').textContent = String(stats.productCount);
      containerEl.querySelector('#libStatImages').textContent = `${stats.completedImages}/${stats.totalImages}`;

      const prevSelectedStore = storeFilter.value;
      storeFilter.innerHTML = `<option value="">All stores (${stores.length})</option>` +
        stores.map((s) => `<option value="${escapeHtml(s.storeId)}">${escapeHtml(s.storeName)} (${s.totalProducts || 0})</option>`).join('');
      if (stores.some((s) => s.storeId === prevSelectedStore)) {
        storeFilter.value = prevSelectedStore;
      }

      // Render quick filter chips when stores exist
      if (stores.length > 0) {
        storeChipsEl.classList.remove('hidden');
        storeChipsEl.innerHTML = [
          `<button type="button" class="chip-btn ${!storeFilter.value ? 'active' : ''}" data-chip-store="">All (${stats.productCount})</button>`,
          ...stores.slice(0, 8).map((s) => `
            <button type="button" class="chip-btn ${storeFilter.value === s.storeId ? 'active' : ''}" data-chip-store="${escapeHtml(s.storeId)}">
              ${escapeHtml(s.storeName)} (${s.totalProducts || 0})
            </button>
          `)
        ].join('');

        for (const chip of storeChipsEl.querySelectorAll('.chip-btn')) {
          chip.addEventListener('click', () => {
            storeFilter.value = chip.getAttribute('data-chip-store') || '';
            currentLimit = PAGE_SIZE;
            refresh();
          });
        }
      } else {
        storeChipsEl.classList.add('hidden');
      }

      currentItemIds = productsRes.items.map((p) => p.itemId);

      if (selectedItemId) {
        await renderDetail(selectedItemId, false);
        return;
      }

      searchClearBtn.classList.toggle('hidden', !searchInput.value);
      summaryEl.textContent = productsRes.total
        ? `Showing ${productsRes.items.length} of ${productsRes.total} products`
        : 'No matching products';

      if (stats.productCount > 0) {
        exportCsvBtn.classList.remove('hidden');
        exportXlsBtn.classList.remove('hidden');
        clearResultsBtn.classList.remove('hidden');
        clearResultsBtn.textContent = storeFilter.value ? 'Clear This Store' : 'Clear All';
        clearResultsBtn.title = storeFilter.value
          ? 'Clear scraped products for this store'
          : 'Clear all scraped products and stores from local storage';
      } else {
        exportCsvBtn.classList.add('hidden');
        exportXlsBtn.classList.add('hidden');
        clearResultsBtn.classList.add('hidden');
      }

      if (!productsRes.items.length) {
        loadMoreWrap.classList.add('hidden');
        productListEl.innerHTML = `
          <div class="empty-state">
            <strong>${searchInput.value || storeFilter.value ? 'No matching products' : 'No saved products yet'}</strong>
            <span>${searchInput.value || storeFilter.value ? 'Try clearing your search or switching store filters.' : 'Open an eBay Store tab and click SCRAPE THIS STORE to populate your local catalog.'}</span>
          </div>
        `;
        return;
      }

      productListEl.innerHTML = productsRes.items.map((p) => `
        <div class="product-card" data-item-id="${escapeHtml(p.itemId)}">
          <div class="product-thumb-wrap">
            ${p.mainImageUrl
              ? `<img class="product-thumb" src="${escapeHtml(p.mainImageUrl)}" alt="${escapeHtml(p.title)}" loading="lazy" />`
              : `<span style="font-size:10px;color:#98a2b3;">No img</span>`
            }
            <span class="thumb-count">${p.imageCount || 0}</span>
          </div>
          <div class="product-info">
            <div>
              <h4 class="product-title">${escapeHtml(p.title)}</h4>
              <div class="product-meta">
                <span class="product-price">${escapeHtml(p.price || '—')}</span>
                <span class="id-pill">${escapeHtml(p.itemId)}</span>
                ${p.condition ? `<span>${escapeHtml(p.condition)}</span>` : ''}
              </div>
            </div>
            <div class="product-footer">
              <span class="store-tag">${escapeHtml(p.storeName || p.storeId)}</span>
              <a class="product-link" href="${escapeHtml(p.productUrl)}" target="_blank" rel="noopener noreferrer">eBay &nearr;</a>
            </div>
          </div>
        </div>
      `).join('');

      loadMoreWrap.classList.toggle('hidden', productsRes.items.length >= productsRes.total);
      loadMoreBtn.textContent = `Load more (${productsRes.total - productsRes.items.length} remaining)`;

      for (const card of productListEl.querySelectorAll('.product-card')) {
        card.addEventListener('click', (e) => {
          if (e.target.closest('a')) return;
          renderDetail(card.getAttribute('data-item-id'), true);
        });
      }
    }

    backBtn.addEventListener('click', () => {
      selectedItemId = null;
      detailViewEl.classList.add('hidden');
      listViewEl.classList.remove('hidden');
      refresh();
    });

    prevItemBtn.addEventListener('click', () => {
      const idx = currentItemIds.indexOf(selectedItemId);
      if (idx > 0) renderDetail(currentItemIds[idx - 1], true);
    });

    nextItemBtn.addEventListener('click', () => {
      const idx = currentItemIds.indexOf(selectedItemId);
      if (idx !== -1 && idx < currentItemIds.length - 1) renderDetail(currentItemIds[idx + 1], true);
    });

    searchInput.addEventListener('input', () => {
      currentLimit = PAGE_SIZE;
      refresh();
    });

    searchClearBtn.addEventListener('click', () => {
      searchInput.value = '';
      currentLimit = PAGE_SIZE;
      refresh();
      searchInput.focus();
    });

    storeFilter.addEventListener('change', () => {
      currentLimit = PAGE_SIZE;
      refresh();
    });

    sortSelect.addEventListener('change', () => {
      currentLimit = PAGE_SIZE;
      refresh();
    });

    loadMoreBtn.addEventListener('click', () => {
      currentLimit += PAGE_SIZE;
      refresh();
    });

    exportCsvBtn.addEventListener('click', async () => {
      const currentStoreId = storeFilter.value;
      const storeName = storeFilter.value ? (storeFilter.options[storeFilter.selectedIndex]?.text || '') : '';
      const rows = await DB.getAllExportRows({ storeId: currentStoreId, search: searchInput.value });
      if (!rows.length) {
        showToast('No products to export');
        return;
      }
      const csv = formatProductsCsv(rows);
      const filename = getExportFilename(storeName, 'csv');
      downloadBlob(csv, filename, 'text/csv;charset=utf-8;');
      showToast(`Exported ${rows.length} products to CSV`);
    });

    exportXlsBtn.addEventListener('click', async () => {
      const currentStoreId = storeFilter.value;
      const storeName = storeFilter.value ? (storeFilter.options[storeFilter.selectedIndex]?.text || '') : '';
      const rows = await DB.getAllExportRows({ storeId: currentStoreId, search: searchInput.value });
      if (!rows.length) {
        showToast('No products to export');
        return;
      }
      const xml = formatProductsXmlSpreadsheet(rows);
      const filename = getExportFilename(storeName, 'xls');
      downloadBlob(xml, filename, 'application/vnd.ms-excel;charset=utf-8;');
      showToast(`Exported ${rows.length} products to Excel`);
    });

    clearResultsBtn.addEventListener('click', async () => {
      const currentStoreId = storeFilter.value;
      const storeName = storeFilter.options[storeFilter.selectedIndex]?.text || '';
      if (currentStoreId) {
        const confirmed = confirm(`Delete all scraped products for:\n${storeName}?\n\nTip: To clear all stores, switch store filter to "All stores".`);
        if (!confirmed) return;
        await chrome.runtime.sendMessage({
          type: root.EbayScraperConstants.MSG.CLEAR_STORE_DATA,
          storeId: currentStoreId
        });
        showToast('Cleared store data');
      } else {
        const confirmed = confirm('Delete ALL scraped products and stores from local storage?\n\nThis will completely reset the database.');
        if (!confirmed) return;
        await chrome.runtime.sendMessage({
          type: root.EbayScraperConstants.MSG.CLEAR_ALL_DATA
        });
        showToast('Cleared all scraped results');
      }
      currentLimit = PAGE_SIZE;
      await refresh();
    });

    deleteProductBtn.addEventListener('click', async () => {
      if (!selectedItemId) return;
      const confirmed = confirm('Delete this product and its images from local storage?');
      if (!confirmed) return;
      await chrome.runtime.sendMessage({
        type: root.EbayScraperConstants.MSG.DELETE_PRODUCT,
        itemId: selectedItemId
      });
      showToast('Product removed');
      backBtn.click();
    });

    await refresh();
    return { refresh };
  }

  root.EbayLibraryView = { mountLibrary };
})(globalThis);
