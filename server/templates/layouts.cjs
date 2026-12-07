"use strict";
/**
 * A template's layout library (012-template-layouts, research R1–R3), read from its PowerPoint.
 *
 *   candidates(buffer)            → { slideCount, layoutCount, entries: Candidate[] }
 *   mergeNearIdentical(list)      → the list without near-duplicates (first kept, `merged` counted)
 *   capEntries(list)              → { entries (≤ 60, example slides first), leftOut }
 *   proposeEntries(list, runText) → library entries with names, purposes, kinds, visibility
 *   validateLayouts(edits, lib)   → { ok, library } | { ok: false, field }
 *   layoutsWarning(entries)       → [] | ["opening"] | ["content"] | both
 *   plainCopy(buffer)             → the file without its example text and slide photos
 *   derivedDeck(buffer, names)    → { buffer, pages }: one empty slide per unused layout appended
 *
 * A candidate's example text (`sample`, ≤ 120 characters) only feeds the AI proposal: it is never
 * stored in the library nor sent to people (FR-017). Arrangements describe areas, background and
 * decorations, never text.
 */
const crypto = require("node:crypto");
const { pptxParts } = require("../rich-deck.cjs");
const { slideLayout } = require("../pptx-layout.cjs");
const { readChart } = require("../pptx-chart.cjs");

const { slideEntries, masterLook, relPart, readRels, paragraphs, backgroundOf, decodeXml, placeholderFrame } = pptxParts;

let AdmZip;
const zipOf = (buffer) => {
  AdmZip = AdmZip || require("adm-zip");
  return new AdmZip(buffer);
};
const text = (zip, name) => {
  const e = name && zip.getEntry(name);
  return e ? e.getData().toString("utf8") : "";
};

/** Content kinds a layout suits (spec FR-003). */
const KINDS = ["opening", "agenda", "chapter", "statement", "text", "comparison", "figures", "timeline", "people", "closing", "other"];
/** Kinds that carry ordinary content (publish warning, FR-005 scenario 5). */
const CONTENT_KINDS = ["text", "comparison", "figures", "statement"];
const MAX_ENTRIES = 60;
const MAX_AREAS = 40;
const MAX_ARRANGEMENT = 2000;
const SAMPLE = 120;
const LIMITS = { name: 60, purpose: 300, reason: 200 };

