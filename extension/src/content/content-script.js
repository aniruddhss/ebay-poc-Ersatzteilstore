(function initContentScript() {
  if (globalThis.__ebayStoreScraperContentInitialized) return;
  globalThis.__ebayStoreScraperContentInitialized = true;

  const { MSG } = globalThis.EbayScraperConstants;
  const {
    extractStoreMetadata,
    extractListingPage,
    extractProductDetailPage
  } = globalThis.EbayDomExtractor;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Gently scroll down and back to top so lazy-loaded cards and images hydrate in the rendered DOM.
   */
  async function settleLazyDom({ maxScrollSteps = 8, stepDelayMs = 180 } = {}) {
    try {
      const docEl = document.documentElement || document.body;
      const scrollHeight = docEl ? docEl.scrollHeight : 0;
      const viewport = window.innerHeight || 800;

      if (scrollHeight > viewport) {
        const steps = Math.min(maxScrollSteps, Math.ceil(scrollHeight / Math.max(viewport, 500)));
        for (let i = 1; i <= steps; i += 1) {
          const y = Math.min(scrollHeight, Math.round((scrollHeight * i) / steps));
          window.scrollTo({ top: y, behavior: 'instant' });
          await sleep(stepDelayMs);
        }
        await sleep(250);
        window.scrollTo({ top: 0, behavior: 'instant' });
        await sleep(220);
      } else {
        await sleep(200);
      }
    } catch {
      await sleep(200);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === MSG.PING) {
      sendResponse({ ok: true, url: window.location.href, readyState: document.readyState });
      return false;
    }

    if (message.type === MSG.INSPECT_STORE_CONTEXT) {
      try {
        const store = extractStoreMetadata(document, window.location.href);
        sendResponse({ ok: true, store, url: window.location.href });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
      return false;
    }

    if (message.type === MSG.EXTRACT_LISTING_PAGE) {
      let responded = false;
      const safeSend = (payload) => {
        if (responded) return;
        responded = true;
        try {
          sendResponse(payload);
        } catch {
          // Channel already closed by caller
        }
      };

      // Hard timeout safety: if lazy scrolling or parsing takes > 12s, return immediately
      const timer = setTimeout(() => {
        try {
          const result = extractListingPage(document, window.location.href);
          safeSend(result);
        } catch (err) {
          safeSend({ ok: false, blocked: false, error: err?.message || 'Extraction timed out' });
        }
      }, 12000);

      (async () => {
        try {
          if (!message.skipScroll) {
            await settleLazyDom({ maxScrollSteps: 4, stepDelayMs: 120 });
          }
          clearTimeout(timer);
          const result = extractListingPage(document, window.location.href);
          safeSend(result);
        } catch (err) {
          clearTimeout(timer);
          safeSend({
            ok: false,
            blocked: false,
            error: err?.message || String(err)
          });
        }
      })();
      return true;
    }

    if (message.type === MSG.EXTRACT_PRODUCT_DETAIL) {
      let responded = false;
      const safeSend = (payload) => {
        if (responded) return;
        responded = true;
        try {
          sendResponse(payload);
        } catch {}
      };

      const timer = setTimeout(() => {
        try {
          const result = extractProductDetailPage(document, window.location.href);
          safeSend(result);
        } catch (err) {
          safeSend({ ok: false, blocked: false, error: err?.message || 'Detail extraction timed out' });
        }
      }, 10000);

      (async () => {
        try {
          await settleLazyDom({ maxScrollSteps: 2, stepDelayMs: 100 });
          clearTimeout(timer);
          const result = extractProductDetailPage(document, window.location.href);
          safeSend(result);
        } catch (err) {
          clearTimeout(timer);
          safeSend({
            ok: false,
            blocked: false,
            error: err?.message || String(err)
          });
        }
      })();
      return true;
    }

    return false;
  });
})();
