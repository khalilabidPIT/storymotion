/**
 * Read a template's look from a PowerPoint, without AI (005-admin-templates, research R2).
 *
 *   readPptx(buffer, { fileName }) → {
 *     look: { name, context, palette, fonts, substitutes },
 *     analysis: { sourceKind: "pptx", guessed, notes, slideCount },
 *     layoutDigest,            // text description of the layouts and master, for the AI
 *     outlines,                // up to 15 slides' text, for the AI
 *     coverImage?: { bytes, mediaType },   // docProps/thumbnail.jpeg
 *     logo?: { bytes, mediaType },         // a master / layout picture, or one on half the slides
 *   }
 *
 * Refusals (TemplateInvalid): protected_or_legacy (OLE header: password-protected or a
 * pre-2007 file), unreadable (not a ZIP / damaged), not_a_presentation (no
 * ppt/presentation.xml), no_slides.
 */
const path = require("node:path");
const { pptxParts, deckLook } = require("../rich-deck.cjs");
const { slideLayout, layoutText } = require("../pptx-layout.cjs");
const { pickFont } = require("./fonts.cjs");
const { TemplateInvalid } = require("./errors.cjs");

let AdmZip = null;
try {
  AdmZip = require("adm-zip");
} catch {
  /* reading PowerPoint files needs adm-zip */
}

const { slideEntries, masterLook, relPart, readRels, paragraphs, backgroundOf, decodeXml, IMAGE_TYPES } = pptxParts;

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);
const MAX_OUTLINES = 15;
const MAX_DIGEST = 12000;
const MAX_LOGO_BYTES = 500 * 1024;
const DEFAULT_PALETTE = { bg: "#ffffff", fg: "#1a1a1a", accent: "#1b6fe0", accent2: "#7b3fd4" };
/** File titles PowerPoint writes by itself: not a real name. */
const GENERIC_TITLES = /^(powerpoint presentation|presentation\d*|présentation powerpoint|untitled|diapositive \d+|slide \d+)$/i;

const hex = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);

/** "Q3 review (final).pptx" → "Q3 review (final)". */
const nameFromFile = (fileName) => path.basename(String(fileName || "Template")).replace(/\.(pptx|potx|html?)$/i, "").replace(/[_]+/g, " ").trim().slice(0, 60) || "Template";

function openZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) throw new TemplateInvalid("unreadable", "The file is empty or damaged.");
  if (buffer.subarray(0, 4).equals(OLE)) {
    throw new TemplateInvalid("protected_or_legacy", "This PowerPoint is password-protected or in the old .ppt format. Save it as an unprotected .pptx and try again.");
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new TemplateInvalid("unreadable", "This file can't be read as a PowerPoint.");
  if (!AdmZip) throw new TemplateInvalid("unreadable", "PowerPoint reading is not available on this server.");
  let zip;
  try {
    zip = new AdmZip(buffer);
    zip.getEntries();
  } catch {
    throw new TemplateInvalid("unreadable", "This PowerPoint is damaged and can't be read.");
  }
  if (!zip.getEntry("ppt/presentation.xml")) throw new TemplateInvalid("not_a_presentation", "This file is not a PowerPoint presentation.");
  return zip;
}

const text = (zip, name) => {
  const e = zip.getEntry(name);
  return e ? e.getData().toString("utf8") : "";
};

/**
 * Classification / sensitivity stamps ("SEC1", "C2 - Internal", "Confidential" …), matched on a
 * picture's name and alt text: never a logo.
 */
const STAMP = /^\s*(?:SEC\s*\d\w?|C\d)\b|classif|sensitiv|confidential|internal\s+use|restricted/i;

/**
 * Picture targets (zip paths) drawn in a part, with their size as a share of the slide. Hidden
 * pictures and classification stamps are left out, and so is a row of 3+ same-size pictures
 * (social or section icons), which is never a logo.
 */
