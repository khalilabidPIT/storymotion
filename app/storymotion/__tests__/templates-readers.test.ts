import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { makePptx, oleFile, zipWithoutPresentation, tinyPng, tinyJpeg, storyMotionExport, EXPORT_DECK } from "./helpers/template-fixtures.ts";
import { BRAND_FONTS, TEMPLATE_FONTS } from "../rich/shell.ts";
import builtinData from "../builtin-templates.json" with { type: "json" };
import fontList from "../fonts.json" with { type: "json" };

const require = createRequire(import.meta.url);
const { pickFont, templateFonts, fontsHref } = require("../../../server/templates/fonts.cjs");
const { readPptx } = require("../../../server/templates/read-pptx.cjs");
const { readHtml, inspectPage } = require("../../../server/templates/read-html.cjs");
const { isAllowed, captureDeck, GOOGLE_FONTS } = require("../../../server/templates/capture.cjs");
const { parseGuideAnswer, buildGuidePrompt } = require("../../../server/templates/guide.cjs");

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e: any) {
    return e.code;
  }
  return null;
};
const asyncCodeOf = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
  } catch (e: any) {
    return e.code;
  }
  return null;
};

// ---------------------------------------------------------------- part 1: fonts (T007)

test("pickFont: catalogue fonts as is, office fonts get their free substitute, unknown fonts a default", () => {
  assert.deepEqual(pickFont("Arial"), { font: "Arimo", substitutedFrom: "Arial" });
  assert.deepEqual(pickFont("Calibri"), { font: "Carlito", substitutedFrom: "Calibri" });
  assert.deepEqual(pickFont("Georgia"), { font: "Gelasio", substitutedFrom: "Georgia" }, "system fonts are never kept");
  assert.deepEqual(pickFont("Inter"), { font: "Inter" });
  assert.deepEqual(pickFont("ubuntu medium"), { font: "Ubuntu" }, "a weight is a style of the same family");
  assert.deepEqual(pickFont("Helvetica Neue LT Std"), { font: "Inter", substitutedFrom: "Helvetica Neue LT Std" });
  assert.deepEqual(pickFont("Some Serif Display"), { font: fontList.defaults.serif, substitutedFrom: "Some Serif Display" });
  assert.deepEqual(pickFont("Corporate Mono"), { font: fontList.defaults.mono, substitutedFrom: "Corporate Mono" });
  assert.deepEqual(pickFont("Zyxel Grotesk"), { font: fontList.defaults.sans, substitutedFrom: "Zyxel Grotesk" });
  assert.deepEqual(pickFont(""), { font: fontList.defaults.sans });
});

test("the font list: substitutes and built-in fonts are web fonts; the Brand panel keeps its system fonts", () => {
  const web = new Set(fontList.fonts.filter((f) => !f.system).map((f) => f.name));
  for (const target of Object.values(fontList.substitutes)) assert.ok(web.has(target), `substitute ${target} is a web font`);
  for (const d of Object.values(fontList.defaults)) assert.ok(web.has(d), `default ${d}`);
  for (const t of builtinData.templates) for (const name of Object.values(t.fonts)) assert.ok(web.has(name), `${t.id} font ${name}`);
  const listed = new Map(fontList.fonts.map((f) => [f.name, !!f.system]));
  for (const f of BRAND_FONTS) assert.equal(listed.get(f.name), !!f.system, `${f.name} has the same system flag`);
  assert.deepEqual(BRAND_FONTS.filter((f) => f.system).map((f) => f.name), ["Arial", "Calibri", "Georgia"]);
  assert.ok(templateFonts().every((f: any) => web.has(f.name)), "the server's template fonts have no system font");
  assert.ok(TEMPLATE_FONTS.every((f) => !f.system), "the editor's template fonts have no system font");
  assert.equal(fontsHref({ display: "Archivo", body: "Hanken Grotesk", mono: "JetBrains Mono" }), "https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&family=Hanken+Grotesk:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap");
});

// ---------------------------------------------------------------- part 2: PowerPoint (T020)

