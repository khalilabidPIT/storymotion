/**
 * Deck thumbnails (002-workspace, research R11): the first slide rendered to a 480×270 PNG
 * in the background with the browser already used for PowerPoint export (no new dependency).
 *
 * The page comes from the person's own deck, but it is still isolated: a fresh page per
 * render, every request blocked except data: URLs (no fonts, trackers or intranet calls),
 * no cookies, 5 s budget. JavaScript stays on because the deck shell draws slides with it.
 * Without a browser, or when rendering fails, the list simply shows a placeholder.
 */
const log = require("../log.cjs");
const { sha256Hex } = require("../store/blobs.cjs");

const VIEWPORT = { width: 1280, height: 720, deviceScaleFactor: 0.375 }; // → 480×270
const HIDE_CHROME = ".ipx-rail,.ipx-dots,.ipx-progress,.ipx-nav{display:none!important}";
const TIMEOUT_MS = 5000;
const SETTLE_MS = 1200;
const IDLE_CLOSE_MS = 60000;

let browserPromise = null;
let idleTimer = null;

async function getBrowser() {
  if (!browserPromise) {
    const puppeteer = require("puppeteer-core");
    const { findBrowser } = require("../pptx-export.cjs");
    browserPromise = puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--hide-scrollbars", "--disable-extensions"] }).catch((e) => {
      browserPromise = null;
      throw e;
    });
  }
  return browserPromise;
}

function scheduleClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const p = browserPromise;
    browserPromise = null;
    if (p) (await p.catch(() => null))?.close().catch(() => {});
  }, IDLE_CLOSE_MS);
  idleTimer.unref?.();
}

/** Render `html` to a PNG. `onBlocked(url)` is told about every refused request (tests). */
async function renderThumbnail(html, { onBlocked } = {}) {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport(VIEWPORT);
    await page.setJavaScriptEnabled(true);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith("data:") || url === "about:blank") return req.continue();
      onBlocked?.(url);
      req.abort("blockedbyclient").catch(() => {});
    });
    await page.setContent(html, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
    await page.addStyleTag({ content: HIDE_CHROME }).catch(() => {});
    await new Promise((r) => setTimeout(r, SETTLE_MS)); // entrance animations
    return Buffer.from(await page.screenshot({ type: "png" }));
  } finally {
    await page.close().catch(() => {});
    scheduleClose();
  }
}

/**
 * One render at a time; a newer request for the same deck replaces a waiting one.
 * `render` is injectable (tests use a fake).
 */
function createThumbnailer({ store, render = renderThumbnail }) {
  const waiting = new Map(); // `${ownerId}/${deckId}` → job
  let running = null;
  let idleWaiters = [];

  async function pump() {
    if (running) return;
    const next = waiting.entries().next();
    if (next.done) {
      idleWaiters.forEach((r) => r());
      idleWaiters = [];
      return;
    }
    const [key, job] = next.value;
    waiting.delete(key);
    running = (async () => {
      try {
        const png = await render(job.html);
        const sha = sha256Hex(png);
        store.blobs.put(sha, png);
        store.decks.setThumbnail(job.ownerId, job.deckId, { sha256: sha, sourceSha: job.sourceSha });
      } catch (e) {
        log.warn("thumbnail_failed", { deckId: job.deckId, error: e });
      }
    })();
    await running;
    running = null;
    void pump();
  }

  return {
    request({ ownerId, deckId, html, sourceSha }) {
      waiting.set(`${ownerId}/${deckId}`, { ownerId, deckId, html, sourceSha });
      void pump();
    },
    /** Resolves when nothing is queued or rendering (tests). */
    idle() {
      if (!running && waiting.size === 0) return Promise.resolve();
      return new Promise((r) => idleWaiters.push(r));
    },
  };
}

module.exports = { createThumbnailer, renderThumbnail };
