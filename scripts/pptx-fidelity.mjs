#!/usr/bin/env node
/*
 * Fidelity check for the editable PowerPoint export (008-editable-pptx, research R19).
 * Development tool, not part of `npm test`.
 *
 *   node scripts/pptx-fidelity.mjs --fixture
 *   node scripts/pptx-fidelity.mjs --deck <saved deck id>      (reads data/storymotion.db read-only)
 *   node scripts/pptx-fidelity.mjs <deck.html>                 (a StoryMotion export, or an HTML slide deck made elsewhere:
 *                                                          <section class="slide"> slides are converted as "Open deck" does)
 *   options: --out <file.pptx> keeps the exported file; --verbose lists every block
 *
 * Exports the deck in Editable mode, converts the .pptx to PDF with LibreOffice
 * (server/slide-render), reads the text positions with pdf.js and compares them with the
 * blocks the browser measured: line count per block and first-baseline offset (stage px).
 * Prints SC-002 (share of visible text that is editable) and SC-003 (same line count) figures.
 * LibreOffice breaks lines a little differently from PowerPoint; PowerPoint stays the final check.
 */
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(repo, "package.json"));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

require(path.join(repo, "server/log.cjs")).setSilent(true);
const { exportPptx } = require(path.join(repo, "server/pptx-export.cjs"));
const { createSlideRenderer } = require(path.join(repo, "server/slide-render/index.cjs"));

/** The deck HTML and a template-look lookup, from the fixture, a saved deck or an HTML file. */
async function source() {
  if (flag("--fixture")) {
    const fx = await import(pathToFileURL(path.join(repo, "app/storymotion/__tests__/helpers/export-fixture.ts")).href);
    return { name: "fixture", html: fx.fixtureHtml(), templateLook: (id) => (id === "t-fixture" ? fx.fixtureTemplateLook : null) };
  }
  const { DatabaseSync } = require("node:sqlite");
  const dbFile = path.join(repo, "data/storymotion.db");
  const db = fs.existsSync(dbFile) ? new DatabaseSync(dbFile, { readOnly: true }) : null;
  const templateLook = (id, version) => {
    if (!db) return null;
    const row = version
      ? db.prepare("SELECT look FROM template_versions WHERE template_id = ? AND version = ?").get(id, Number(version))
      : db.prepare("SELECT look FROM template_versions WHERE template_id = ? ORDER BY version DESC LIMIT 1").get(id);
    return row ? JSON.parse(row.look) : null;
  };
  const deckId = value("--deck");
  if (deckId) {
    const { buildDeckHtml } = await import(pathToFileURL(path.join(repo, "app/storymotion/rich/shell.ts")).href);
    const row = db.prepare("SELECT title, content FROM decks WHERE id = ?").get(deckId);
    if (!row) throw new Error(`no saved deck ${deckId}`);
    const deck = JSON.parse(zlib.gunzipSync(row.content).toString("utf8"));
    const blob = (sha) => fs.readFileSync(path.join(repo, "data/blobs", sha.slice(0, 2), sha));
    deck.assets = deck.assets || {};
    for (const [id, ref] of Object.entries(deck.assetRefs || {})) deck.assets[id] = `data:${ref.mediaType};base64,${blob(ref.sha256).toString("base64")}`;
    delete deck.assetRefs;
    const logo = deck.look && deck.look.logo && deck.look.logo.url;
    const m = typeof logo === "string" && logo.match(/\/files\/([0-9a-f]{64})$/);
    if (m) deck.look.logo.url = `data:image/png;base64,${blob(m[1]).toString("base64")}`;
    return { name: row.title, html: buildDeckHtml(deck), templateLook };
  }
  const file = args.find((a) => !a.startsWith("--") && a.endsWith(".html"));
  if (!file) throw new Error("usage: pptx-fidelity.mjs --fixture | --deck <id> | <deck.html>");
  const page = fs.readFileSync(file, "utf8");
  // A StoryMotion export (deck data, or the slide runtime) is exported as it is. An HTML slide
  // deck made elsewhere (<section class="slide">) is converted as "Open deck" does in the app
  // (rich/foreignDeck.ts): no hand renaming to #ipx-stage / .ipx-slide / window.ipx needed.
  if (!/id="ipx-data"|id="ipx-slides"/.test(page)) {
    const { parseForeignDeck } = await import(pathToFileURL(path.join(repo, "app/storymotion/rich/foreignDeck.ts")).href);
    const { buildDeckHtml } = await import(pathToFileURL(path.join(repo, "app/storymotion/rich/shell.ts")).href);
    const deck = parseForeignDeck(page, path.basename(file));
    if (!deck) throw new Error(`${file}: not a StoryMotion deck and no <section class="slide"> slides found`);
    return { name: deck.title, html: buildDeckHtml(deck), templateLook };
  }
  return { name: path.basename(file), html: page, templateLook };
}

