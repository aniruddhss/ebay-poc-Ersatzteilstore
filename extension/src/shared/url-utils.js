(function initUrlUtils(root) {
  const TRACKING_QUERY_PARAMS = new Set([
    '_trksid',
    '_trkparms',
    'itmmeta',
    'epid',
    'hash',
    'amdata',
    'mkcid',
    'mkevt',
    'mkrid',
    'campid',
    'toolid',
    'customid',
    'var',
    'ul_noapp',
    'rt',
    'fbclid',
    'gclid',
    '_from',
    'LH_PrefLoc'
  ]);

  const EBAY_HOST_RE = /(?:^|\.)ebay\.(?:de|com|co\.uk|fr|it|es|at|ch|nl|pl|be|ca|com\.au)$/i;

  function isEbayHost(hostname) {
    return typeof hostname === 'string' && EBAY_HOST_RE.test(hostname.toLowerCase());
  }

  function safeParseUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return null;
    try {
      return new URL(rawUrl);
    } catch {
      return null;
    }
  }

  /**
   * Detect whether a URL points to an eBay store or store listing view.
   * Supports generic /str/<slug>, /sch/<seller>/m.html, /sch/i.html?_ssn=<seller>, and /usr/<seller>.
   */
  function detectStoreFromUrl(rawUrl) {
    const parsed = safeParseUrl(rawUrl);
    if (!parsed || !isEbayHost(parsed.hostname)) {
      return {
        isEbay: false,
        isStorePage: false,
        isStoreListingContext: false,
        kind: 'non_ebay',
        storeId: null,
        storeSlug: null,
        storeNameGuess: null,
        domain: parsed ? parsed.hostname.toLowerCase() : null,
        origin: parsed ? parsed.origin : null,
        canonicalStoreUrl: null
      };
    }

    const domain = parsed.hostname.toLowerCase();
    const path = parsed.pathname;

    // 1. /str/<store-slug>(/...)?
    const strMatch = path.match(/^\/str\/([^/?#]+)/i);
    if (strMatch) {
      const slug = decodeURIComponent(strMatch[1]).trim();
      const storeId = `${domain}:${slug.toLowerCase()}`;
      return {
        isEbay: true,
        isStorePage: true,
        isStoreListingContext: true,
        kind: 'str',
        storeId,
        storeSlug: slug,
        storeNameGuess: slug,
        domain,
        origin: parsed.origin,
        canonicalStoreUrl: `${parsed.origin}/str/${encodeURIComponent(slug)}`
      };
    }

    // 2. /sch/i.html?...&_ssn=<seller> or /sch/<seller>/m.html
    const ssn = parsed.searchParams.get('_ssn');
    const schSellerMatch = path.match(/^\/sch\/([^/?#]+)\/m\.html/i);
    const sellerSlug = (ssn || (schSellerMatch ? decodeURIComponent(schSellerMatch[1]) : '')).trim();
    if (sellerSlug && sellerSlug.toLowerCase() !== 'i.html') {
      const storeId = `${domain}:${sellerSlug.toLowerCase()}`;
      return {
        isEbay: true,
        isStorePage: true,
        isStoreListingContext: true,
        kind: 'sch',
        storeId,
        storeSlug: sellerSlug,
        storeNameGuess: sellerSlug,
        domain,
        origin: parsed.origin,
        canonicalStoreUrl: parsed.href
      };
    }

    // 3. /usr/<seller>
    const usrMatch = path.match(/^\/usr\/([^/?#]+)/i);
    if (usrMatch) {
      const seller = decodeURIComponent(usrMatch[1]).trim();
      const storeId = `${domain}:${seller.toLowerCase()}`;
      return {
        isEbay: true,
        isStorePage: true,
        isStoreListingContext: false,
        kind: 'usr',
        storeId,
        storeSlug: seller,
        storeNameGuess: seller,
        domain,
        origin: parsed.origin,
        canonicalStoreUrl: `${parsed.origin}/usr/${encodeURIComponent(seller)}`
      };
    }

    // 4. /itm/<id>
    if (/^\/itm\//i.test(path)) {
      return {
        isEbay: true,
        isStorePage: false,
        isStoreListingContext: false,
        kind: 'itm',
        storeId: null,
        storeSlug: null,
        storeNameGuess: null,
        domain,
        origin: parsed.origin,
        canonicalStoreUrl: null
      };
    }

    return {
      isEbay: true,
      isStorePage: false,
      isStoreListingContext: false,
      kind: 'other',
      storeId: null,
      storeSlug: null,
      storeNameGuess: null,
      domain,
      origin: parsed.origin,
      canonicalStoreUrl: null
    };
  }

  /**
   * Robustly extract the numeric eBay item ID from a product URL or identifier string.
   */
  function extractItemId(input) {
    if (!input || typeof input !== 'string') return null;

    // Decode percent-encoded parts once if present
    let decoded = input;
    try {
      decoded = decodeURIComponent(input);
    } catch {
      decoded = input;
    }

    // 1. Standard /itm/<title>/<id> or /itm/<id>
    const itmMatch = decoded.match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?:[/?#]|$)/i);
    if (itmMatch) return itmMatch[1];

    // 2. Query parameter (?iid=, ?item=, ?itemId=, ?itm=)
    const parsed = safeParseUrl(input);
    if (parsed) {
      for (const param of ['iid', 'item', 'itemId', 'itm']) {
        const val = parsed.searchParams.get(param);
        if (val && /^\d{9,15}$/.test(val.trim())) {
          return val.trim();
        }
      }
      // Fallback: numeric segment at end of path
      const pathTailMatch = parsed.pathname.match(/\/(\d{10,14})\/?$/);
      if (pathTailMatch) return pathTailMatch[1];
    }

    // 3. Encoded /itm/ inside redirect URLs
    const embeddedMatch = decoded.match(/(?:itm\/|item=|iid=)(\d{9,15})(?:\D|$)/i);
    if (embeddedMatch) return embeddedMatch[1];

    return null;
  }

  /**
   * Produce a clean canonical product URL without volatile tracking parameters.
   */
  function canonicalizeProductUrl(rawUrl, itemId) {
    const parsed = safeParseUrl(rawUrl);
    const id = itemId || extractItemId(rawUrl);
    if (parsed && id) {
      return `${parsed.origin}/itm/${id}`;
    }
    if (parsed) {
      return `${parsed.origin}${parsed.pathname}`;
    }
    return rawUrl || '';
  }

  /**
   * Normalize a listing/pagination URL for visited-URL tracking and loop prevention.
   * Preserves meaningful query parameters (_pgn, _ssn, _storecat, _sop, _ipg, _nkw)
   * while stripping volatile tracking/analytics params.
   */
  function normalizePageUrl(rawUrl) {
    const parsed = safeParseUrl(rawUrl);
    if (!parsed) return String(rawUrl || '').trim();

    const cleanParams = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (TRACKING_QUERY_PARAMS.has(k)) continue;
      if (!v && k !== '_nkw') continue;
      cleanParams.push([k, v]);
    }

    // Default _pgn=1 is equivalent to omitting _pgn on initial store URL if same path
    cleanParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    const qs = cleanParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
    return `${parsed.origin.toLowerCase()}${normalizedPath}${qs ? `?${qs}` : ''}`;
  }

  /**
   * Extract the eBay image hash from i.ebayimg.com/images/g/<HASH>/s-l<SIZE>.ext
   * or i.ebayimg.com/thumbs/images/g/<HASH>/s-l<SIZE>.ext
   */
  function extractImageHash(imageUrl) {
    if (!imageUrl || typeof imageUrl !== 'string') return null;
    const m = imageUrl.match(/\/images\/g\/([^/?#]+)\//i);
    return m ? m[1] : null;
  }

  /**
   * Parse an img srcset attribute and return the URL with the largest width/density descriptor.
   */
  function pickBestImageFromSrcset(srcset) {
    if (!srcset || typeof srcset !== 'string') return null;
    const candidates = srcset
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const pieces = part.split(/\s+/);
        let url = pieces[0] || '';
        if (url.startsWith('//')) url = `https:${url}`;
        const descriptor = pieces[1] || '';
        let score = 1;
        if (descriptor.endsWith('w')) {
          score = parseInt(descriptor, 10) || 1;
        } else if (descriptor.endsWith('x')) {
          score = Math.round((parseFloat(descriptor) || 1) * 1000);
        }
        return { url, score };
      })
      .filter((c) => c.url && /^https?:\/\//i.test(c.url));

    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].url;
  }

  /**
   * Extract resolution size number from an eBay image URL (e.g. s-l1600 -> 1600).
   */
  function getEbayImageResolutionScore(url) {
    if (!url || typeof url !== 'string') return 0;
    const m = url.match(/\/s-l(\d+)(?:\.[a-z0-9]+)?(?:[?#]|$)/i);
    if (m) return parseInt(m[1], 10) || 0;
    return 500;
  }

  /**
   * Normalize an eBay image URL. Filters out placeholders, 1x1 tracking GIFs, spacer GIFs,
   * data URIs, and SVG icons. Replaces /thumbs/ with standard high-res path when applicable.
   */
  function normalizeEbayImageUrl(url) {
    if (!url || typeof url !== 'string') return null;
    let clean = url.trim();
    if (clean.startsWith('//')) clean = `https:${clean}`;
    if (!/^https?:\/\//i.test(clean)) return null;

    // Reject tracking pixels, static spacer icons, or data URIs
    if (/ir\.ebaystatic\.com|1x1\.gif|spacer\.gif|s_1x2\.gif|placeholder|ebaystatic\.com\/cr\/v\//i.test(clean)) {
      return null;
    }
    if (/\.svg(?:[?#]|$)/i.test(clean)) {
      return null;
    }

    // Convert thumbs variant to full image path if matching eBay image hash structure
    if (clean.includes('/thumbs/images/g/')) {
      clean = clean.replace('/thumbs/images/g/', '/images/g/');
    }

    return clean;
  }

  /**
   * Upgrade an eBay image URL to high resolution (s-l1600 or s-l1200) if it matches standard eBay hash structure.
   */
  function upgradeEbayImageToMax(url, targetRes = 1600) {
    const clean = normalizeEbayImageUrl(url);
    if (!clean) return null;
    if (/i\.ebayimg\.com\/images\/g\/[^/]+\/s-l\d+\.(jpg|jpeg|png|webp)/i.test(clean)) {
      return clean.replace(/\/s-l\d+\.(jpg|jpeg|png|webp)/i, `/s-l${targetRes}.$1`);
    }
    return clean;
  }

  function guessExtensionFromUrl(url) {
    if (!url || typeof url !== 'string') return 'jpg';
    const match = url.match(/\.([a-z0-9]{3,4})(?:[?#]|$)/i);
    if (match) {
      const ext = match[1].toLowerCase();
      if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
        return ext === 'jpeg' ? 'jpg' : ext;
      }
    }
    return 'jpg';
  }

  function sanitizePathSegment(value, fallback = 'unknown') {
    if (!value || typeof value !== 'string') return fallback;
    const cleaned = value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 80);
    return cleaned || fallback;
  }

  /**
   * Parse price strings across German/EU ("1.234,56 €", "EUR 19,90") and US/UK ("$19.99", "£15.00") formats.
   */
  function parsePriceText(rawText) {
    if (!rawText || typeof rawText !== 'string') {
      return { priceText: '', numericPrice: null, currency: '' };
    }
    const text = rawText.replace(/\s+/g, ' ').trim();

    let currency = '';
    if (/EUR|€/i.test(text)) currency = 'EUR';
    else if (/CHF/i.test(text)) currency = 'CHF';
    else if (/GBP|£/i.test(text)) currency = 'GBP';
    else if (/USD|\$/i.test(text)) currency = 'USD';

    // Extract first numeric price token (e.g., 1.234,56 or 19,99 or 19.99)
    const numMatch = text.match(/(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{1,2})?)/);
    let numericPrice = null;
    if (numMatch) {
      let token = numMatch[1];
      if (/,\d{2}$/.test(token)) {
        // European format: 1.234,56 -> 1234.56
        token = token.replace(/\./g, '').replace(',', '.');
      } else if (/\.\d{2}$/.test(token)) {
        // US format: 1,234.56 -> 1234.56
        token = token.replace(/,/g, '');
      } else {
        token = token.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.');
      }
      const parsed = Number.parseFloat(token);
      if (Number.isFinite(parsed)) numericPrice = parsed;
    }

    return {
      priceText: text,
      numericPrice,
      currency
    };
  }

  root.EbayUrlUtils = {
    isEbayHost,
    safeParseUrl,
    detectStoreFromUrl,
    extractItemId,
    canonicalizeProductUrl,
    normalizePageUrl,
    extractImageHash,
    pickBestImageFromSrcset,
    getEbayImageResolutionScore,
    normalizeEbayImageUrl,
    upgradeEbayImageToMax,
    guessExtensionFromUrl,
    sanitizePathSegment,
    parsePriceText
  };
})(globalThis);
