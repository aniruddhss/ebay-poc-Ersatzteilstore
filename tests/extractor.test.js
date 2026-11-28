import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import '../extension/src/shared/constants.js';
import '../extension/src/shared/url-utils.js';
import '../extension/src/content/extractor.js';

const {
  detectPageHealth,
  extractStoreMetadata,
  extractListingPage,
  extractProductDetailPage
} = globalThis.EbayDomExtractor;

function makeDoc(html, url) {
  const dom = new JSDOM(html, { url });
  return dom.window.document;
}

test('extractListingPage handles standard s-item / s-card grids, excludes recommendations, and finds page 2', () => {
  const url = 'https://www.ebay.de/str/etvggmbhersatzteilehausgerate';
  const html = `
    <html>
      <head><title>ETV GmbH Ersatzteile Hausgeräte | eBay Shops</title></head>
      <body>
        <header><a href="https://www.ebay.de/itm/999999999999">Header Ad</a></header>
        <main id="mainContent">
          <h1 class="str-header__title">ETV GmbH Ersatzteile Hausgeräte</h1>
          <ul class="srp-results">
            <li class="s-item">
              <div class="s-item__title">Shop on eBay</div>
            </li>
            <li class="s-card">
              <a href="https://www.ebay.de/itm/Bosch-Heizung/394812345678?itmmeta=abc">
                <img class="s-card__image" srcset="https://i.ebayimg.com/images/g/HASH1/s-l300.jpg 300w, https://i.ebayimg.com/images/g/HASH1/s-l1200.jpg 1200w" src="https://i.ebayimg.com/images/g/HASH1/s-l225.jpg" alt="Bosch Heizung" />
                <span class="s-card__title"><span class="LIGHT_HIGHLIGHT">Neues Angebot</span>Bosch Heizung 2000W Waschmaschine</span>
              </a>
              <span class="s-card__price">24,90 €</span>
              <span class="s-card__subtitle">Brandneu</span>
              <span>Nur noch 3 verfügbar</span>
            </li>
            <li class="s-item">
              <a class="s-item__link" href="https://www.ebay.de/itm/285123456789">
                <h3 class="s-item__title">Miele Ablaufpumpe 45W</h3>
              </a>
              <img class="s-item__image-img" data-src="https://i.ebayimg.com/images/g/HASH2/s-l500.jpg" src="https://ir.ebaystatic.com/rs/v/placeholder.gif" />
              <span class="s-item__price">EUR 39,50</span>
              <span class="SECONDARY_INFO">Gebraucht</span>
            </li>
          </ul>
          <section class="merch-module" aria-label="Ähnliche Artikel">
            <div class="s-card">
              <a href="https://www.ebay.de/itm/111222333444"><h3>Other Seller Recommendation</h3></a>
              <span class="s-card__price">99,00 €</span>
            </div>
          </section>
          <nav class="pagination">
            <ol class="pagination__items">
              <li><a aria-current="page" href="https://www.ebay.de/str/etvggmbhersatzteilehausgerate?_pgn=1">1</a></li>
              <li><a href="https://www.ebay.de/str/etvggmbhersatzteilehausgerate?_pgn=2">2</a></li>
            </ol>
            <a class="pagination__next" href="https://www.ebay.de/str/etvggmbhersatzteilehausgerate?_pgn=2">Weiter</a>
          </nav>
        </main>
      </body>
    </html>
  `;

  const doc = makeDoc(html, url);
  const res = extractListingPage(doc, url);
  assert.equal(res.ok, true);
  assert.equal(res.store.storeName, 'ETV GmbH Ersatzteile Hausgeräte');
  assert.equal(res.products.length, 2);

  const p1 = res.products[0];
  assert.equal(p1.itemId, '394812345678');
  assert.equal(p1.title, 'Bosch Heizung 2000W Waschmaschine');
  assert.equal(p1.numericPrice, 24.9);
  assert.equal(p1.currency, 'EUR');
  assert.equal(p1.mainImageUrl, 'https://i.ebayimg.com/images/g/HASH1/s-l1200.jpg');
  assert.equal(p1.condition, 'Brandneu');
  assert.equal(p1.availability, 'Nur noch 3 verfügbar');

  const p2 = res.products[1];
  assert.equal(p2.itemId, '285123456789');
  assert.equal(p2.mainImageUrl, 'https://i.ebayimg.com/images/g/HASH2/s-l500.jpg');
  assert.equal(p2.numericPrice, 39.5);

  assert.equal(res.pagination.hasNextPage, true);
  assert.equal(res.pagination.nextPageUrl, 'https://www.ebay.de/str/etvggmbhersatzteilehausgerate?_pgn=2');
});

