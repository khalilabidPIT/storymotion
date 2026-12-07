import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { applyRichEvent, emptyRichDeck } from "../rich/deck.ts";
import { buildDeckHtml, type RichDeck } from "../rich/shell.ts";

// The exported deck keeps its slide in the address (deck.html#5), so a refresh stays on it.
const require = createRequire(import.meta.url);
const { findBrowser } = require("../../../server/pptx-export.cjs");

let browserPath: string | null = null;
try {
  browserPath = findBrowser();
} catch {
  browserPath = null;
}
const skip = browserPath ? false : "no Chromium-based browser installed";

function fourSlides(): RichDeck {
  let deck = applyRichEvent(emptyRichDeck("Draft", "executive"), {
    type: "plan",
    title: "Quarterly update",
    slides: [1, 2, 3, 4].map((n) => ({ id: `s${n}`, title: `Slide ${n}`, chapter: "ONE" })),
  });
  for (const n of [1, 2, 3, 4]) deck = applyRichEvent(deck, { type: "slide", id: `s${n}`, html: `<h1 class="title">Slide ${n}</h1>` });
  return deck;
}

let browser: any = null;
let dir = "";
before(async () => {
  if (!browserPath) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ipx-deck-url-"));
  const puppeteer = require("puppeteer-core");
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true });
});
after(async () => {
  if (browser) await browser.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test("exported deck: the slide is in the URL; a reload stays on it; moving does not fill the history", { skip }, async () => {
  const file = path.join(dir, "deck.html");
  fs.writeFileSync(file, buildDeckHtml(fourSlides()));
  const page = await browser.newPage();
  const at = () => page.evaluate(() => ({ index: (window as any).ipx.current().index, hash: location.hash }));
  try {
    await page.goto(`${pathToFileURL(file).href}#3`, { waitUntil: "load" });
    assert.deepEqual(await at(), { index: 2, hash: "#3" });
    const length = await page.evaluate(() => history.length);
    await page.keyboard.press("ArrowRight");
    assert.deepEqual(await at(), { index: 3, hash: "#4" });
    assert.equal(await page.evaluate(() => history.length), length, "replaced, not pushed");
    await page.reload({ waitUntil: "load" });
    assert.deepEqual(await at(), { index: 3, hash: "#4" });
    await page.goto(`${pathToFileURL(file).href}#99`, { waitUntil: "load" });
    assert.deepEqual(await at(), { index: 3, hash: "#4" }, "past the end: the last slide");
  } finally {
    await page.close();
  }
});

test("live preview (the app's editor): the URL is left alone", { skip }, async () => {
  const file = path.join(dir, "live.html");
  fs.writeFileSync(file, buildDeckHtml(fourSlides(), { live: true }));
  const page = await browser.newPage();
  try {
    await page.goto(`${pathToFileURL(file).href}#3`, { waitUntil: "load" });
    assert.equal(await page.evaluate(() => (window as any).ipx.current().index), 0, "the host app picks the slide");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => location.hash), "#3");
  } finally {
    await page.close();
  }
});

// 009-faithful-futuristic-import (T038): reduced motion covers slide fragments, and the motion
// check knows the deck frame's own keyframes.
const { SHELL_KEYFRAMES } = require("../../../server/motion-lint.cjs");

test("deck frame: the reduced-motion rule is there, and its keyframes are the ones the motion check allows", () => {
  const html = buildDeckHtml(fourSlides());
  assert.match(html, /@media \(prefers-reduced-motion: reduce\)\{\*,\*::before,\*::after\{animation-duration:\.01ms!important;[^}]*animation-iteration-count:1!important;[^}]*transition-duration:\.01ms!important/);
  const names = [...new Set([...html.matchAll(/@keyframes (ipx-[\w-]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(names, [...SHELL_KEYFRAMES].sort());
});

test("reduced motion: a slide's loops stop and its animated-in content is shown in its final state", { skip }, async () => {
  let deck = applyRichEvent(emptyRichDeck("Draft", "executive"), { type: "plan", title: "T", slides: [{ id: "s1", title: "A", chapter: "ONE" }] });
  deck = applyRichEvent(deck, {
    type: "slide",
    id: "s1",
    html: `<style>.ipx-IPXID .IPXID-card{opacity:0}.ipx-IPXID.is-active .IPXID-card{animation:IPXID-in 1.2s .6s both}
.ipx-IPXID .IPXID-orb{animation:IPXID-spin 20s linear infinite}
@keyframes IPXID-in{from{opacity:0}to{opacity:1}}@keyframes IPXID-spin{to{transform:rotate(1turn)}}</style>
<h1 class="title" data-reveal>A</h1><div class="IPXID-card">Card</div><div class="IPXID-orb">o</div>`,
  });
  const file = path.join(dir, "reduced.html");
  fs.writeFileSync(file, buildDeckHtml(deck));
  const page = await browser.newPage();
  try {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
    await new Promise((r) => setTimeout(r, 300));
    const state = await page.evaluate(() => {
      const s = document.querySelector(".ipx-slide.is-active")!;
      const card = s.querySelector("[class*='-card']")!;
      const orb = s.querySelector("[class*='-orb']")!;
      const title = s.querySelector("h1")!;
      return {
        card: getComputedStyle(card).opacity,
        title: getComputedStyle(title).opacity,
        running: orb.getAnimations().filter((a) => a.playState === "running").length,
      };
    });
    assert.equal(state.card, "1", "animated-in content ends visible");
    assert.equal(state.title, "1", "entrances are immediate");
    assert.equal(state.running, 0, "endless loops stop");
  } finally {
    await page.close();
  }
});