const round = (v) => Math.round(Math.max(0, Math.min(100, Number(v) || 0)) * 10) / 10;
const layoutNameOf = (xml) => decodeXml((xml.match(/<p:cSld\b[^>]*\bname="([^"]*)"/) || [])[1] || "").trim();
/** "Title Only (Bright theme)" → "Bright". */
const themeOf = (name) => {
  const m = String(name).match(/\(\s*([^()]*?)\s+theme\s*\)/i);
  return m ? m[1].replace(/^\w/, (c) => c.toUpperCase()) : undefined;
};

/** One item of the slide reader as an area of the arrangement, or null (invisible, footer…). */
function areaOf(it, { decorative }) {
  if (it.x == null || !(it.w > 0) || !(it.h > 0)) return null;
  const ph = it.placeholder;
  if (ph && /^(dt|ftr|sldNum|hdr)$/.test(ph)) return null;
  const box = { x: round(it.x), y: round(it.y), w: round(it.w), h: round(it.h) };
  if (decorative) {
    // Layout and master parts: their placeholders are prompts, not drawn; the rest is decoration.
    if (ph) return null;
    if (it.kind === "shape" && !it.fill && !it.line) return null;
    return { kind: "decoration", ...box, ...(it.fill ? { fill: it.fill } : {}), ...(it.kind === "picture" ? { picture: true } : {}) };
  }
  if (ph === "title" || ph === "ctrTitle") return { kind: "title", ...box };
  if (ph === "pic" || it.kind === "picture") return { kind: "picture", ...box };
  if (ph === "chart" || ph === "tbl" || ph === "dgm" || it.kind === "chart" || it.table) return { kind: "figure", ...box };
  if (it.kind === "line" || it.kind === "curve") return { kind: "decoration", ...box };
  const hasText = Array.isArray(it.text) && it.text.some((p) => p && String(p.text || "").trim());
  if (hasText || ph) return { kind: "text", ...box };
  if (it.fill || it.line) return { kind: "decoration", ...box, ...(it.fill ? { fill: it.fill } : {}) };
  return null;
}

/**
 * Every placeholder of a layout or master part, even an empty one (the slide reader skips shapes
 * with no text, fill or line): `{ kind, placeholder, phIdx, x, y, w, h }` in % of the slide.
 */
function placeholdersOf(xml, dims) {
  const out = [];
  for (const m of String(xml).matchAll(/<p:(sp|pic|graphicFrame)\b[\s\S]*?<\/p:\1>/g)) {
    const block = m[0];
    const ph = (block.match(/<p:ph\b[^>]*>/) || [])[0];
    if (!ph) continue;
    const off = block.match(/<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"/);
    const ext = block.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    const placeholder = (ph.match(/\btype="(\w+)"/) || [])[1] || "body";
    const phIdx = (ph.match(/\bidx="(\d+)"/) || [])[1];
    const box = off && ext ? { x: (Number(off[1]) / dims.cx) * 100, y: (Number(off[2]) / dims.cy) * 100, w: (Number(ext[1]) / dims.cx) * 100, h: (Number(ext[2]) / dims.cy) * 100 } : {};
    out.push({ kind: "shape", placeholder, ...(phIdx ? { phIdx } : {}), text: [], ...box });
  }
  return out;
}

/** A layout part's areas: its placeholders (an unused layout's prompts are its arrangement). */
function layoutAreas(placeholders) {
  return placeholders.map((it) => areaOf(it, { decorative: false })).filter(Boolean);
}

/** The arrangement as text: background, areas and decorations in % of the slide; never text. */
function arrangementText({ background, areas, chart, pictureBackground }) {
  const n = (v) => Math.round(v);
  const where = (a) => `x${n(a.x)} y${n(a.y)} w${n(a.w)} h${n(a.h)}`;
  const lines = [`Background: ${pictureBackground ? "a picture (kept)" : background || "the template's background"}`];
  const counts = {};
  for (const a of areas.filter((a) => a.kind !== "decoration")) {
    counts[a.kind] = (counts[a.kind] || 0) + 1;
    const label = a.kind === "figure" && chart ? `figure (${chart} chart)` : a.kind;
    lines.push(`- ${label} ${counts[a.kind] > 1 ? counts[a.kind] : ""}`.trimEnd() + ` at ${where(a)}`);
  }
  const deco = areas.filter((a) => a.kind === "decoration");
  if (deco.length) {
    lines.push(`Decorations (${deco.length}):`);
    for (const d of deco.slice(0, 10)) lines.push(`- ${d.picture ? "picture" : "shape"} at ${where(d)}${d.fill ? ` ${d.fill}` : ""}`);
  }
  return lines.join("\n").slice(0, MAX_ARRANGEMENT);
}

/** The visible slides and the slideLayouts of a PowerPoint, as library candidates (R1). */
function candidates(buffer) {
  const zip = zipOf(buffer);
  const presXml = text(zip, "ppt/presentation.xml");
  const size = presXml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  const dims = size ? { cx: Number(size[1]), cy: Number(size[2]) } : { cx: 12192000, cy: 6858000 };
  const masters = new Map();
  const layoutPaths = zip
    .getEntries()
    .map((e) => e.entryName)
    .filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  const partItems = new Map();
  const itemsOf = (path, scheme) => {
    if (!path) return [];
    if (!partItems.has(path)) partItems.set(path, slideLayout(text(zip, path), dims, scheme));
    return partItems.get(path);
  };
  const decorationsOf = (paths, scheme) => paths.flatMap((p) => itemsOf(p, scheme).map((it) => areaOf(it, { decorative: true })).filter(Boolean));
  const placeholderCache = new Map();
  const phOf = (path) => {
    if (!path) return [];
    if (!placeholderCache.has(path)) placeholderCache.set(path, placeholdersOf(text(zip, path), dims));
    return placeholderCache.get(path);
  };
  const fullPicture = (areas) => areas.some((a) => a.picture && a.w >= 90 && a.h >= 90);

  const slides = slideEntries(zip);
  const used = new Set();
  const entries = [];
  for (const { entry, n, xml } of slides) {
    const layoutPath = relPart(zip, entry.entryName, "slideLayout");
    const masterPath = layoutPath && relPart(zip, layoutPath, "slideMaster");
    if (layoutPath) used.add(layoutPath);
    const theme = masterLook(zip, masterPath, masters);
    const scheme = theme ? theme.scheme : undefined;
    // Where a slide's placeholder sits when the slide does not say: its layout's, else master's.
    const parts = [phOf(layoutPath), phOf(masterPath)];
    const items = slideLayout(xml, dims, scheme).map((it) => (it.x == null && it.placeholder ? { ...it, ...(placeholderFrame(it, parts) || {}) } : it));
    const decorations = decorationsOf([masterPath, layoutPath].filter(Boolean), scheme);
    const own = items.map((it) => areaOf(it, { decorative: false })).filter(Boolean);
    const areas = [...own, ...decorations].filter(onSlide).slice(0, MAX_AREAS);
    // A chart's kind (doughnut, column…) from 011's reader, never its data.
    let chart;
    const chartItem = items.find((it) => it.kind === "chart" && it.chartRel);
    if (chartItem) {
      const rel = readRels(zip, entry.entryName)[chartItem.chartRel];
      const c = rel ? readChart(text(zip, rel.target), scheme || {}) : null;
      if (c && c.type) chart = c.type;
    }
    const background = backgroundOf(xml, scheme) || (layoutPath && backgroundOf(text(zip, layoutPath), scheme)) || (theme ? theme.background : undefined);
    const layoutName = layoutPath ? layoutNameOf(text(zip, layoutPath)) : "";
    const titleShape = (xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) || []).find((sp) => /<p:ph\b[^>]*type="(?:title|ctrTitle)"/.test(sp));
    entries.push({
      ref: `slide:${n}`,
      from: { slide: n },
      layoutName,
      ...(themeOf(layoutName) ? { theme: themeOf(layoutName) } : {}),
      ...(background ? { background } : {}),
      areas,
      arrangement: arrangementText({ background, areas, chart, pictureBackground: fullPicture(decorations) }),
      ...(chart ? { chart } : {}),
      title: titleShape ? paragraphs(titleShape).join(" ").slice(0, 80) : "",
      sample: paragraphs(xml).join(" · ").slice(0, SAMPLE),
    });
  }
  // Layouts no example slide uses: their placeholders are the arrangement.
  for (const path of layoutPaths.filter((p) => !used.has(p))) {
    const masterPath = relPart(zip, path, "slideMaster");
    const theme = masterLook(zip, masterPath, masters);
    const scheme = theme ? theme.scheme : undefined;
    const layoutXml = text(zip, path);
    const own = [...layoutAreas(phOf(path)), ...itemsOf(path, scheme).map((it) => areaOf(it, { decorative: true })).filter(Boolean)];
    const decorations = decorationsOf([masterPath].filter(Boolean), scheme);
    const areas = [...own, ...decorations].filter(onSlide).slice(0, MAX_AREAS);
    const name = layoutNameOf(layoutXml) || path.split("/").pop();
    const background = backgroundOf(layoutXml, scheme) || (theme ? theme.background : undefined);
    entries.push({
      ref: `layout:${name}`,
      from: { layout: name },
      layoutName: name,
      ...(themeOf(name) ? { theme: themeOf(name) } : {}),
      ...(background ? { background } : {}),
      areas,
      arrangement: arrangementText({ background, areas, pictureBackground: fullPicture(areas) }),
      title: "",
      sample: "",
    });
  }
  return { slideCount: slides.length, layoutCount: layoutPaths.length, entries };
}

/** Same layout name and the same content areas (rounded to 5%): one entry. */
/** An area at least partly on the slide (template notes beside the slide are not part of it). */
const onSlide = (a) => a.x < 99.5 && a.y < 99.5 && a.x + a.w > 0.5 && a.y + a.h > 0.5;

/**
 * Near-identical candidates: the same areas on the slide (5% grid), background, theme and chart.
 * The PowerPoint layout's own name is not compared: a template often keeps copies of a layout
 * ("Divider Photo 1" and "Divider Photo 1 cut sec") that differ only beside the slide.
 */
function mergeNearIdentical(list) {
  const seen = new Map();
  const out = [];
  for (const c of list) {
    const content = c.areas
      .filter((a) => a.kind !== "decoration")
      .map((a) => `${a.kind}:${[a.x, a.y, a.w, a.h].map((v) => Math.round(v / 5) * 5).join(",")}`)
      .sort()
      .join(";");
    const key = `${c.theme || ""}|${JSON.stringify(c.background ?? null)}|${c.chart || ""}|${content}`;
    if (seen.has(key)) {
      seen.get(key).merged = (seen.get(key).merged || 0) + 1;
      continue;
    }
    const kept = { ...c, merged: 0 };
    seen.set(key, kept);
    out.push(kept);
  }
  return out;
}

/** At most 60 entries: example slides first (file order), then unused layouts. */
function capEntries(list) {
  const ordered = [...list.filter((c) => "slide" in c.from), ...list.filter((c) => !("slide" in c.from))];
  return { entries: ordered.slice(0, MAX_ENTRIES), leftOut: Math.max(0, ordered.length - MAX_ENTRIES) };
}

const newId = () => `L${crypto.randomBytes(4).toString("hex")}`;
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
const fallbackName = (c) => clip("slide" in c.from ? `${c.layoutName || "Slide"} – slide ${c.from.slide}` : c.layoutName, LIMITS.name);

/** Unique names within a library (case-insensitive): "Name", "Name 2", … */
function uniqueNames(entries) {
  const used = new Set();
  for (const e of entries) {
    let name = e.name || "Layout";
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${clip(e.name, LIMITS.name - 3)} ${k}`;
    used.add(name.toLowerCase());
    e.name = name;
  }
  return entries;
}

function proposalPrompt(list) {
  const summary = (c) => {
    const kinds = {};
    for (const a of c.areas) kinds[a.kind] = (kinds[a.kind] || 0) + 1;
    const areas = Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(", ");
    return `- ref: ${c.ref} | layout: ${c.layoutName || "?"} | areas: ${areas || "none"}${c.chart ? ` | chart: ${c.chart}` : ""}${c.sample ? ` | example text: "${c.sample.replace(/"/g, "'")}"` : ""}`;
  };
  return `You are curating the slide layouts of a company's PowerPoint template into a layout library for an AI that writes presentations.
For each candidate below (an example slide of the template, or a layout no slide uses), propose:
- name: a short readable name (≤ 60 characters) describing the arrangement, e.g. "Timeline – 4 milestones", "Cover with photo", "Two columns"; keep a theme variant ("Bright", "Blue", "Dark") in the name when the layout name has one.
- purpose: one sentence (≤ 300 characters) on what slide it is for, e.g. "A schedule of 3–6 dated steps".
- kinds: the content it suits, from: ${KINDS.join(", ")}.
- hide: true when the candidate is not a slide layout people should use: instructions or guidance for the template's users ("Please note", "how to use"), colour or icon sheets, legal boilerplate; then give the reason (≤ 200 characters).
Never repeat the example text in the name or purpose.

Return ONLY a JSON array, one object per candidate, in the same order:
[{"ref": "...", "name": "...", "purpose": "...", "kinds": ["..."], "hide": false, "reason": ""}]

Candidates:
${list.map(summary).join("\n")}`;
}

/** Library entries for the candidates, named by the AI when it answers (R2), else by the file. */
async function proposeEntries(list, runText) {
  let answer = [];
  try {
    const raw = String((await runText(proposalPrompt(list))) || "").replace(/```json/gi, "```").replace(/```/g, "");
    const start = raw.indexOf("[");
    const end = raw.lastIndexOf("]");
    const parsed = start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : null;
    if (Array.isArray(parsed)) answer = parsed;
  } catch {
    answer = [];
  }
  const byRef = new Map(answer.filter((a) => a && typeof a.ref === "string").map((a) => [a.ref, a]));
  const entries = list.map((c) => {
    const a = byRef.get(c.ref) || {};
    const name = clip(a.name, LIMITS.name) || fallbackName(c);
    const kinds = [...new Set((Array.isArray(a.kinds) ? a.kinds : []).filter((k) => KINDS.includes(k)))];
    const hide = a.hide === true;
    return {
      id: newId(),
      name,
      purpose: clip(a.purpose, LIMITS.purpose),
      kinds,
      visible: !hide,
      ...(hide && a.reason ? { hiddenReason: clip(a.reason, LIMITS.reason) } : {}),
      from: c.from,
      ref: c.ref,
      ...(c.theme ? { theme: c.theme } : {}),
      areas: c.areas,
      arrangement: c.arrangement,
      ...(c.chart ? { chart: c.chart } : {}),
      preview: {},
    };
  });
  return uniqueNames(entries);
}

/**
 * An admin's edits of a library: `edits` lists every entry once, in the wanted order, with
 * id, name, purpose, kinds and visible; everything else comes from the current library.
 */
function validateLayouts(edits, library) {
  const current = (library && Array.isArray(library.entries) ? library.entries : []);
  const byId = new Map(current.map((e) => [e.id, e]));
  if (!Array.isArray(edits) || edits.length !== current.length) return { ok: false, field: "ids" };
  const ids = new Set();
  const names = new Set();
  const entries = [];
  for (const e of edits) {
    if (!e || typeof e !== "object" || !byId.has(e.id) || ids.has(e.id)) return { ok: false, field: "ids" };
    ids.add(e.id);
    const name = typeof e.name === "string" ? e.name.replace(/\s+/g, " ").trim() : "";
    if (!name || name.length > LIMITS.name || names.has(name.toLowerCase())) return { ok: false, field: "name" };
    names.add(name.toLowerCase());
    const base = byId.get(e.id);
    const purpose = e.purpose === undefined ? base.purpose : typeof e.purpose === "string" ? e.purpose.trim() : null;
    if (purpose === null || purpose.length > LIMITS.purpose) return { ok: false, field: "purpose" };
    if (!Array.isArray(e.kinds) || !e.kinds.every((k) => KINDS.includes(k))) return { ok: false, field: "kinds" };
    if (e.visible !== undefined && typeof e.visible !== "boolean") return { ok: false, field: "visible" };
    entries.push({ ...base, name, purpose, kinds: [...new Set(e.kinds)], visible: e.visible === undefined ? base.visible : e.visible });
  }
  return { ok: true, library: { ...library, entries } };
}

/** What a library lacks to open a deck and carry ordinary content (publish warning). */
function layoutsWarning(entries) {
  const visible = (entries || []).filter((e) => e && e.visible);
  const missing = [];
  if (!visible.some((e) => (e.kinds || []).includes("opening"))) missing.push("opening");
  if (!visible.some((e) => (e.kinds || []).some((k) => CONTENT_KINDS.includes(k)))) missing.push("content");
  return missing;
}

/** A light grey 1×1 PNG: the stand-in for the example slides' photos. */
const STANDIN_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPo6OgAAAQmAhK/xyZBAAAAAElFTkSuQmCC", "base64");

/**
 * The file as the previews regular users see (R3): every text run emptied (slides, layouts,
 * masters, diagrams, charts), photos on slides replaced by a grey stand-in, charts kept as shapes
 * with their labels blanked; layout and master pictures (logos, decorative backgrounds) kept.
 */
function plainCopy(buffer) {
  const zip = zipOf(buffer);
  const parts = zip.getEntries().map((e) => e.entryName);
  const emptyText = (xml) => xml.replace(/<a:t(\s[^>]*)?>[\s\S]*?<\/a:t>/g, "<a:t$1></a:t>");
  for (const name of parts.filter((n) => /^ppt\/(slides|slideLayouts|slideMasters|diagrams)\/[^/]+\.xml$/.test(n))) {
    let xml = text(zip, name);
    xml = emptyText(xml);
    if (/^ppt\/slides\//.test(name)) {
      // Photos on the slide: their relationships point to the stand-in.
      const embeds = new Set([...xml.matchAll(/<p:pic\b[\s\S]*?<\/p:pic>/g)].flatMap((m) => [...m[0].matchAll(/r:embed="([^"]+)"/g)].map((e) => e[1])));
      const relsName = name.replace(/slides\/([^/]+)$/, "slides/_rels/$1.rels");
      if (embeds.size && zip.getEntry(relsName)) {
        let rels = text(zip, relsName);
        for (const id of embeds) rels = rels.replace(new RegExp(`(<Relationship\\b[^>]*\\bId="${id}"[^>]*\\bTarget=")[^"]+(")`), "$1../media/ipx-standin.png$2").replace(new RegExp(`(<Relationship\\b[^>]*\\bTarget=")[^"]+("[^>]*\\bId="${id}")`), "$1../media/ipx-standin.png$2");
        zip.updateFile(relsName, Buffer.from(rels, "utf8"));
      }
    }
    zip.updateFile(name, Buffer.from(xml, "utf8"));
  }
  // Charts keep their shapes (slices, bars: the arrangement) but lose their sample labels:
  // category and series names, titles and any text run.
  for (const name of parts.filter((n) => /^ppt\/charts\/[^/]+\.xml$/.test(n))) {
    const xml = emptyText(text(zip, name)).replace(/(<c:strCache>[\s\S]*?<\/c:strCache>)/g, (cache) => cache.replace(/<c:v>[\s\S]*?<\/c:v>/g, "<c:v></c:v>"));
    zip.updateFile(name, Buffer.from(xml, "utf8"));
  }
  if (!zip.getEntry("ppt/media/ipx-standin.png")) zip.addFile("ppt/media/ipx-standin.png", STANDIN_PNG);
  const types = text(zip, "[Content_Types].xml");
  if (types && !/Extension="png"/i.test(types)) zip.updateFile("[Content_Types].xml", Buffer.from(types.replace("<Types ", '<Types ').replace(/(<Types\b[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>'), "utf8"));
  return zip.toBuffer();
}

const EMPTY_SLIDE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/**
 * The file with one empty slide appended per unused layout (named), so the renderer draws every
 * candidate. `pages` maps each candidate ref ("slide:n", "layout:Name") to its page (1-based).
 */
function derivedDeck(buffer, unusedNames) {
  const zip = zipOf(buffer);
  const pages = {};
  const visible = slideEntries(zip);
  visible.forEach(({ n }, i) => {
    pages[`slide:${n}`] = i + 1;
  });
  const layoutPaths = zip.getEntries().map((e) => e.entryName).filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n));
  const byName = new Map(layoutPaths.map((p) => [layoutNameOf(text(zip, p)), p]));
  let pres = text(zip, "ppt/presentation.xml");
  let presRels = text(zip, "ppt/_rels/presentation.xml.rels");
  let types = text(zip, "[Content_Types].xml");
  let slideNo = Math.max(0, ...zip.getEntries().map((e) => (e.entryName.match(/^ppt\/slides\/slide(\d+)\.xml$/) || [])[1]).filter(Boolean).map(Number));
  let sldId = Math.max(255, ...[...pres.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1])));
  let page = visible.length;
  const added = [];
  for (const name of unusedNames) {
    const layoutPath = byName.get(name);
    if (!layoutPath) continue;
    slideNo += 1;
    sldId += 1;
    page += 1;
    const rid = `rIdIpx${slideNo}`;
    zip.addFile(`ppt/slides/slide${slideNo}.xml`, Buffer.from(EMPTY_SLIDE, "utf8"));
    zip.addFile(`ppt/slides/_rels/slide${slideNo}.xml.rels`, Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/${layoutPath.split("/").pop()}"/></Relationships>`, "utf8"));
    presRels = presRels.replace("</Relationships>", `<Relationship Id="${rid}" Type="${REL}/slide" Target="slides/slide${slideNo}.xml"/></Relationships>`);
    added.push(`<p:sldId id="${sldId}" r:id="${rid}"/>`);
    if (types && !types.includes(`/ppt/slides/slide${slideNo}.xml`)) {
      types = types.replace("</Types>", `<Override PartName="/ppt/slides/slide${slideNo}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);
    }
    pages[`layout:${name}`] = page;
  }
  if (added.length) {
    pres = /<p:sldIdLst\s*\/>/.test(pres) ? pres.replace(/<p:sldIdLst\s*\/>/, `<p:sldIdLst>${added.join("")}</p:sldIdLst>`) : /<\/p:sldIdLst>/.test(pres) ? pres.replace("</p:sldIdLst>", `${added.join("")}</p:sldIdLst>`) : pres.replace(/(<p:sldMasterIdLst>[\s\S]*?<\/p:sldMasterIdLst>)/, `$1<p:sldIdLst>${added.join("")}</p:sldIdLst>`);
    zip.updateFile("ppt/presentation.xml", Buffer.from(pres, "utf8"));
    zip.updateFile("ppt/_rels/presentation.xml.rels", Buffer.from(presRels, "utf8"));
    if (types) zip.updateFile("[Content_Types].xml", Buffer.from(types, "utf8"));
  }
  return { buffer: zip.toBuffer(), pages };
}

/* ------------------------------------------------------------------------------------------ */
/* Pictures (R3): the two files rendered by the slide renderer (LibreOffice, 007) in one run,  */
/* then drawn page by page with pdf.js in a headless page.                                     */

const PREVIEW_WIDTH = 1280;
const JPEG_QUALITY = 0.85;

/** In the page: every page of a PDF (base64) as a JPEG (base64), `width` px wide. */
/* istanbul ignore next */
async function drawPdfInPage(pdfBase64, width, quality) {
  const pdfjs = await import("/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
  const bytes = Uint8Array.from(atob(pdfBase64), (c) => c.charCodeAt(0));
  const task = pdfjs.getDocument({ data: bytes });
  const doc = await task.promise;
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: "#ffffff" }).promise;
    out.push(canvas.toDataURL("image/jpeg", quality).split(",")[1]);
    page.cleanup();
  }
  await task.destroy();
  return out;
}

/** Draw PDFs to JPEG pages in one headless page; pdf.js is served from node_modules (R3). */
async function drawPdfs(pdfs, { browserPath } = {}) {
  const fs = require("node:fs");
  const path = require("node:path");
  const puppeteer = require("puppeteer-core");
  const { findBrowser } = require("../pptx-export.cjs");
  const dir = path.dirname(require.resolve("pdfjs-dist/package.json"));
  const files = {
    "/": { type: "text/html", body: "<!doctype html><title>pages</title>" },
    "/pdf.mjs": { type: "text/javascript", body: fs.readFileSync(path.join(dir, "build", "pdf.min.mjs")) },
    "/pdf.worker.mjs": { type: "text/javascript", body: fs.readFileSync(path.join(dir, "build", "pdf.worker.min.mjs")) },
  };
  const browser = await puppeteer.launch({ executablePath: browserPath || findBrowser(), headless: true, protocolTimeout: 180000 });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = new URL(req.url());
      const file = url.host === "ipx.pages" ? files[url.pathname] : null;
      if (file) req.respond({ status: 200, contentType: file.type, body: file.body });
      else req.abort();
    });
    await page.goto("http://ipx.pages/", { waitUntil: "load" });
    const out = [];
    for (const pdf of pdfs) out.push(pdf ? (await page.evaluate(drawPdfInPage, pdf.toString("base64"), PREVIEW_WIDTH, JPEG_QUALITY)).map((b) => Buffer.from(b, "base64")) : null);
    return out;
  } finally {
    const proc = browser.process();
    await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    if (proc && proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
  }
}

/**
 * The previews of a library: the derived file (example slides plus one slide per unused layout)
 * as it is ("full", for admins) and its plain copy ("plain", for everyone), one JPEG per page.
 * Null when there is no renderer or anything fails: the app then draws previews from the areas.
 */
async function renderPreviews({ derived, plain }, { renderer, signal, draw = drawPdfs } = {}) {
  if (!renderer || typeof renderer.available !== "function" || !renderer.available()) return null;
  try {
    const [pdfFull, pdfPlain] = await renderer.toPdfs([derived, plain], { signal });
    if (!pdfFull) return null;
    const [full, light] = await draw([pdfFull, pdfPlain]);
    if (!full || !full.length) return null;
    return full.map((f, i) => ({ full: f, plain: light && light[i] ? light[i] : null }));
  } catch {
    return null;
  }
}

module.exports = {
  KINDS,
  CONTENT_KINDS,
  MAX_ENTRIES,
  candidates,
  mergeNearIdentical,
  capEntries,
  proposeEntries,
  validateLayouts,
  layoutsWarning,
  plainCopy,
  derivedDeck,
  arrangementText,
  renderPreviews,
  drawPdfs,
};