test('extractListingPage discovers layout-agnostic repeating containers when eBay omits known classes', () => {
  const url = 'https://www.ebay.de/str/k11ersatzteilshop';
  const html = `
    <html>
      <body>
        <main>
          <div class="custom-grid-wrapper">
            <article class="xyz-tile">
              <a href="/itm/334455667788">
                <img src="https://i.ebayimg.com/images/g/AAA/s-l500.jpg" alt="Siemens Türdichtung" />
                <span>Siemens Türdichtung Backofen</span>
              </a>
              <div>18,95 €</div>
            </article>
            <article class="xyz-tile">
              <a href="/itm/445566778899">
                <img src="https://i.ebayimg.com/images/g/BBB/s-l500.jpg" alt="AEG Thermostat" />
                <span>AEG Thermostat Kühlschrank</span>
              </a>
              <div>29,00 €</div>
            </article>
          </div>
          <a href="https://www.ebay.de/sch/i.html?_ssn=k11_seller">Alle Artikel</a>
        </main>
      </body>
    </html>
  `;

  const doc = makeDoc(html, url);
  const res = extractListingPage(doc, url);
  assert.equal(res.ok, true);
  assert.equal(res.products.length, 2);
  assert.equal(res.products[0].itemId, '334455667788');
  assert.equal(res.products[1].itemId, '445566778899');
  assert.equal(res.allItemsCheck.shouldRedirectToAllItems, true);
  assert.equal(res.allItemsCheck.allItemsUrl, 'https://www.ebay.de/sch/i.html?_ssn=k11_seller');
});

test('extractProductDetailPage extracts full gallery images without recommendation pollution', () => {
  const url = 'https://www.ebay.de/itm/394812345678';
  const html = `
    <html>
      <body>
        <main>
          <h1 class="x-item-title__mainTitle">Bosch Heizung 2000W Original</h1>
          <div class="x-price-primary"><span class="ux-textspans">EUR 24,90</span></div>
          <div class="x-item-condition-text"><span class="ux-textspans">Neu</span></div>
          <div class="d-quantity__availability">Mehr als 10 verfügbar</div>
          <div class="ux-image-carousel-container">
            <div class="ux-image-carousel-item"><img data-zoom-src="https://i.ebayimg.com/images/g/G1/s-l1600.jpg" src="https://i.ebayimg.com/images/g/G1/s-l500.jpg" /></div>
            <div class="ux-image-carousel-item"><img data-src="https://i.ebayimg.com/images/g/G2/s-l1600.jpg" src="https://i.ebayimg.com/images/g/G2/s-l140.jpg" /></div>
          </div>
          <div class="ux-image-filmstrip-carousel">
            <img src="https://i.ebayimg.com/images/g/G1/s-l140.jpg" />
            <img src="https://i.ebayimg.com/images/g/G2/s-l140.jpg" />
            <img src="https://i.ebayimg.com/images/g/G3/s-l500.jpg" />
          </div>
          <div class="ux-layout-section-evo--item-details">
            <div class="ux-labels-values">
              <div class="ux-labels-values__labels">Marke</div>
              <div class="ux-labels-values__values">Bosch</div>
            </div>
          </div>
          <div class="vi-evo-row" aria-label="Ähnliche Artikel">
            <img src="https://i.ebayimg.com/images/g/OTHER_SELLER/s-l1600.jpg" />
          </div>
        </main>
        <script>
          window.__media = {
            "maxImageUrl": "https://i.ebayimg.com/images/g/G3/s-l1600.jpg",
            "other": "https://i.ebayimg.com/images/g/UNRELATED/s-l1600.jpg"
          };
        </script>
      </body>
    </html>
  `;

  const doc = makeDoc(html, url);
  const res = extractProductDetailPage(doc, url);
  assert.equal(res.ok, true);
  assert.equal(res.itemId, '394812345678');
  assert.equal(res.title, 'Bosch Heizung 2000W Original');
  assert.equal(res.condition, 'Neu');
  assert.match(res.description, /Marke: Bosch/);
  assert.equal(res.galleryImages.length, 3);
  assert.deepEqual(
    res.galleryImages.map((g) => g.imageUrl),
    [
      'https://i.ebayimg.com/images/g/G1/s-l1600.jpg',
      'https://i.ebayimg.com/images/g/G2/s-l1600.jpg',
      'https://i.ebayimg.com/images/g/G3/s-l1600.jpg'
    ]
  );
});

test('detectPageHealth flags CAPTCHA/anti-bot challenges cleanly without bypassing', () => {
  const url = 'https://www.ebay.de/str/ersatzteilwelt24';
  const doc = makeDoc('<html><head><title>Pardon Our Interruption</title></head><body>Please verify yourself</body></html>', url);
  const health = detectPageHealth(doc, url);
  assert.equal(health.ok, false);
  assert.equal(health.blocked, true);
});
