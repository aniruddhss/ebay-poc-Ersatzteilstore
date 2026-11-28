(function initExtractor(root) {
  const { CHALLENGE_PATTERNS } = root.EbayScraperConstants;
  const {
    detectStoreFromUrl,
    extractItemId,
    canonicalizeProductUrl,
    normalizePageUrl,
    extractImageHash,
    pickBestImageFromSrcset,
    getEbayImageResolutionScore,
    normalizeEbayImageUrl,
    upgradeEbayImageToMax,
    parsePriceText,
    safeParseUrl
  } = root.EbayUrlUtils;

  function cleanText(str) {
    return (str || '').replace(/\s+/g, ' ').trim();
  }

  function isElementHidden(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    const styleAttr = (el.getAttribute('style') || '').toLowerCase();
    if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(styleAttr)) return true;
    if (typeof root.getComputedStyle === 'function') {
      try {
        const cs = root.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
      } catch {
        // Ignore computed style errors in non-browser DOM test environments
      }
    }
    return false;
  }

  const EXCLUDED_ANCESTOR_SELECTORS = [
    'header',
    'nav',
    'footer',
    'aside',
    '[role="banner"]',
    '[role="navigation"]',
    '[role="contentinfo"]',
    '.merch-module',
    '[class*="merch-"]',
    '[data-testid*="recs"]',
    '[data-testid*="merch"]',
    '[data-testid*="carousel"]',
    '.vi-evo-row',
    '#RelatedItems',
    'li.srp-river-answer',
    '.srp-river-answer',
    '.srp-related-searches',
    '[aria-label*="Ähnliche"]',
    '[aria-label*="Similar"]',
    '[aria-label*="Gesponsert"]',
    '[aria-label*="Sponsored"]'
  ].join(',');

  function isInsideExcludedContainer(el) {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest(EXCLUDED_ANCESTOR_SELECTORS)) return true;
    // Also exclude eBay recommendation carousels by heading proximity
    const section = el.closest('section, [data-testid]');
    if (section) {
      const label = (
        section.getAttribute('aria-label') ||
        section.getAttribute('data-testid') ||
        ''
      ).toLowerCase();
      if (/ähnliche|similar|gesponsert|sponsored|mehr entdecken|customers also|related/.test(label)) {
        return true;
      }
    }
    return false;
  }

  function detectPageHealth(doc, url) {
    const title = cleanText(doc?.title || '');
    const bodyText = cleanText((doc?.body?.innerText || doc?.body?.textContent || '').slice(0, 5000));
    const combined = `${title}\n${bodyText}`;

    // Check explicit captcha/challenge DOM markers
    const hasCaptchaEl = Boolean(
      doc?.querySelector('#captcha_form, #px-captcha, [id*="captcha"], iframe[src*="captcha"], iframe[src*="turnstile"], iframe[src*="recaptcha"]')
    );

    if (hasCaptchaEl) {
      return {
        ok: false,
        blocked: true,
        reason: `Anti-bot or CAPTCHA challenge detected on ${url} (${title || 'verification required'})`
      };
    }

    for (const pattern of CHALLENGE_PATTERNS) {
      if (pattern.test(combined)) {
        return {
          ok: false,
          blocked: true,
          reason: `Access challenge detected on ${url}: matched "${pattern.source}"`
        };
      }
    }

    // Check eBay store/page not found errors
    if (/404|seite wurde leider nicht gefunden|shop existiert nicht|store doesn't exist|error page/i.test(title)) {
      return {
        ok: false,
        blocked: false,
        reason: `eBay returned an error or missing page (${title})`
      };
    }

    return { ok: true, blocked: false, reason: null };
  }

  function extractStoreMetadata(doc, url) {
    const detected = detectStoreFromUrl(url);
    const nameSelectors = [
      'h1.str-header__title',
      '.str-header__title',
      '[data-testid="str-header"] h1',
      '.str-seller-card__store-name',
      '.str-header__seller-name',
      'h1.x-store-header__title',
      '.x-sellercard-atf__info__about-seller a',
      '.ux-seller-section__item--seller a',
      '.mbg-nw'
    ];

    let storeName = '';
    for (const sel of nameSelectors) {
      const el = doc?.querySelector(sel);
      const txt = cleanText(el?.textContent);
      if (txt && txt.length > 1 && !/^ebay/i.test(txt)) {
        storeName = txt;
        break;
      }
    }

    if (!storeName && detected.kind === 'str') {
      const h1 = cleanText(doc?.querySelector('main h1, #mainContent h1, h1')?.textContent);
      if (h1 && h1.length > 1 && !/alle artikel|ergebnisse/i.test(h1)) {
        storeName = h1;
      }
    }

    if (!storeName) {
      const ogTitle = cleanText(doc?.querySelector('meta[property="og:title"]')?.getAttribute('content'));
      const rawTitle = ogTitle || cleanText(doc?.title);
      if (rawTitle) {
        storeName = rawTitle
          .replace(/\s*\|\s*eBay(?:\.[a-z.]+)?(?:\s*Shops?)?.*$/i, '')
          .replace(/\s*-\s*eBay(?:\.[a-z.]+)?.*$/i, '')
          .trim();
      }
    }

    // Detect seller _ssn if linked on page
    let sellerName = null;
    const ssnAnchor = doc?.querySelector('a[href*="_ssn="]');
    if (ssnAnchor) {
      const parsed = safeParseUrl(ssnAnchor.getAttribute('href') || '');
      if (parsed) sellerName = parsed.searchParams.get('_ssn');
    }
    if (!sellerName && detected.kind === 'sch') {
      sellerName = detected.storeSlug;
    }

    return {
      ...detected,
      storeName: storeName || detected.storeNameGuess || sellerName || 'eBay Store',
      sellerName
    };
  }

  function extractJsonLdObjects(doc) {
    const scripts = Array.from(doc?.querySelectorAll('script[type="application/ld+json"]') || []);
    const objects = [];
    for (const script of scripts) {
      const raw = (script.textContent || '').trim();
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          objects.push(...parsed);
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed['@graph'])) {
            objects.push(...parsed['@graph']);
          } else {
            objects.push(parsed);
          }
        }
      } catch {
        // Ignore malformed JSON-LD
      }
    }
    return objects;
  }

  /**
   * Determine if a /str/ landing page only shows curated showcases and has an "Alle Artikel" link.
   */
  function findAllItemsUrl(doc, url, extractedCardCount = 0, hasPagination = false) {
    const parsedCurrent = safeParseUrl(url);
    if (!parsedCurrent) return { shouldRedirectToAllItems: false, allItemsUrl: null, reason: '' };

    // Already on /sch/ search view or explicitly paginated _pgn=
    if (/^\/sch\//i.test(parsedCurrent.pathname) || parsedCurrent.searchParams.has('_pgn')) {
      return { shouldRedirectToAllItems: false, allItemsUrl: null, reason: 'Already in listing view' };
    }

    const currentNorm = normalizePageUrl(url);
    const anchors = Array.from(doc?.querySelectorAll('a[href]') || []);
    const candidates = [];

    for (const a of anchors) {
      const rawHref = a.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
      let absHref;
      try {
        absHref = new URL(rawHref, url).href;
      } catch {
        continue;
      }
      if (normalizePageUrl(absHref) === currentNorm) continue;

      const text = cleanText(a.textContent || a.getAttribute('aria-label') || '');
      const cls = (a.className || '').toLowerCase();
      const testId = (a.getAttribute('data-testid') || '').toLowerCase();
      const isAllText = /^(alle\s*artikel(\s*ansehen)?|alle\s*angebote|alle\s*anzeigen|shop\s*all|see\s*all(\s*items)?|view\s*all(\s*items)?)$/i.test(text);
      const containsAllText = /\b(alle\s*artikel|alle\s*angebote|shop\s*all|see\s*all)\b/i.test(text);
      const isSchSeller = /\/sch\/(?:i\.html|[^/]+\/m\.html)/i.test(absHref) && /_ssn=/i.test(absHref);
      const isStrTab = /\/str\/[^/]+/i.test(absHref) && (/_storecat=|rt=nc|_sop=|tab=all/i.test(absHref) || isAllText);

      let score = 0;
      if (isAllText) score += 50;
      else if (containsAllText) score += 25;
      if (isSchSeller) score += 40;
      if (isStrTab) score += 20;
      if (cls.includes('see-all') || testId.includes('all-items')) score += 20;

      if (score >= 40) {
        candidates.push({ url: absHref, score, text });
      }
    }

    if (!candidates.length) {
      return { shouldRedirectToAllItems: false, allItemsUrl: null, reason: 'No Alle Artikel link found' };
    }

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];

    // If current page lacks pagination and has few cards (likely a showcase landing page), redirect to Alle Artikel
    if (!hasPagination && extractedCardCount < 24) {
      return {
        shouldRedirectToAllItems: true,
        allItemsUrl: best.url,
        reason: `Store landing page has ${extractedCardCount} items without pagination; following "${best.text || 'Alle Artikel'}"`
      };
    }

    // Also redirect if there are zero items or explicit _ssn link when page has no main result count
    if (extractedCardCount === 0) {
      return {
        shouldRedirectToAllItems: true,
        allItemsUrl: best.url,
        reason: `No product cards on landing page; following "${best.text || 'Alle Artikel'}"`
      };
    }

    return { shouldRedirectToAllItems: false, allItemsUrl: best.url, reason: 'Current page already lists paginated catalog' };
  }

  function isValidCardTitle(title) {
    if (!title) return false;
    const t = cleanText(title);
    if (t.length < 3) return false;
    if (/^shop on ebay$/i.test(t)) return false;
    if (/^(eur|usd|gbp|chf|\$|€|£)?\s*\d+[.,]?\d*$/i.test(t)) return false;
    if (/^(sofort-kaufen|buy it now|preisvorschlag|anzeige|gesponsert)$/i.test(t)) return false;
    return true;
  }

  function stripTitleBadges(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    const badgeNodes = clone.querySelectorAll('.LIGHT_HIGHLIGHT, .s-item__new-listing, .clipped, .sr-only');
    for (const b of badgeNodes) {
      const txt = cleanText(b.textContent);
      if (/^(neues angebot|new listing|wird in neuem fenster.*|opens in a new window.*)$/i.test(txt)) {
        b.remove();
      }
    }
    return cleanText(clone.textContent);
  }

  function extractCardTitle(card, primaryAnchor) {
    const titleSelectors = [
      '.s-item__title',
      '.s-card__title',
      '[data-testid="item-title"]',
      '[data-testid*="title"]',
      '[role="heading"]',
      'h2',
      'h3',
      'h4',
      '.str-item-card__title',
      '.brw-river__title'
    ];

    for (const sel of titleSelectors) {
      const el = card.querySelector(sel);
      if (el) {
        const txt = stripTitleBadges(el);
        if (isValidCardTitle(txt)) return txt;
      }
    }

    // Try anchor text (from any /itm/ anchor in card)
    const itmAnchors = Array.from(card.querySelectorAll('a[href*="/itm/"], a[href*="iid="]'));
    if (primaryAnchor && !itmAnchors.includes(primaryAnchor)) itmAnchors.unshift(primaryAnchor);

    for (const a of itmAnchors) {
      const txt = stripTitleBadges(a);
      if (isValidCardTitle(txt)) return txt;
      const aria = cleanText(a.getAttribute('aria-label'));
      if (isValidCardTitle(aria)) return aria;
    }

    // Try image alt
    const imgs = Array.from(card.querySelectorAll('img[alt]'));
    for (const img of imgs) {
      const alt = cleanText(img.getAttribute('alt'))
        .replace(/\s*-\s*bild wird geöffnet.*$/i, '')
        .replace(/\s*-\s*opens in a new window.*$/i, '')
        .trim();
      if (isValidCardTitle(alt)) return alt;
    }

    return '';
  }

  function extractBestImageFromImgElement(img) {
    if (!img) return null;
    const candidates = [];

    // 1. High-resolution zoom attribute
    for (const attr of ['data-zoom-src', 'data-zoom-image', 'data-full-image']) {
      const val = img.getAttribute(attr);
      if (val) candidates.push(val);
    }

    // 2. Srcset attributes on img
    for (const attr of ['srcset', 'data-srcset', 'lazy-srcset']) {
      const srcset = img.getAttribute(attr);
      if (srcset) {
        const bestSrcset = pickBestImageFromSrcset(srcset);
        if (bestSrcset) candidates.push(bestSrcset);
      }
    }

    // 3. Parent <picture> element sources
    const picture = typeof img.closest === 'function' ? img.closest('picture') : null;
    if (picture) {
      for (const source of picture.querySelectorAll('source[srcset], source[data-srcset]')) {
        const s = source.getAttribute('srcset') || source.getAttribute('data-srcset');
        const best = pickBestImageFromSrcset(s);
        if (best) candidates.push(best);
      }
    }

    // 4. Lazy-loading data attributes on img and parent container
    for (const attr of ['data-src', 'data-img-src', 'data-lazy-src', 'data-original', 'data-image', 'data-url', 'src']) {
      const val = img.getAttribute(attr);
      if (val) candidates.push(val);
    }

    // 5. Parent container lazy attributes
    const parent = img.parentElement;
    if (parent) {
      for (const attr of ['data-src', 'data-img-src', 'data-zoom-src']) {
        const val = parent.getAttribute(attr);
        if (val) candidates.push(val);
      }
    }

    const valid = candidates
      .map((u) => normalizeEbayImageUrl(u))
      .filter(Boolean);

    if (!valid.length) return null;
    valid.sort((a, b) => getEbayImageResolutionScore(b) - getEbayImageResolutionScore(a));
    return valid[0];
  }

  function extractCardPrice(card) {
    const priceSelectors = [
      '.s-item__price',
      '.s-card__price',
      '[data-testid*="price"]',
      '[class*="price"]',
      '.str-item-card__price'
    ];

    for (const sel of priceSelectors) {
      const el = card.querySelector(sel);
      if (!el) continue;
      const txt = cleanText(el.textContent);
      if (txt && /\d/.test(txt)) {
        const parsed = parsePriceText(txt);
        if (parsed.numericPrice !== null || parsed.currency) {
          return parsed;
        }
      }
    }

    // Fallback: scan card text lines for currency pattern
    const rawLines = (card.innerText || card.textContent || '').split(/\n+/);
    for (const line of rawLines) {
      const t = cleanText(line);
      if (!t || t.length > 60) continue;
      if (/(?:€|EUR|\$|£|CHF)\s*\d|\d+[.,]\d{2}\s*(?:€|EUR|\$|£|CHF)/i.test(t)) {
        if (/versand|shipping|porto/i.test(t)) continue;
        const parsed = parsePriceText(t);
        if (parsed.numericPrice !== null) return parsed;
      }
    }

    return { priceText: '', numericPrice: null, currency: '' };
  }

  function extractCardConditionAndAvailability(card) {
    let condition = '';
    let availability = '';

    const condSelectors = [
      '.SECONDARY_INFO',
      '.s-item__subtitle',
      '.s-card__subtitle',
      '[class*="condition"]'
    ];
    for (const sel of condSelectors) {
      const el = card.querySelector(sel);
      const txt = cleanText(el?.textContent);
      if (txt && txt.length < 80) {
        condition = txt;
        break;
      }
    }

    const cardText = cleanText(card.innerText || card.textContent || '');
    if (!condition) {
      const condMatch = cardText.match(/\b(Brandneu|Neu\s*\(Sonstige\)|Neu|Gebraucht|Vom Hersteller generalüberholt|Generalüberholt|Als Ersatzteil\s*\/\s*defekt|B-Ware|Open box|Refurbished)\b/i);
      if (condMatch) condition = condMatch[1];
    }

    const availMatch = cardText.match(/(Nur noch \d+ verfügbar|\d+\s*verfügbar|\d+\s*verkauft|Letzter Artikel|Auf Lager|Nicht vorrätig|Only \d+ left|\d+ sold|Last one|In stock)/i);
    if (availMatch) {
      availability = availMatch[1];
    }

    return { condition, availability };
  }

  function discoverCardElements(doc) {
    const explicitSelectors = [
      'ul.srp-results > li.s-item',
      'ul.srp-results > li.s-card',
      'li.s-item',
      'li.s-card',
      'div.s-card',
      '.brw-river > li',
      '.brw-river__item',
      '.str-item-card',
      '.str-gallery-item',
      '.str-list-item',
      '[data-testid*="item-card"]',
      '[data-view*="mi:1686"]'
    ];

    const seenElements = new Set();
    const candidateCards = [];

    const combinedMatches = doc?.querySelectorAll(explicitSelectors.join(',')) || [];
    for (const el of combinedMatches) {
      if (seenElements.has(el)) continue;
      if (isElementHidden(el) || isInsideExcludedContainer(el)) continue;
      seenElements.add(el);
      candidateCards.push(el);
    }

    // Strategy B: Layout-agnostic dynamic repeating-container discovery from /itm/ anchors
    const rootScope = doc?.querySelector('#srp-river-main, main, #mainContent, .str-main') || doc?.body;
    const itemAnchors = Array.from(rootScope?.querySelectorAll('a[href*="/itm/"], a[href*="iid="]') || []);

    for (const anchor of itemAnchors) {
      if (isElementHidden(anchor) || isInsideExcludedContainer(anchor)) continue;
      const itemId = extractItemId(anchor.getAttribute('href') || anchor.href || '');
      if (!itemId) continue;

      // Skip if already inside an explicit candidate card
      if (candidateCards.some((c) => c.contains(anchor))) continue;

      // Walk up up to 6 levels to find repeating card container
      let current = anchor.parentElement;
      let chosen = null;
      for (let depth = 0; depth < 6 && current && current !== rootScope && current !== doc?.body; depth += 1) {
        const tag = current.tagName;
        if (tag === 'LI' || tag === 'ARTICLE' || tag === 'DIV') {
          // Count unique item IDs inside this container
          const innerLinks = current.querySelectorAll('a[href*="/itm/"], a[href*="iid="]');
          const innerIds = new Set();
          for (const l of innerLinks) {
            const id = extractItemId(l.getAttribute('href') || l.href || '');
            if (id) innerIds.add(id);
          }

          if (innerIds.size === 1) {
            const parent = current.parentElement;
            const siblingCount = parent
              ? Array.from(parent.children).filter((ch) => ch.tagName === tag).length
              : 0;
            if (tag === 'LI' || tag === 'ARTICLE' || siblingCount >= 2) {
              chosen = current;
            }
          } else if (innerIds.size > 1) {
            break;
          }
        }
        current = current.parentElement;
      }

      if (chosen && !seenElements.has(chosen) && !isInsideExcludedContainer(chosen)) {
        seenElements.add(chosen);
        candidateCards.push(chosen);
      }
    }

    // Remove parent wrappers if a child card is already in the list
    return candidateCards.filter((el) =>
      !candidateCards.some((other) => other !== el && el.contains(other))
    );
  }

  function extractPagination(doc, currentUrl) {
    const currentParsed = safeParseUrl(currentUrl);
    const currentPgn = currentParsed ? parseInt(currentParsed.searchParams.get('_pgn') || '1', 10) || 1 : 1;

    const navRoot = doc?.querySelector('nav.pagination, .pagination, [role="navigation"][aria-label*="Pagin"], [role="navigation"][aria-label*="Seite"]') || doc;

    let currentPageNumber = currentPgn;
    const currentEl = navRoot?.querySelector('[aria-current="page"], [aria-current="true"], .pagination__item--current');
    if (currentEl) {
      const num = parseInt(cleanText(currentEl.textContent), 10);
      if (Number.isFinite(num) && num > 0) currentPageNumber = num;
    }

    let nextPageUrl = null;
    let nextReason = '';

    // 1. Explicit next button/link
    const nextCandidates = Array.from(
      navRoot?.querySelectorAll('a.pagination__next, a[rel="next"], a[aria-label*="Nächste"], a[aria-label*="Next"]') || []
    );
    for (const nextEl of nextCandidates) {
      const ariaDisabled = nextEl.getAttribute('aria-disabled');
      const cls = (nextEl.className || '').toLowerCase();
      if (ariaDisabled === 'true' || cls.includes('disabled')) {
        nextReason = 'Next pagination link is disabled';
        continue;
      }
      const rawHref = nextEl.getAttribute('href');
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      try {
        const resolved = new URL(rawHref, currentUrl).href;
        if (normalizePageUrl(resolved) !== normalizePageUrl(currentUrl)) {
          nextPageUrl = resolved;
          nextReason = 'Found explicit next-page link';
          break;
        }
      } catch {
        // Ignore invalid URL
      }
    }

    // Check if there is a disabled <button class="pagination__next">
    if (!nextPageUrl) {
      const disabledBtn = navRoot?.querySelector('button.pagination__next[disabled], button.pagination__next[aria-disabled="true"], .pagination__next--disabled');
      if (disabledBtn) {
        nextReason = 'Next pagination button is disabled (end of catalog)';
      }
    }

    // 2. Numbered pagination links fallback (page currentPageNumber + 1)
    const targetPage = currentPageNumber + 1;
    const numberedLinks = Array.from(navRoot?.querySelectorAll('ol.pagination__items a[href], a.pagination__item[href], a[href*="_pgn="]') || []);
    let maxVisiblePage = currentPageNumber;

    for (const link of numberedLinks) {
      const rawHref = link.getAttribute('href');
      if (!rawHref || rawHref === '#') continue;
      let resolved;
      try {
        resolved = new URL(rawHref, currentUrl).href;
      } catch {
        continue;
      }
      const p = safeParseUrl(resolved);
      const hrefPgn = p ? parseInt(p.searchParams.get('_pgn') || '0', 10) : 0;
      const textNum = parseInt(cleanText(link.textContent), 10);
      const pageNum = Number.isFinite(textNum) && textNum > 0 ? textNum : hrefPgn;
      if (pageNum > maxVisiblePage) maxVisiblePage = pageNum;

      if (!nextPageUrl && pageNum === targetPage && normalizePageUrl(resolved) !== normalizePageUrl(currentUrl)) {
        nextPageUrl = resolved;
        nextReason = `Found numbered link for page ${targetPage}`;
      }
    }

    const hasPaginationControls = Boolean(
      navRoot !== doc ||
      numberedLinks.length > 0 ||
      nextCandidates.length > 0
    );

    return {
      currentPageNumber,
      maxVisiblePage,
      hasPaginationControls,
      hasNextPage: Boolean(nextPageUrl),
      nextPageUrl,
      nextReason: nextReason || (nextPageUrl ? 'Found next page' : 'No further pagination links')
    };
  }

  function extractListingPage(doc, url) {
    const health = detectPageHealth(doc, url);
    if (!health.ok) {
      return {
        ok: false,
        blocked: health.blocked,
        error: health.reason,
        store: extractStoreMetadata(doc, url),
        products: [],
        pagination: { hasNextPage: false, nextPageUrl: null, currentPageNumber: 1, hasPaginationControls: false },
        allItemsCheck: { shouldRedirectToAllItems: false, allItemsUrl: null }
      };
    }

    const store = extractStoreMetadata(doc, url);
    const now = new Date().toISOString();
    const cardEls = discoverCardElements(doc);
    const productsById = new Map();

    for (const card of cardEls) {
      // Find item URL and itemId
      const anchors = Array.from(card.querySelectorAll('a[href*="/itm/"], a[href*="iid="]'));
      let itemId = null;
      let rawProductUrl = '';
      let primaryAnchor = null;

      for (const a of anchors) {
        const href = a.getAttribute('href') || a.href || '';
        const id = extractItemId(href);
        if (id) {
          itemId = id;
          rawProductUrl = href.startsWith('http') ? href : new URL(href, url).href;
          primaryAnchor = a;
          break;
        }
      }

      if (!itemId) {
        for (const attr of ['data-item-id', 'data-itemid', 'data-listingid', 'id']) {
          const val = card.getAttribute(attr);
          const match = val && val.match(/(\d{9,15})/);
          if (match) {
            itemId = match[1];
            break;
          }
        }
      }

      if (!itemId) continue;

      const title = extractCardTitle(card, primaryAnchor);
      if (!isValidCardTitle(title)) continue;

      const { priceText, numericPrice, currency } = extractCardPrice(card);

      // Search all candidate img elements inside card or anchor to bypass lazy placeholders
      const candidateImgs = Array.from(
        card.querySelectorAll(
          '.s-item__image-img, .s-card__image, [class*="image"] img, a[href*="/itm/"] img, picture img, img'
        )
      );
      let bestCardImage = '';
      for (const img of candidateImgs) {
        const found = extractBestImageFromImgElement(img);
        if (found) {
          bestCardImage = found;
          break;
        }
      }

      // Check background-image style if no img src resolved
      if (!bestCardImage) {
        const bgEls = card.querySelectorAll('[style*="background-image"], [style*="url("]');
        for (const bgEl of bgEls) {
          const style = bgEl.getAttribute('style') || '';
          const match = style.match(/url\(['"]?(https?:\/\/[^'")]+)['"]?\)/i);
          if (match) {
            const norm = normalizeEbayImageUrl(match[1]);
            if (norm) {
              bestCardImage = norm;
              break;
            }
          }
        }
      }

      // Prefer the highest resolution actually exposed on the card (e.g. from srcset/data-src),
      // and if it's an eBay hash thumbnail under 500px, upgrade it to at least s-l500.
      let mainImageUrl = bestCardImage || '';
      if (mainImageUrl && getEbayImageResolutionScore(mainImageUrl) < 500) {
        mainImageUrl = upgradeEbayImageToMax(mainImageUrl, 500) || mainImageUrl;
      }
      const { condition, availability } = extractCardConditionAndAvailability(card);
      const productUrl = canonicalizeProductUrl(rawProductUrl || `${store.origin || 'https://www.ebay.de'}/itm/${itemId}`, itemId);

      if (!productsById.has(itemId)) {
        productsById.set(itemId, {
          itemId,
          storeId: store.storeId || '',
          storeName: store.storeName || '',
          title,
          price: priceText,
          numericPrice,
          currency,
          productUrl,
          mainImageUrl,
          description: '',
          condition,
          availability,
          listingPageUrl: url,
          discoveredAt: now
        });
      }
    }

    // Strategy C: JSON-LD ItemList enrichment
    const jsonLds = extractJsonLdObjects(doc);
    for (const obj of jsonLds) {
      if (obj['@type'] === 'ItemList' && Array.isArray(obj.itemListElement)) {
        for (const entry of obj.itemListElement) {
          const item = entry.item || entry;
          const itemUrl = item.url || entry.url || '';
          const itemId = extractItemId(itemUrl);
          if (!itemId) continue;
          const title = cleanText(item.name);
          const img = Array.isArray(item.image) ? item.image[0] : item.image;
          const offer = Array.isArray(item.offers) ? item.offers[0] : item.offers;
          const priceVal = offer?.price ? `${offer.price} ${offer.priceCurrency || ''}`.trim() : '';

          if (!productsById.has(itemId) && isValidCardTitle(title)) {
            productsById.set(itemId, {
              itemId,
              storeId: store.storeId || '',
              storeName: store.storeName || '',
              title,
              price: priceVal,
              numericPrice: offer?.price ? parseFloat(offer.price) : null,
              currency: offer?.priceCurrency || '',
              productUrl: canonicalizeProductUrl(itemUrl, itemId),
              mainImageUrl: normalizeEbayImageUrl(img) || '',
              description: '',
              condition: '',
              availability: '',
              listingPageUrl: url,
              discoveredAt: now
            });
          } else if (productsById.has(itemId)) {
            const existing = productsById.get(itemId);
            if (!existing.mainImageUrl && img) existing.mainImageUrl = normalizeEbayImageUrl(img) || '';
            if (!existing.price && priceVal) {
              existing.price = priceVal;
              existing.currency = offer?.priceCurrency || '';
            }
          }
        }
      }
    }

    const products = Array.from(productsById.values());
    const pagination = extractPagination(doc, url);
    const allItemsCheck = findAllItemsUrl(doc, url, products.length, pagination.hasPaginationControls);

    return {
      ok: true,
      blocked: false,
      error: null,
      store,
      products,
      pagination,
      allItemsCheck
    };
  }

  /**
   * Extract full gallery images and enriched details from a /itm/<id> product detail page.
   * Strictly excludes recommendation carousels and unrelated seller items.
   */
  function extractProductDetailPage(doc, url) {
    const health = detectPageHealth(doc, url);
    if (!health.ok) {
      return {
        ok: false,
        blocked: health.blocked,
        error: health.reason,
        itemId: extractItemId(url)
      };
    }

    const itemId = extractItemId(url);
    const titleEl = doc?.querySelector('h1.x-item-title__mainTitle, [data-testid="x-item-title"] h1, h1#itemTitle, main h1, h1');
    let title = cleanText(titleEl?.textContent);
    title = title.replace(/^Details zu\s+/i, '').trim();

    let priceInfo = { priceText: '', numericPrice: null, currency: '' };
    const priceEl = doc?.querySelector('.x-price-primary .ux-textspans, [data-testid="x-price-primary"] .ux-textspans, #prcIsum, #mm-saleDscPrc');
    if (priceEl) {
      priceInfo = parsePriceText(cleanText(priceEl.textContent));
    }

    const condEl = doc?.querySelector('.x-item-condition-text .ux-textspans, [data-testid="x-item-condition"] .ux-textspans, #vi-itm-cond');
    const condition = cleanText(condEl?.textContent);

    const availEl = doc?.querySelector('.d-quantity__availability, [data-testid="x-quantity"] .ux-textspans, #qtySubTxt');
    const availability = cleanText(availEl?.textContent);

    const sellerEl = doc?.querySelector('.x-sellercard-atf__info__about-seller a, .ux-seller-section__item--seller a, .mbg-nw');
    const storeName = cleanText(sellerEl?.textContent);

    // Item specifics & description summary
    const specPairs = [];
    const specRows = Array.from(doc?.querySelectorAll('.ux-layout-section-evo--item-details .ux-labels-values, [data-testid="ux-layout-section-evo"] .ux-labels-values') || []);
    for (const row of specRows.slice(0, 20)) {
      const label = cleanText(row.querySelector('.ux-labels-values__labels')?.textContent);
      const val = cleanText(row.querySelector('.ux-labels-values__values')?.textContent);
      if (label && val) specPairs.push(`${label}: ${val}`);
    }

    let description = specPairs.join(' | ');
    if (!description) {
      const metaDesc = cleanText(doc?.querySelector('meta[name="description"]')?.getAttribute('content'));
      if (metaDesc) description = metaDesc;
    }
    description = description.slice(0, 1500);

    // Collect gallery images strictly from product media containers
    const galleryContainers = Array.from(
      doc?.querySelectorAll([
        '.ux-image-carousel-container',
        '[data-testid="ux-image-carousel"]',
        '.ux-image-filmstrip-carousel',
        '[class*="image-carousel"]',
        '[class*="filmstrip"]',
        '[data-testid*="carousel"]',
        '#PicturePanel',
        '#vi_main_img_fs_slider',
        '.vi-image-gallery',
        '[data-testid="x-photos"]',
        '.x-photos',
        '.x-picture-panel',
        '.d-picture-min-height'
      ].join(',')) || []
    ).filter((el) => !isInsideExcludedContainer(el));

    const imagesByHash = new Map();

    function addGalleryUrl(rawUrl, preferredOrder = null) {
      const norm = normalizeEbayImageUrl(rawUrl);
      if (!norm) return;
      // Ignore tiny UI icons
      if (/\/s-l(16|24|32)\./i.test(norm)) return;

      const hash = extractImageHash(norm);
      const key = hash ? `hash:${hash}` : `url:${norm.split('?')[0]}`;
      const score = getEbayImageResolutionScore(norm);

      const existing = imagesByHash.get(key);
      if (!existing || score > existing.score) {
        imagesByHash.set(key, {
          imageUrl: norm,
          hash,
          score,
          order: existing ? existing.order : (preferredOrder ?? imagesByHash.size)
        });
      }
    }

    let idx = 0;
    for (const container of galleryContainers) {
      const imgs = container.querySelectorAll('img');
      for (const img of imgs) {
        if (isInsideExcludedContainer(img)) continue;
        // Prefer highest-res attribute on the img element
        const best = extractBestImageFromImgElement(img);
        if (best) addGalleryUrl(best, idx++);
        // Also inspect raw src and data-zoom-src individually in case one is higher res
        for (const attr of ['data-zoom-src', 'data-zoom-image', 'data-full-image', 'data-src', 'src']) {
          const val = img.getAttribute(attr);
          if (val) addGalleryUrl(val, idx);
        }
      }
    }

    // Fallback: If no gallery container matched, look at all images in the main product viewport (above descriptions)
    if (imagesByHash.size === 0) {
      const mainSection = doc?.querySelector('#mainContent, main, [role="main"]') || doc?.body;
      if (mainSection) {
        const potentialGalleryImgs = Array.from(mainSection.querySelectorAll('img')).filter((img) => {
          if (isInsideExcludedContainer(img)) return false;
          const src = img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-zoom-src') || '';
          return /i\.ebayimg\.com\/images\/g\//i.test(src);
        });
        for (const img of potentialGalleryImgs.slice(0, 15)) {
          const best = extractBestImageFromImgElement(img);
          if (best) addGalleryUrl(best, idx++);
        }
      }
    }

    // JSON-LD Product image enrichment
    const jsonLds = extractJsonLdObjects(doc);
    for (const obj of jsonLds) {
      if (obj['@type'] === 'Product') {
        if (!title && obj.name) title = cleanText(obj.name);
        const imgs = Array.isArray(obj.image) ? obj.image : (obj.image ? [obj.image] : []);
        for (const imgUrl of imgs) {
          addGalleryUrl(imgUrl, idx++);
        }
        if (!priceInfo.priceText && obj.offers) {
          const offer = Array.isArray(obj.offers) ? obj.offers[0] : obj.offers;
          if (offer?.price) {
            priceInfo = parsePriceText(`${offer.price} ${offer.priceCurrency || ''}`);
          }
        }
      }
    }

    // Inline script gallery resolution upgrade ONLY for hashes already confirmed in the product gallery
    // (or inside explicit maxImageUrl / zoomImgUrl gallery payloads if DOM had at least one image)
    const confirmedHashes = new Set(
      Array.from(imagesByHash.values()).map((x) => x.hash).filter(Boolean)
    );
    if (confirmedHashes.size > 0) {
      const scripts = Array.from(doc?.querySelectorAll('script:not([type="application/ld+json"])') || []);
      for (const s of scripts) {
        const text = s.textContent || '';
        if (!text.includes('i.ebayimg.com/images/g/')) continue;
        const matches = text.match(/https?:\\?\/\\?\/i\.ebayimg\.com\\?\/images\\?\/g\\?\/[^"'\s\\]+\\?\/s-l\d+\.(?:jpg|jpeg|png|webp)/gi) || [];
        for (const rawMatch of matches) {
          const unescaped = rawMatch.replace(/\\\//g, '/');
          const hash = extractImageHash(unescaped);
          if (hash && confirmedHashes.has(hash)) {
            addGalleryUrl(unescaped);
          }
        }
      }
    }

    // If filmstrip only exposed low-res thumbnail URLs (e.g. s-l140) and no s-l1600 was in script,
    // upgrade confirmed gallery hashes to s-l1600? Wait: prompt says:
    // "Prefer the highest-resolution image URL actually exposed by the page."
    // Notice our logic above collects ALL exposed sizes (data-zoom-src, srcset, script maxImageUrl, JSON-LD)
    // and picks the highest resolution URL actually exposed!
    const galleryImages = Array.from(imagesByHash.values())
      .sort((a, b) => a.order - b.order)
      .map((entry, position) => ({
        imageUrl: entry.imageUrl,
        imagePosition: position + 1,
        isPrimary: position === 0
      }));

    return {
      ok: true,
      blocked: false,
      error: null,
      itemId,
      title,
      price: priceInfo.priceText,
      numericPrice: priceInfo.numericPrice,
      currency: priceInfo.currency,
      condition,
      availability,
      description,
      storeName,
      productUrl: canonicalizeProductUrl(url, itemId),
      galleryImages
    };
  }

  root.EbayDomExtractor = {
    detectPageHealth,
    extractStoreMetadata,
    findAllItemsUrl,
    extractListingPage,
    extractProductDetailPage,
    upgradeEbayImageToMax
  };
})(globalThis);