test("readPptx: palette from the theme, fonts with substitutes, name from the title, logo and cover image", () => {
  const thumb = tinyJpeg();
  const r = readPptx(
    makePptx({ themeColors: { dk1: "1A1A2E", lt1: "FFFFFF", accent1: "0058AB", accent2: "1DB8F2" }, majorFont: "Arial", minorFont: "Calibri Light", title: "Acme Corporate 2026", masterPicture: tinyPng("#ff0000"), thumbnail: thumb }),
    { fileName: "acme.pptx" },
  );
  assert.deepEqual(r.look.palette, { bg: "#ffffff", fg: "#1a1a2e", accent: "#0058ab", accent2: "#1db8f2" });
  assert.deepEqual(r.look.fonts, { display: "Arimo", body: "Carlito", mono: "JetBrains Mono" });
  assert.deepEqual(r.look.substitutes, { display: "Arial", body: "Calibri" }, "the theme reader drops the weight word");
  assert.equal(r.look.name, "Acme Corporate 2026");
  assert.deepEqual(r.analysis.guessed, ["context"], "only the audience is a guess");
  assert.equal(r.analysis.sourceKind, "pptx");
  assert.equal(r.analysis.slideCount, 2);
  assert.equal(r.logo.mediaType, "image/png");
  assert.deepEqual(r.logo.bytes, tinyPng("#ff0000"));
  assert.deepEqual(r.coverImage, { bytes: thumb, mediaType: "image/jpeg" });
  assert.match(r.layoutDigest, /Layout "Title and Content"/);
  assert.match(r.layoutDigest, /\[x0 y0 w\d+ h100\]/, "shapes are placed in % of the slide");
  assert.match(r.outlines[0], /^Slide 1: Quarterly review\n- Revenue grew 12%/);
});

test("readPptx: guessed values are marked, the name falls back to the file name, a repeated picture is the logo", () => {
  const r = readPptx(makePptx({ themeColors: null, repeatedPicture: tinyPng("#00ff00") }), { fileName: "Plain_deck.pptx" });
  assert.deepEqual(r.analysis.guessed.sort(), ["context", "fonts", "name", "palette"]);
  assert.equal(r.look.name, "Plain deck");
  assert.equal(r.analysis.notes.length, 2);
  assert.ok(r.logo, "picture on every slide");
  assert.equal(r.coverImage, undefined);
});

test("readPptx: classification stamps, hidden pictures and icon rows are never the logo", () => {
  const stamps = [
    { name: "SEC1", picture: tinyPng("#111111") },
    { name: "SEC3", picture: tinyPng("#222222"), hidden: true },
    { name: "Picture 4", picture: tinyPng("#333333"), hidden: true },
    { name: "C2 - Internal", picture: tinyPng("#444444") },
    { name: "Picture 9", picture: tinyPng("#555555") },
  ];
  const icons = [1, 2, 3].map((i) => ({ name: `Picture ${20 + i}`, picture: tinyPng("#666666"), cx: 335280, cy: 335280 }));
  const none = readPptx(makePptx({ layoutPictures: [...stamps.slice(0, 4), ...icons] }));
  assert.equal(none.logo, undefined, "only stamps, hidden pictures and an icon row");
  const real = readPptx(makePptx({ layoutPictures: [...stamps, ...icons] }));
  assert.deepEqual(real.logo.bytes, tinyPng("#555555"));
});

test("readPptx: at most 15 slide outlines", () => {
  const slides = Array.from({ length: 20 }, (_, i) => [`Slide title ${i + 1}`, "Point"]);
  const r = readPptx(makePptx({ slides }), { fileName: "big.pptx" });
  assert.equal(r.outlines.length, 15);
  assert.equal(r.analysis.slideCount, 20);
});

test("readPptx refuses protected, non-presentation, empty and damaged files", () => {
  assert.equal(codeOf(() => readPptx(oleFile())), "protected_or_legacy");
  assert.equal(codeOf(() => readPptx(zipWithoutPresentation())), "not_a_presentation");
  assert.equal(codeOf(() => readPptx(makePptx({ slides: [] }))), "no_slides");
  assert.equal(codeOf(() => readPptx(Buffer.from("this is not a zip at all"))), "unreadable");
  assert.equal(codeOf(() => readPptx(Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(40, 7)]))), "unreadable");
});

// ---------------------------------------------------------------- part 3: HTML (T044)

