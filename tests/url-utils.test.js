import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/src/shared/constants.js';
import '../extension/src/shared/url-utils.js';
import '../extension/src/content/extractor.js';

const {
  detectStoreFromUrl,
  extractItemId,
  canonicalizeProductUrl,
  normalizePageUrl,
  extractImageHash,
  pickBestImageFromSrcset,
  sanitizePathSegment,
  parsePriceText
} = globalThis.EbayUrlUtils;

test('detectStoreFromUrl detects generic ebay.de and international store URLs', () => {
  const s1 = detectStoreFromUrl('https://www.ebay.de/str/etvggmbhersatzteilehausgerate');
  assert.equal(s1.isStorePage, true);
  assert.equal(s1.kind, 'str');
  assert.equal(s1.storeId, 'www.ebay.de:etvggmbhersatzteilehausgerate');

  const s2 = detectStoreFromUrl('https://www.ebay.de/str/k11ersatzteilshop?_pgn=2');
  assert.equal(s2.isStorePage, true);
  assert.equal(s2.storeSlug, 'k11ersatzteilshop');

  const s3 = detectStoreFromUrl('https://www.ebay.de/str/ersatzteilwelt24');
  assert.equal(s3.isStorePage, true);
  assert.equal(s3.storeSlug, 'ersatzteilwelt24');

  const s4 = detectStoreFromUrl('https://www.ebay.de/sch/i.html?_ssn=some_seller&_pgn=3');
  assert.equal(s4.isStorePage, true);
  assert.equal(s4.kind, 'sch');
  assert.equal(s4.storeId, 'www.ebay.de:some_seller');

  const nonStore = detectStoreFromUrl('https://www.ebay.de/itm/123456789012');
  assert.equal(nonStore.isStorePage, false);
  assert.equal(nonStore.kind, 'itm');
});

test('extractItemId extracts IDs from all eBay product URL patterns', () => {
  assert.equal(extractItemId('https://www.ebay.de/itm/123456789012'), '123456789012');
  assert.equal(extractItemId('https://www.ebay.de/itm/Bosch-Heizung-Ersatzteil/394812345678?hash=abc&itmmeta=xyz'), '394812345678');
  assert.equal(extractItemId('https://www.ebay.de/p/1234567?iid=285123456789'), '285123456789');
  assert.equal(extractItemId('https://www.ebay.de/itm/invalid'), null);
});

test('canonicalizeProductUrl strips tracking query params', () => {
  assert.equal(
    canonicalizeProductUrl('https://www.ebay.de/itm/Some-Title/394812345678?itmmeta=123&_trksid=abc'),
    'https://www.ebay.de/itm/394812345678'
  );
});

test('normalizePageUrl preserves pagination and store params while stripping tracking', () => {
  const a = normalizePageUrl('https://www.ebay.de/str/k11ersatzteilshop?_pgn=2&_trksid=p4429486&rt=nc');
  const b = normalizePageUrl('https://www.ebay.de/str/k11ersatzteilshop/?_pgn=2&hash=xyz');
  assert.equal(a, b);
  assert.equal(a, 'https://www.ebay.de/str/k11ersatzteilshop?_pgn=2');
});

test('parsePriceText parses German and international prices accurately', () => {
  const de = parsePriceText('1.234,56 €');
  assert.equal(de.currency, 'EUR');
  assert.equal(de.numericPrice, 1234.56);

  const eur = parsePriceText('EUR 19,90');
  assert.equal(eur.currency, 'EUR');
  assert.equal(eur.numericPrice, 19.9);

  const usd = parsePriceText('$49.95');
  assert.equal(usd.currency, 'USD');
  assert.equal(usd.numericPrice, 49.95);
});

test('image URL utilities extract hashes, pick largest srcset, and sanitize folder names', () => {
  assert.equal(
    extractImageHash('https://i.ebayimg.com/images/g/abc123XYZ/s-l500.jpg'),
    'abc123XYZ'
  );
  assert.equal(
    pickBestImageFromSrcset('https://i.ebayimg.com/images/g/a/s-l300.jpg 300w, https://i.ebayimg.com/images/g/a/s-l1600.jpg 1600w'),
    'https://i.ebayimg.com/images/g/a/s-l1600.jpg'
  );
  assert.equal(sanitizePathSegment('ETV GmbH / Hausgeräte?'), 'ETV-GmbH-Hausgerate');
});
