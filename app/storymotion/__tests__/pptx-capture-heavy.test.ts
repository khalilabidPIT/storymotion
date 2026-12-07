import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createRequire } from "node:module";

// Slides that broke the Editable export of a real deck ("The PLM Global Practice at a glance"):
// a dot map of ~1,800 animated circles, and a headline split into word spans under a
// gradient painted by their parent. Run in a real browser.
const require = createRequire(import.meta.url);
const { findBrowser } = require("../../../server/pptx-export.cjs");
const { recordTimeline } = require("../../../server/pptx-timeline.cjs");
const { collectText, zGuard, hideSweeps } = require("../../../server/pptx/capture.cjs");

let browserPath: string | null = null;
try {
  browserPath = findBrowser();
} catch {
  browserPath = null;
}
const skip = browserPath ? false : "no Chromium-based browser installed";

let browser: any = null;
before(async () => {
  if (!browserPath) return;
  const puppeteer = require("puppeteer-core");
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, protocolTimeout: 60000 });
});
after(async () => {
  if (browser) await browser.close();
});

async function slidePage(body: string, css: string) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900 });
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><section class="ipx-slide is-active" style="position:relative;width:1600px;height:900px">${body}</section></body></html>`);
  return page;
}

test("recordTimeline: a slide with 1,800 forever-animated dots is recorded in seconds, not minutes", { skip }, async () => {
  const dots = Array.from({ length: 1800 }, (_, i) => `<circle cx="${(i % 60) * 10 + 5}" cy="${Math.floor(i / 60) * 10 + 5}" r="2.6" style="--d:${(i % 50) / 25}s"/>`).join("");
  const page = await slidePage(
    `<svg viewBox="0 0 600 300" width="1200" height="600"><g class="dd">${dots}</g></svg>`,
    ".dd circle{fill:#3fc0ff;animation:pulse 2.4s ease-in-out infinite;animation-delay:var(--d)}@keyframes pulse{50%{opacity:.3}}",
  );
  try {
    await page.evaluate(() => { (window as any).__ipxEnteredAt = performance.now(); });
    const t0 = Date.now();
    const rec = await page.evaluate(recordTimeline, { graceMs: 2000, quietMs: 2000, maxMs: 40000, sampleMs: 100 });
    const ms = Date.now() - t0;
    assert.equal(rec.scripted, false, "nothing on the slide is changed by a script");
    assert.ok(ms < 15000, `recorded in ${ms} ms`);
  } finally {
    await page.close();
  }
});

test("collectText: a headline split into word spans under its parent's gradient is one text box with that gradient", { skip }, async () => {
  const page = await slidePage(
    `<h2 class="name"><span>Nicolas</span> <span>Croué</span> </h2>`,
    ".name{position:absolute;left:190px;top:500px;width:1100px;margin:0;font:400 52px/1.12 Arial;background:linear-gradient(100deg,#3fc0ff 0%,#8ff0ff 45%,#1db8f2 70%);-webkit-background-clip:text;background-clip:text;color:transparent}.name span{display:inline-block}",
  );
  try {
    const { blocks } = await page.evaluate(collectText, {});
    assert.equal(blocks.length, 1, "one text box for the whole name");
    const runs = blocks[0].paragraphs[0].runs;
    assert.equal(runs.map((r: { text: string }) => r.text).join(""), "Nicolas Croué");
    assert.ok(runs.every((r: { gradient: string | null }) => /linear-gradient/.test(r.gradient || "")), "each word carries the parent's gradient");
    assert.equal(blocks[0].lines, 1);
  } finally {
    await page.close();
  }
});

test("collectText: a chip (inline-block with its own background) stays its own text box", { skip }, async () => {
  const page = await slidePage(
    `<p class="lead">Status <span class="chip">Live</span> today</p>`,
    ".lead{position:absolute;left:100px;top:100px;margin:0;font:400 24px Arial;color:#fff}.chip{display:inline-block;padding:2px 12px;border-radius:12px;background:#0058ab}",
  );
  try {
    const { blocks } = await page.evaluate(collectText, {});
    const texts = blocks.map((b: any) => b.paragraphs[0].runs.map((r: { text: string }) => r.text).join(""));
    assert.ok(texts.includes("Live"), `the chip is its own box: ${JSON.stringify(texts)}`);
  } finally {
    await page.close();
  }
});

test("zGuard: an item that would land on the wrong side of a picture goes back into it; the slide's own background is tagged", { skip }, async () => {
  const page = await slidePage(
    `<div class="bg"></div>
     <div class="overlay"></div>
     <div class="line" data-ipx-shape="0"></div>
     <div class="card" data-ipx-shape="1"></div>
     <svg data-ipx-svg="0" style="position:absolute;left:600px;top:100px" width="300" height="200"><path d="M0 0 L300 200" stroke="#fff"/></svg>
     <p class="glow" style="left:650px;top:150px">Title</p>
     <img data-ipx-native="0" style="position:absolute;left:1200px;top:600px;width:100px;height:100px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`,
    ".bg{position:absolute;inset:0;background:#123}.line{position:absolute;left:100px;top:100px;width:3px;height:400px;background:#0af}" +
      ".overlay{position:absolute;left:0;top:0;width:400px;height:900px;background:rgba(0,0,0,.5)}.card{position:absolute;left:1000px;top:100px;width:200px;height:100px;background:#246}" +
      ".glow{position:absolute;margin:0;color:#fff;font:40px Arial;text-shadow:0 0 10px #0af}",
  );
  try {
    const dropped = await page.evaluate(zGuard);
    assert.equal(dropped.backdrops, 1, "the whole-stage background at the bottom");
    assert.equal(await page.$eval(".bg", (el: Element) => el.hasAttribute("data-ipx-backdrop")), true);
    assert.deepEqual(dropped.shapes, [0], "the line lies on the overlay: back in the picture (shapes go under the pictures)");
    assert.deepEqual(dropped.svgs, [0], "the drawing lies under text kept in the picture");
    assert.deepEqual(dropped.natives, [], "nothing is painted over the picture");
    assert.equal(await page.$eval(".card", (el: Element) => el.hasAttribute("data-ipx-shape")), true, "the card stays a native shape");
  } finally {
    await page.close();
  }
});