/** Text items per PDF page, in stage px: [{ str, x, y (baseline), size }]. */
async function pdfItems(pdf) {
  const pdfjs = await import(pathToFileURL(path.join(repo, "node_modules/pdfjs-dist/legacy/build/pdf.mjs")).href);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), useSystemFonts: false, disableFontFace: true }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const k = 1600 / view.width;
    const content = await page.getTextContent();
    pages.push(content.items.filter((it) => it.str && it.str.trim()).map((it) => {
      const [a, b, c, d, e, f] = it.transform;
      return { str: it.str, x: e * k, y: (view.height - f) * k, size: Math.hypot(c, d) * k };
    }));
  }
  return pages;
}

/** Baselines grouped into lines (items within 40% of their size share a line). */
function lineCount(items) {
  const ys = items.map((i) => ({ y: i.y, s: i.size })).sort((p, q) => p.y - q.y);
  let lines = 0, last = -Infinity;
  for (const { y, s } of ys) if (y - last > 0.4 * s) { lines++; last = y; }
  return lines;
}

const { name, html, templateLook } = await source();
const t0 = Date.now();
const { file, details } = await exportPptx({ html, title: name, mode: "editable", templateLook, details: true });
if (value("--out")) fs.writeFileSync(value("--out"), file);
const renderer = createSlideRenderer({ renderer: "libreoffice", soffice: process.env.STORYMOTION_SOFFICE || undefined });
if (!renderer.available()) throw new Error("LibreOffice was not found (set STORYMOTION_SOFFICE)");
const pages = await pdfItems(await renderer.toPdf(file, {}));

let editableChars = 0, pictureChars = 0, compared = 0, sameLines = 0;
const offsets = [];
const worst = [];
for (const n of details.notes) if (n.kind === "picture-text") pictureChars += n.chars || 0;
details.blocks.forEach((blocks, s) => {
  const items = [...(pages[s] || [])];
  for (const b of blocks) {
    const text = b.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("");
    editableChars += text.replace(/\s+/g, "").length;
    if (b.chrome) continue;
    const lh = b.paragraphs[0].lineHeightPx;
    const right = b.x + b.w * 1.12 + 10;
    // A baseline lies inside its block's box (plus a little for rounding).
    const mine = items.filter((it) => it.x >= b.x - 8 && it.x <= right && it.y >= b.y - 4 && it.y <= b.y + b.h + 6);
    if (!mine.length) { worst.push({ slide: s + 1, text: text.slice(0, 40), issue: "not found in the PDF" }); continue; }
    for (const it of mine) items.splice(items.indexOf(it), 1);
    compared++;
    const pdfLines = lineCount(mine);
    if (pdfLines === b.lines) sameLines++;
    else worst.push({ slide: s + 1, text: text.slice(0, 40), issue: `lines ${b.lines} → ${pdfLines}` });
    const fl = b.firstLine;
    const expected = b.y + (lh - (fl.ascentPx + fl.descentPx)) / 2 + fl.ascentPx;
    const got = Math.min(...mine.map((i) => i.y));
    offsets.push({ dy: got - expected, lh, slide: s + 1, text: text.slice(0, 30) });
    if (flag("--verbose")) console.log(`  s${s + 1} "${text.slice(0, 30)}" lines ${b.lines}/${pdfLines} dy ${(got - expected).toFixed(1)}px (lh ${lh.toFixed(1)})`);
  }
});
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : "–");
const dys = offsets.map((o) => o.dy).sort((a, b) => a - b);
const rel = offsets.map((o) => o.dy / o.lh).sort((a, b) => a - b);
const median = (xs) => (xs.length ? xs[Math.floor(xs.length / 2)] : 0);
console.log(`\n${name}: ${details.blocks.length} slides, ${file.length} bytes, ${Date.now() - t0} ms`);
console.log(`  editable text (SC-002): ${pct(editableChars, editableChars + pictureChars)}% of visible characters (${editableChars} as text, ${pictureChars} kept in pictures)`);
console.log(`  same line count (SC-003): ${pct(sameLines, compared)}% of ${compared} blocks compared`);
console.log(`  first-baseline offset: median ${median(dys).toFixed(1)} px, median ${(median(rel) * 100).toFixed(1)}% of line height, range ${dys.length ? dys[0].toFixed(1) : 0} … ${dys.length ? dys[dys.length - 1].toFixed(1) : 0} px`);
if (worst.length) {
  console.log("  differences:");
  for (const w of worst.slice(0, 15)) console.log(`    slide ${w.slide} "${w.text}": ${w.issue}`);
  if (worst.length > 15) console.log(`    … ${worst.length - 15} more`);
}