/** A fake headless browser: records requests, answers evaluate() and screenshot(). */
function fakeBrowser({ info, slides = 2, requests = [] as string[], frames = [] as Buffer[] } = {} as any) {
  const log = { continued: [] as string[], aborted: [] as string[], contexts: 0, viewport: null as any, pressed: 0 };
  let shot = 0;
  const page = {
    handlers: [] as Array<(r: any) => void>,
    setViewport: async (v: any) => void (log.viewport = v),
    setJavaScriptEnabled: async () => {},
    setRequestInterception: async () => {},
    on(event: string, fn: (r: any) => void) {
      if (event === "request") this.handlers.push(fn);
    },
    async setContent() {
      for (const url of requests) {
        for (const h of this.handlers) {
          await h({ url: () => url, continue: () => log.continued.push(url), abort: () => log.aborted.push(url) });
        }
      }
    },
    addStyleTag: async () => {},
    async evaluate(fn: any) {
      if (fn === inspectPage) return info;
      if (String(fn).includes("#ipx-slides")) return slides;
      return undefined;
    },
    screenshot: async () => frames[Math.min(shot++, frames.length - 1)] ?? tinyPng(),
    keyboard: { press: async () => void log.pressed++ },
    close: async () => {},
  };
  const context = { newPage: async () => page, close: async () => {} };
  const browser = { createBrowserContext: async () => (log.contexts++, context) };
  return { pool: { get: async () => browser, release() {} }, log };
}

test("readHtml: a StoryMotion export gives its exact palette, fonts, title and logo (SC-002)", async () => {
  const r = await readHtml(storyMotionExport(), { fileName: "roadmap.html" });
  assert.equal(r.analysis.sourceKind, "storymotion_html");
  assert.deepEqual(r.look.palette, EXPORT_DECK.brand!.palette);
  assert.deepEqual(r.look.fonts, { display: "Archivo", body: "Hanken Grotesk", mono: "JetBrains Mono" }, "the Technical fonts");
  assert.deepEqual(r.look.substitutes, {});
  assert.equal(r.look.name, "Platform roadmap");
  assert.equal(r.analysis.slideCount, 2);
  assert.equal(r.logo.mediaType, "image/png");
  assert.deepEqual(r.analysis.guessed, ["context"]);
  assert.deepEqual(r.frames, [], "no browser: no captures");
});

test("readHtml: with a browser, a StoryMotion export's slides are captured with only Google Fonts allowed", async () => {
  const { pool, log } = fakeBrowser({ slides: 2, requests: ["https://fonts.googleapis.com/css2?family=Archivo", "https://example.com/beacon", "data:image/png;base64,AA"] });
  const r = await readHtml(storyMotionExport(), { fileName: "roadmap.html", browser: pool });
  assert.equal(r.frames.length, 2);
  assert.deepEqual(log.aborted, ["https://example.com/beacon"]);
  assert.deepEqual(log.continued, ["https://fonts.googleapis.com/css2?family=Archivo", "data:image/png;base64,AA"]);
  assert.equal(log.contexts, 1, "a fresh incognito context");
});

test("readHtml: another HTML deck is read in an isolated page that blocks every request but data:", async () => {
  const info = {
    title: "Vendor pitch",
    slideCount: 5,
    textLength: 900,
    bg: "#0b0f19",
    fg: "#f5f5f5",
    accents: ["#e63946", "#2a9d8f", "#0b0f19"],
    display: '"Poppins", sans-serif',
    body: "Arial, sans-serif",
    mono: "",
    texts: ["Welcome", "Problem"],
  };
  const frames = [tinyPng("#111111"), tinyPng("#222222"), tinyPng("#222222"), tinyPng("#222222")];
  const { pool, log } = fakeBrowser({ info, frames, requests: ["https://cdn.example.com/reveal.js", "https://fonts.gstatic.com/x.woff2", "data:font/woff2;base64,AA"] });
  const html = Buffer.from("<!doctype html><html><body><div class='reveal'><div class='slides'><section>Welcome</section></div></div></body></html>");
  const r = await readHtml(html, { fileName: "pitch.html", browser: pool });
  assert.equal(r.analysis.sourceKind, "html");
  assert.deepEqual(r.look.palette, { bg: "#0b0f19", fg: "#f5f5f5", accent: "#e63946", accent2: "#2a9d8f" });
  assert.deepEqual(r.look.fonts, { display: "Poppins", body: "Arimo", mono: "JetBrains Mono" });
  assert.deepEqual(r.look.substitutes, { body: "Arial" });
  assert.equal(r.look.name, "Vendor pitch");
  assert.equal(r.frames.length, 2, "identical frames are dropped");
  assert.deepEqual(log.aborted, ["https://cdn.example.com/reveal.js", "https://fonts.gstatic.com/x.woff2"], "even fonts are blocked");
  assert.deepEqual(log.continued, ["data:font/woff2;base64,AA"]);
  assert.deepEqual(log.viewport, { width: 1600, height: 900, deviceScaleFactor: 1 });
  assert.equal(log.contexts, 1);
});

