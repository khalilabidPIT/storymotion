/**
 * Read an HTML presentation StoryMotion did not export, as the audience sees it:
 * the file is opened in headless Chrome / Edge so content its scripts build
 * (framework bundles, decks drawn at runtime) is in the page, then the rendered
 * document is returned. Outside requests are blocked: nothing leaves the machine.
 * Without a browser, or if the page fails to open, the file is used as written.
 */

const { findBrowser } = require("./pptx-export.cjs");

/** Scripts longer than this are libraries or bundles: their output is in the DOM already. */
const MAX_KEPT_SCRIPT = 20000;

async function renderedHtml(html, { timeoutMs = 20000, settleMs = 1500, signal } = {}) {
  const executablePath = findBrowser();
  if (!executablePath) return html;
  const puppeteer = require("puppeteer-core");
  let browser;
  const onAbort = () => browser && browser.close().catch(() => {});
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--hide-scrollbars"] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    await page.setRequestInterception(true);
    page.on("request", (req) => (/^(data|blob|about):/.test(req.url()) ? req.continue() : req.abort()).catch(() => {}));
    await page.setContent(html, { waitUntil: "load", timeout: timeoutMs }).catch(() => {});
    await new Promise((r) => setTimeout(r, settleMs));
    return await page.evaluate((max) => {
      document.querySelectorAll("script").forEach((s) => {
        if ((s.textContent || "").length > max) s.textContent = "/* large script removed: its content is rendered in the page */";
      });
      return "<!doctype html>\n" + document.documentElement.outerHTML;
    }, MAX_KEPT_SCRIPT);
  } catch (_) {
    return html;
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    if (browser) await browser.close().catch(() => {});
  }
}

module.exports = { renderedHtml };
