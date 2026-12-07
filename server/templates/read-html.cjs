/**
 * Read a template's look from an HTML presentation (005-admin-templates, research R5).
 *
 *   readHtml(buffer, { fileName, browser, signal }) → the readPptx shape plus frames: Buffer[]
 *
 * - A StoryMotion export (has <script id="ipx-data">): the embedded document gives the exact
 *   palette, fonts, logo and title (SC-002); its slides are captured as preview candidates
 *   when a browser is available (fonts allowed, nothing else).
 * - Any other HTML deck: opened in an isolated page (capture.cjs: incognito, every request
 *   blocked except data: URLs, JavaScript on, 1600×900, 15 s budget). The reader takes the
 *   computed colours and font families and captures up to 6 distinct frames, pressing →
 *   between captures. No slides or no text → not_a_presentation.
 */
const crypto = require("node:crypto");
const { pickFont } = require("./fonts.cjs");
const { openIsolated, captureDeck, GOOGLE_FONTS } = require("./capture.cjs");
const { nameFromFile, DEFAULT_PALETTE } = require("./read-pptx.cjs");
const { TemplateInvalid } = require("./errors.cjs");

const MAX_FRAMES = 6;
const MAX_OUTLINES = 15;
const BUDGET_MS = 15000;
const hex = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);

/** The JSON a StoryMotion export embeds, or null. */
function embeddedDeck(html) {
  const m = html.match(/<script\b[^>]*\bid="ipx-data"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    const data = JSON.parse(m[1]);
    return data && typeof data === "object" && Array.isArray(data.slides) ? data : null;
  } catch {
    return null;
  }
}

/** "--bg:#04121f;--font-display:"Geist", system-ui" → { bg: "#04121f", "font-display": "Geist" }. */
function tokens(text) {
  const out = {};
  for (const part of String(text || "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().replace(/^--/, "")] = part.slice(i + 1).trim();
  }
  return out;
}

/** The first family of a CSS font-family list, unless it is a generic one. */
function firstFamily(value) {
  const first = String(value || "").split(",")[0].trim().replace(/^["']|["']$/g, "");
  return first && !/^(serif|sans-serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace|cursive|fantasy|inherit|initial|-apple-system)$/i.test(first) ? first : null;
}

const stripTags = (html) => String(html || "").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

function fontsFrom(display, body, mono, guessed, notes) {
  const fonts = {};
  const substitutes = {};
  if (!display && !body) {
    guessed.push("fonts");
    notes.push("No fonts could be read from this presentation: a default font is used.");
  }
  for (const [kind, original] of [["display", display || body], ["body", body || display], ["mono", mono]]) {
    const pick = pickFont(original, { kind });
    fonts[kind] = pick.font;
    if (pick.substitutedFrom) substitutes[kind] = pick.substitutedFrom;
  }
  return { fonts, substitutes };
}

function dataUrlPicture(url) {
  const m = typeof url === "string" && url.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  return m ? { mediaType: m[1], bytes: Buffer.from(m[2], "base64") } : null;
}

async function readStoryMotion(html, data, { fileName, browser, signal }) {
  const t = tokens(data.brand && data.brand.tokens);
  const doc = data.doc && typeof data.doc === "object" ? data.doc : {};
  const look = doc.look && typeof doc.look === "object" ? doc.look : null;
  const guessed = ["context"];
  const notes = [];
  const p = look && look.palette ? look.palette : { bg: t.bg, fg: t.fg, accent: t.accent, accent2: t.accent2 };
  let palette = { bg: hex(p.bg), fg: hex(p.fg), accent: hex(p.accent), accent2: hex(p.accent2) };
  if (!palette.bg || !palette.fg || !palette.accent || !palette.accent2) {
    palette = DEFAULT_PALETTE;
    guessed.push("palette");
    notes.push("The deck's colours could not be read: default colours are used.");
  }
  const { fonts, substitutes } = fontsFrom(firstFamily(t["font-display"]), firstFamily(t["font-body"]), firstFamily(t["font-mono"]), guessed, notes);
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const name = title ? title.slice(0, 60) : nameFromFile(fileName);
  if (!title) guessed.push("name");
  const slides = data.slides.filter((s) => s && typeof s.html === "string");
  if (!slides.length) throw new TemplateInvalid("no_slides", "This StoryMotion export has no slides.");
  const outlines = slides.slice(0, MAX_OUTLINES).map((s, i) => `Slide ${i + 1}: ${s.title || "(no title)"}\n- ${stripTags(s.html).slice(0, 400)}`);
  const logo = dataUrlPicture(data.brand && data.brand.logoUrl) || dataUrlPicture(look && look.logo && look.logo.url);
  let frames = [];
  if (browser) {
    try {
      frames = await captureDeck(html, { browser: await browser.get(), allowHosts: GOOGLE_FONTS, max: MAX_FRAMES, signal });
    } catch {
      notes.push("The slides could not be captured as pictures: add screenshots or use the sample slides.");
    } finally {
      browser.release?.();
    }
  }
  const structure = slides.slice(0, MAX_OUTLINES).map((s, i) => `Slide ${i + 1} (${s.layout || "layout unknown"}): ${String(s.html).slice(0, 600)}`).join("\n\n");
  return {
    look: { name, context: "mixed", palette, fonts, substitutes },
    analysis: { sourceKind: "storymotion_html", guessed, notes, slideCount: slides.length },
    layoutDigest: `StoryMotion slide markup (component classes are the StoryMotion vocabulary):\n${structure}`.slice(0, 12000),
    outlines,
    frames,
    ...(logo ? { logo } : {}),
  };
}

/** Runs in the isolated page: computed colours, fonts, slide count and text. */
function inspectPage() {
  const toHex = (c) => {
    const m = String(c).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) return null;
    return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  };
  const sat = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    return max === 0 ? 0 : (max - min) / max;
  };
  const slides = document.querySelectorAll(".reveal .slides section, .slide, [data-slide], .step, section");
  const first = slides[0] || document.body;
  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = toHex(getComputedStyle(e).backgroundColor);
      if (c) return c;
    }
    return toHex(getComputedStyle(document.documentElement).backgroundColor) || "#ffffff";
  };
  const counts = {};
  const add = (c) => {
    if (c && sat(c) > 0.25) counts[c] = (counts[c] || 0) + 1;
  };
  document.querySelectorAll("h1, h2, h3, a, strong, b, [class*=accent], [class*=highlight]").forEach((el) => add(toHex(getComputedStyle(el).color)));
  document.querySelectorAll("*").forEach((el, i) => {
    if (i > 3000) return;
    const s = getComputedStyle(el);
    if (parseFloat(s.borderTopWidth) > 0) add(toHex(s.borderTopColor));
    const b = toHex(s.backgroundColor);
    if (b) add(b);
  });
  const accents = Object.entries(counts).sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  const heading = document.querySelector("h1, h2, .title");
  const para = document.querySelector("p, li") || document.body;
  const code = document.querySelector("code, pre, kbd");
  return {
    title: document.title || (heading ? heading.textContent.trim() : ""),
    slideCount: slides.length,
    textLength: (document.body.innerText || "").trim().length,
    bg: bgOf(first),
    fg: toHex(getComputedStyle(first).color) || toHex(getComputedStyle(document.body).color),
    accents,
    display: heading ? getComputedStyle(heading).fontFamily : "",
    body: getComputedStyle(para).fontFamily,
    mono: code ? getComputedStyle(code).fontFamily : "",
    texts: Array.from(slides).slice(0, 15).map((s) => (s.innerText || "").replace(/\s+/g, " ").trim().slice(0, 400)),
  };
}