test("readHtml: missing fonts and accents are defaults, marked and explained", async () => {
  const info = { title: "", slideCount: 3, textLength: 50, bg: "#ffffff", fg: "#000000", accents: [], display: "serif", body: "sans-serif", mono: "", texts: [] };
  const { pool } = fakeBrowser({ info });
  const r = await readHtml(Buffer.from("<html><body><section>a</section></body></html>"), { fileName: "deck.html", browser: pool });
  assert.deepEqual(r.analysis.guessed.sort(), ["context", "fonts", "name", "palette"]);
  assert.equal(r.look.name, "deck");
  assert.equal(r.analysis.notes.length, 2);
});

test("readHtml: a page without slides is not a presentation; no browser means unreadable", async () => {
  const info = { title: "Blog", slideCount: 0, textLength: 400, bg: "#ffffff", fg: "#000000", accents: [], display: "", body: "", mono: "", texts: [] };
  const { pool } = fakeBrowser({ info });
  assert.equal(await asyncCodeOf(() => readHtml(Buffer.from("<html><body><p>Hello</p></body></html>"), { browser: pool })), "not_a_presentation");
  assert.equal(await asyncCodeOf(() => readHtml(Buffer.from("just some text"), { browser: pool })), "not_a_presentation");
  assert.equal(await asyncCodeOf(() => readHtml(Buffer.from("<html><body><section>x</section></body></html>"), {})), "unreadable");
});

test("capture policy: data:, blob: and the allowed prefixes only", async () => {
  assert.ok(isAllowed("data:image/png;base64,AA"));
  assert.ok(isAllowed("blob:http://x/1"));
  assert.ok(isAllowed("about:blank"));
  assert.ok(!isAllowed("https://fonts.gstatic.com/a.woff2"));
  assert.ok(isAllowed("https://fonts.gstatic.com/a.woff2", GOOGLE_FONTS));
  assert.ok(!isAllowed("http://127.0.0.1:3019/api/me", GOOGLE_FONTS));
  assert.ok(!isAllowed("https://fonts.googleapis.com.evil.example/x", GOOGLE_FONTS));
  const { pool, log } = fakeBrowser({ slides: -1 });
  await assert.rejects(captureDeck("<html></html>", { browser: await pool.get(), settleMs: 0 }), (e: any) => e.code === "not_a_deck");
  assert.equal(log.contexts, 1);
});

// ---------------------------------------------------------------- the guide prompt and answer

test("the guide answer: audience line taken off, guide capped at 8,000 characters", () => {
  assert.deepEqual(parseGuideAnswer("Audience: technical\n# Look\nDark slides."), { guide: "# Look\nDark slides.", context: "technical" });
  assert.deepEqual(parseGuideAnswer("**Audience:** Executive\n\n# Look"), { guide: "# Look", context: "executive" });
  assert.deepEqual(parseGuideAnswer("Audience: board members\n# Look"), { guide: "# Look", context: null }, "an invalid audience is ignored");
  assert.deepEqual(parseGuideAnswer("# Look only"), { guide: "# Look only", context: null });
  const long = parseGuideAnswer(`Audience: mixed\n${"Line of guidance.\n".repeat(1000)}`);
  assert.ok(long.guide.length <= 8000);
  const prompt = buildGuidePrompt({ look: { palette: { bg: "#fff", fg: "#000", accent: "#00f", accent2: "#0f0" }, fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" } }, layoutDigest: "## Layout", outlines: ["Slide 1: A"] });
  assert.match(prompt, /Audience: <one of executive, commercial, technical, mixed>/);
  assert.match(prompt, /background #fff/);
});