function pictures(zip, partPath, xml, slideArea) {
  const rels = readRels(zip, partPath);
  const found = [];
  for (const block of xml.match(/<p:pic\b[\s\S]*?<\/p:pic>/g) || []) {
    const nv = (block.match(/<p:cNvPr\b[^>]*>/) || [""])[0];
    if (/\bhidden="(?:1|true)"/.test(nv)) continue;
    const label = decodeXml([(nv.match(/\bname="([^"]*)"/) || [])[1], (nv.match(/\bdescr="([^"]*)"/) || [])[1]].filter(Boolean).join(" "));
    if (STAMP.test(label)) continue;
    const embed = (block.match(/<a:blip\b[^>]*r:embed="([^"]+)"/) || [])[1];
    const rel = embed && rels[embed];
    if (!rel || !/\/media\//.test(rel.target)) continue;
    const ext = block.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    const cx = ext ? Number(ext[1]) : 0;
    const cy = ext ? Number(ext[2]) : 0;
    found.push({ target: rel.target, share: ext ? (cx * cy) / slideArea : 1, cx, cy });
  }
  const near = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.1;
  const sameSize = (p) => found.filter((q) => near(q.cx, p.cx) && near(q.cy, p.cy)).length;
  return found.filter((p) => !p.cx || sameSize(p) < 3).map(({ target, share }) => ({ target, share }));
}

function pictureFile(zip, target) {
  const mediaType = IMAGE_TYPES[(target.split(".").pop() || "").toLowerCase()];
  const entry = zip.getEntry(target);
  if (!mediaType || mediaType === "image/gif" || !entry) return null;
  const bytes = entry.getData();
  return bytes.length && bytes.length <= MAX_LOGO_BYTES ? { bytes, mediaType } : null;
}

/** A layout or master as a few lines: its name, background and shapes in % of the slide. */
function digestPart(name, xml, dims, scheme) {
  const items = slideLayout(xml, dims, scheme);
  const bg = backgroundOf(xml, scheme);
  const body = layoutText(items, 40).replace(/^LAYOUT OF THE ORIGINAL SLIDE[^\n]*\n?/, "");
  return [`## ${name}${bg ? ` (background ${bg})` : ""}`, body || "- (no shapes of its own)"].join("\n");
}

function readPptx(buffer, { fileName } = {}) {
  const zip = openZip(buffer);
  const entries = slideEntries(zip);
  if (entries.length === 0) throw new TemplateInvalid("no_slides", "This PowerPoint has no slides.");

  const presXml = text(zip, "ppt/presentation.xml");
  const size = presXml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  const dims = size ? { cx: Number(size[1]), cy: Number(size[2]) } : { cx: 12192000, cy: 6858000 };
  const slideArea = dims.cx * dims.cy;
  const masters = new Map();
  const guessed = [];
  const notes = [];

  // Per slide: its master's theme and its background (slide, else layout, else master).
  const slides = entries.map(({ entry, n, xml }) => {
    const layoutPath = relPart(zip, entry.entryName, "slideLayout");
    const masterPath = layoutPath && relPart(zip, layoutPath, "slideMaster");
    const theme = masterLook(zip, masterPath, masters);
    const scheme = theme ? theme.scheme : undefined;
    const background = backgroundOf(xml, scheme) || (layoutPath && backgroundOf(text(zip, layoutPath), scheme)) || (theme ? theme.background : undefined);
    const titleShape = (xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) || []).find((sp) => /<p:ph\b[^>]*type="(?:title|ctrTitle)"/.test(sp));
    const lines = paragraphs(xml);
    return { n, entry, xml, layoutPath, masterPath, theme, background, title: titleShape ? paragraphs(titleShape).join(" ") : lines[0] || "", lines };
  });

  // Palette and fonts from the theme (research R2).
  const themed = slides.find((s) => s.theme);
  const hasColours = themed && Object.keys(themed.theme.scheme || {}).length > 0;
  let palette = DEFAULT_PALETTE;
  if (hasColours) {
    const look = deckLook(slides.map((s) => ({ theme: s.theme, background: s.background })));
    const p = look && look.palette;
    if (p && hex(p.bg) && hex(p.fg) && hex(p.accent) && hex(p.accent2)) palette = { bg: hex(p.bg), fg: hex(p.fg), accent: hex(p.accent), accent2: hex(p.accent2) };
    else guessed.push("palette");
  } else {
    guessed.push("palette");
    notes.push("No theme colours were found in this file: default colours are used.");
  }
  const themeFonts = (themed && themed.theme.fonts) || {};
  const fonts = {};
  const substitutes = {};
  if (!themeFonts.display && !themeFonts.body) {
    guessed.push("fonts");
    notes.push("No theme fonts were found in this file: a default font is used.");
  }
  for (const [kind, original] of [["display", themeFonts.display || themeFonts.body], ["body", themeFonts.body || themeFonts.display]]) {
    const pick = pickFont(original, { kind });
    fonts[kind] = pick.font;
    if (pick.substitutedFrom) substitutes[kind] = pick.substitutedFrom;
  }
  fonts.mono = pickFont(null, { kind: "mono" }).font;

  // The name: the file's title, else its file name.
  const core = text(zip, "docProps/core.xml");
  const title = decodeXml((core.match(/<dc:title>([\s\S]*?)<\/dc:title>/) || [])[1] || "").trim();
  let name;
  if (title && !GENERIC_TITLES.test(title)) name = title.slice(0, 60);
  else {
    name = nameFromFile(fileName);
    guessed.push("name");
  }
  guessed.push("context");

  // Layout digest: every layout the slides use, then the masters.
  const parts = [];
  const seen = new Set();
  for (const s of slides) {
    for (const p of [s.layoutPath, s.masterPath]) {
      if (!p || seen.has(p)) continue;
      seen.add(p);
      const xml = text(zip, p);
      const label = (xml.match(/<p:cSld\b[^>]*\bname="([^"]*)"/) || [])[1];
      const kind = p.includes("slideMaster") ? "Slide master" : "Layout";
      parts.push(digestPart(`${kind}${label ? ` "${decodeXml(label)}"` : ""} (used by slide ${s.n})`, xml, dims, s.theme && s.theme.scheme));
    }
  }
  let layoutDigest = parts.join("\n\n");
  if (layoutDigest.length > MAX_DIGEST) layoutDigest = `${layoutDigest.slice(0, MAX_DIGEST)}\n… (more layouts left out)`;

  const outlines = slides.slice(0, MAX_OUTLINES).map((s) => {
    const body = s.lines.filter((l) => l !== s.title).slice(0, 8);
    return [`Slide ${s.n}: ${s.title || "(no title)"}`, ...body.map((l) => `- ${l.slice(0, 160)}`)].join("\n");
  });

  // Cover image: PowerPoint writes docProps/thumbnail.jpeg by default.
  const thumb = zip.getEntry("docProps/thumbnail.jpeg");
  const coverImage = thumb ? { bytes: thumb.getData(), mediaType: "image/jpeg" } : null;

  // Logo: a small picture on a master or layout, else one repeated on half the slides.
  let logo = null;
  for (const p of [...seen].sort((a, b) => (a.includes("slideMaster") ? -1 : 0) - (b.includes("slideMaster") ? -1 : 0))) {
    const candidates = pictures(zip, p, text(zip, p), slideArea).filter((x) => x.share < 0.2);
    for (const c of candidates) {
      logo = pictureFile(zip, c.target);
      if (logo) break;
    }
    if (logo) break;
  }
  if (!logo && slides.length >= 2) {
    const counts = new Map();
    for (const s of slides) {
      for (const t of new Set(pictures(zip, s.entry.entryName, s.xml, slideArea).filter((x) => x.share < 0.2).map((x) => x.target))) counts.set(t, (counts.get(t) || 0) + 1);
    }
    const repeated = [...counts].filter(([, c]) => c >= Math.ceil(slides.length / 2)).sort((a, b) => b[1] - a[1]);
    for (const [target] of repeated) {
      logo = pictureFile(zip, target);
      if (logo) break;
    }
  }

  return {
    look: { name, context: "mixed", palette, fonts, substitutes },
    analysis: { sourceKind: "pptx", guessed, notes, slideCount: slides.length },
    layoutDigest,
    outlines,
    ...(coverImage ? { coverImage } : {}),
    ...(logo ? { logo } : {}),
  };
}

module.exports = { readPptx, nameFromFile, DEFAULT_PALETTE };