test("hideSweeps: a beam swept across the slide forever is hidden; a drifting glow is kept", { skip }, async () => {
  const page = await slidePage(
    `<div class="beam"></div><div class="orb"></div>`,
    ".beam{position:absolute;top:-100px;bottom:-100px;width:200px;left:-300px;background:#0af;transform:skewX(-20deg);animation:sweep 9s infinite}@keyframes sweep{to{left:1800px}}" +
      ".orb{position:absolute;left:100px;top:100px;width:200px;height:200px;background:#0af;animation:drift 9s infinite alternate}@keyframes drift{to{transform:translate(40px,20px)}}",
  );
  try {
    assert.equal(await page.evaluate(hideSweeps), 1);
    assert.equal(await page.$eval(".beam", (el: Element) => getComputedStyle(el).visibility), "hidden");
    assert.equal(await page.$eval(".orb", (el: Element) => getComputedStyle(el).visibility), "visible");
  } finally {
    await page.close();
  }
});

test("recordTimeline: a deck's own count-up is not a demo; the recording lasts until it stops", { skip }, async () => {
  const page = await slidePage(
    `<b class="n">0</b>`,
    ".n{position:absolute;left:100px;top:100px;font:40px Arial;color:#fff}",
  );
  try {
    await page.evaluate(() => {
      (window as any).__ipxEnteredAt = performance.now();
      const el = document.querySelector(".n")!;
      const t0 = performance.now();
      const f = (t: number) => { const k = Math.min(1, (t - t0) / 2600); el.textContent = Math.round(100 * k) + "+"; if (k < 1) requestAnimationFrame(f); };
      requestAnimationFrame(f);
    });
    const rec = await page.evaluate(recordTimeline, { graceMs: 2000, quietMs: 2000, maxMs: 40000, sampleMs: 100 });
    assert.equal(rec.scripted, false);
    assert.equal(await page.$eval(".n", (el: Element) => el.textContent), "100+", "recorded until the final value");
  } finally {
    await page.close();
  }
});
