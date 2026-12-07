/**
 * Locked-down headless pages for templates (005-admin-templates, research R5, analysis C1).
 *
 * Anything a template page loads is untrusted, even when an admin sent it: an uploaded HTML
 * deck, or the sample deck HTML the admin's browser posts for preview pictures. Every page
 * opens in a fresh incognito context (no cookies), and every request is aborted except
 * data: / blob: URLs and the `allowHosts` prefixes (Google Fonts for StoryMotion decks).
 * JavaScript stays on: slide runtimes draw with it.
 *
 *   const pool = createBrowserPool();               // the headless Chrome / Edge, launched on first use
 *   await openIsolated(browser, html, { allowHosts, onBlocked, timeoutMs, viewport })
 *   await captureDeck(html, { browser, allowHosts, max, signal })  → Buffer[] (PNG per slide)
 */

const GOOGLE_FONTS = ["https://fonts.googleapis.com/", "https://fonts.gstatic.com/"];
const STAGE = { width: 1600, height: 900, deviceScaleFactor: 1 };
const HIDE_CHROME = ".ipx-rail,.ipx-dots,.ipx-progress,.ipx-nav{display:none!important}";
const IDLE_CLOSE_MS = 60000;

/** Whether a page may load `url`. */
function isAllowed(url, allowHosts = []) {
  if (url === "about:blank" || /^(data|blob):/i.test(url)) return true;
  return allowHosts.some((prefix) => url.startsWith(prefix));
}

/** The shared headless browser: launched on first use, closed after a minute idle. */
function createBrowserPool() {
  let promise = null;
  let timer = null;
  return {
    async get() {
      clearTimeout(timer);
      if (!promise) {
        const puppeteer = require("puppeteer-core");
        const { findBrowser } = require("../pptx-export.cjs");
        promise = puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--hide-scrollbars", "--disable-extensions"] }).catch((e) => {
          promise = null;
          throw e;
        });
      }
      return promise;
    },
    release() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const p = promise;
        promise = null;
        if (p) (await p.catch(() => null))?.close().catch(() => {});
      }, IDLE_CLOSE_MS);
      timer.unref?.();
    },
    async close() {
      clearTimeout(timer);
      const p = promise;
      promise = null;
      if (p) await (await p.catch(() => null))?.close().catch(() => {});
    },
  };
}

/** Open `html` in a fresh incognito page with every request blocked except the allowed ones. */
async function openIsolated(browser, html, { allowHosts = [], onBlocked, timeoutMs = 15000, viewport = STAGE } = {}) {
  const context = typeof browser.createBrowserContext === "function" ? await browser.createBrowserContext() : null;
  const page = await (context || browser).newPage();
  const close = async () => {
    await page.close().catch(() => {});
    if (context) await context.close().catch(() => {});
  };
  try {
    await page.setViewport(viewport);
    await page.setJavaScriptEnabled(true);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (isAllowed(url, allowHosts)) return Promise.resolve(req.continue()).catch(() => {});
      onBlocked?.(url);
      return Promise.resolve(req.abort("blockedbyclient")).catch(() => {});
    });
    await page.setContent(html, { waitUntil: "load", timeout: timeoutMs }).catch(() => {});
    return { page, close };
  } catch (e) {
    await close();
    throw e;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Pictures of a StoryMotion deck's slides (up to `max`), 1600×900 PNG, chrome hidden.
 * Throws "not_a_deck" when the slide runtime did not start.
 */
async function captureDeck(html, { browser, allowHosts = GOOGLE_FONTS, max = 6, settleMs = 1400, signal, onBlocked, timeoutMs = 30000 } = {}) {
  const { page, close } = await openIsolated(browser, html, { allowHosts, onBlocked, timeoutMs });
  const started = Date.now();
  try {
    await page.addStyleTag({ content: HIDE_CHROME }).catch(() => {});
    const count = await page.evaluate(() => ((window).ipx ? document.querySelectorAll("#ipx-slides > section").length : -1));
    if (count < 0) {
      const e = new Error("not_a_deck");
      e.code = "not_a_deck";
      throw e;
    }
    const shots = [];
    for (let i = 0; i < Math.min(count, max); i++) {
      if (signal?.aborted) throw new Error("cancelled");
      if (Date.now() - started > timeoutMs) break;
      await page.evaluate((n) => (window).ipx.go(n), i);
      await wait(settleMs);
      shots.push(Buffer.from(await page.screenshot({ type: "png" })));
    }
    return shots;
  } finally {
    await close();
  }
}

module.exports = { createBrowserPool, openIsolated, captureDeck, isAllowed, GOOGLE_FONTS, STAGE };