async function readGenericHtml(html, { fileName, browser, signal }) {
  if (!browser) throw new TemplateInvalid("unreadable", "HTML presentations need the headless browser, which is not available on this server.");
  let opened = null;
  let b;
  try {
    b = await browser.get();
    opened = await openIsolated(b, html, { allowHosts: [], timeoutMs: BUDGET_MS });
  } catch {
    browser.release?.();
    throw new TemplateInvalid("unreadable", "This HTML presentation could not be opened.");
  }
  const started = Date.now();
  try {
    await new Promise((r) => setTimeout(r, 800));
    const info = await opened.page.evaluate(inspectPage);
    if (!info || info.slideCount < 1 || info.textLength < 1) throw new TemplateInvalid("not_a_presentation", "This HTML file is not a presentation (no slides were found).");
    const guessed = ["context"];
    const notes = [];
    const bg = hex(info.bg) || DEFAULT_PALETTE.bg;
    const fg = hex(info.fg) || DEFAULT_PALETTE.fg;
    const [a1, a2] = (info.accents || []).filter((c) => c !== bg && c !== fg);
    if (!a1) {
      guessed.push("palette");
      notes.push("No accent colours could be read: default accents are used.");
    }
    const palette = { bg, fg, accent: hex(a1) || DEFAULT_PALETTE.accent, accent2: hex(a2) || hex(a1) || DEFAULT_PALETTE.accent2 };
    const { fonts, substitutes } = fontsFrom(firstFamily(info.display), firstFamily(info.body), firstFamily(info.mono), guessed, notes);
    const title = String(info.title || "").trim();
    const name = title ? title.slice(0, 60) : nameFromFile(fileName);
    if (!title) guessed.push("name");

    // Up to 6 distinct frames: capture, press →, capture again; identical frames are dropped.
    const frames = [];
    const seen = new Set();
    let same = 0;
    for (let i = 0; i < MAX_FRAMES * 2 && frames.length < MAX_FRAMES && same < 2; i++) {
      if (signal?.aborted || Date.now() - started > BUDGET_MS) break;
      const shot = Buffer.from(await opened.page.screenshot({ type: "png" }));
      const key = crypto.createHash("sha256").update(shot).digest("hex");
      if (seen.has(key)) same++;
      else {
        seen.add(key);
        frames.push(shot);
        same = 0;
      }
      await opened.page.keyboard.press("ArrowRight").catch(() => {});
      await new Promise((r) => setTimeout(r, 700));
    }
    return {
      look: { name, context: "mixed", palette, fonts, substitutes },
      analysis: { sourceKind: "html", guessed, notes, slideCount: info.slideCount },
      layoutDigest: `HTML presentation with ${info.slideCount} slide containers; background ${bg}, text ${fg}; heading font ${info.display || "unknown"}, body font ${info.body || "unknown"}.`,
      outlines: (info.texts || []).map((t, i) => `Slide ${i + 1}: ${t}`),
      frames,
    };
  } finally {
    await opened.close();
    browser.release?.();
  }
}

async function readHtml(buffer, { fileName, browser, signal } = {}) {
  const html = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer || "");
  if (!html.trim()) throw new TemplateInvalid("unreadable", "The file is empty.");
  const data = embeddedDeck(html);
  if (data) return readStoryMotion(html, data, { fileName, browser, signal });
  if (!/<(html|body|section|div)\b/i.test(html)) throw new TemplateInvalid("not_a_presentation", "This HTML file is not a presentation.");
  return readGenericHtml(html, { fileName, browser, signal });
}

module.exports = { readHtml, embeddedDeck, tokens, firstFamily, inspectPage };
