"use strict";
/**
 * Artwork drawn with PowerPoint shapes (009-faithful-futuristic-import, research R3).
 *
 * Icons, logos and drawings made of shapes (freeforms, gradient / pattern / picture fills,
 * small groups of shapes without text) cannot be read from the file as pictures. They are
 * kept as the original artwork instead: the "artwork copy" of the deck keeps, on every visible
 * slide, only those shapes (their text emptied, no background, no layout or master graphics).
 * LibreOffice draws it in the same run as the slides; the browser draws its pages on a
 * transparent background and cuts each box out, so the cut-outs carry no card and no label.
 *
 *   artworkShapes(slideXml, size) → { boxes: [{ x, y, w, h }], xml }   one slide (% of the slide)
 *   artworkCopy(buffer, outline?) → { light, dark, pages, boxes: [{ n, page, id, x, y, w, h }] } | null
 *
 * n is the slide's position in the outline (extractPptx order), page its page in the copy's PDF
 * (one page per visible slide). Nothing is kept beyond the call; nothing is logged.
 */
const { children, frame, rotated } = require("./pptx-layout.cjs");

let AdmZip = null;
try { AdmZip = require("adm-zip"); } catch (_) { /* no artwork copy without adm-zip */ }

/** A group no bigger than this share of the slide, holding ≥ GROUP_MIN shapes and no text, is one drawing. */
const GROUP_MAX_SHARE = 0.15;
const GROUP_MIN = 3;
/** A single shape bigger than this is a background or a band, not artwork. */
const SHAPE_MAX_SHARE = 0.4;
/** Boxes thinner than this (% of the slide) are hairlines, not artwork. */
const MIN_SIDE = 0.3;
/** Caps (data-model "Artwork cut-out"). */
const MAX_PER_SLIDE = 40;
const MAX_PER_DECK = 400;
/** Boxes closer than this (% of the slide) are one drawing (an icon made of loose pieces). */
const MERGE_GAP = 0.4;

/** A 1×1 transparent PNG: the copy's stand-in for every picture and video. */
const PIXEL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const hasText = (xml) => /<a:t>[^<]*\S[^<]*<\/a:t>/.test(xml);
const groupHead = (xml) => (xml.match(/^<p:grpSp\b[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/) || [""])[0];
const emptyText = (xml) => xml.replace(/<a:t>[^<]*<\/a:t>/g, "<a:t></a:t>");

/** The slide box of a frame under the group transform xf, in % of the slide. */
function boxOf(f, xf, size) {
  if (!f) return null;
  const pct = (v, total) => Math.round((v / total) * 10000) / 100;
  return {
    x: pct(f.x * xf.sx + xf.tx, size.cx), y: pct(f.y * xf.sy + xf.ty, size.cy),
    w: pct(f.w * xf.sx, size.cx), h: pct(f.h * xf.sy, size.cy),
  };
}

/** A gradient or pattern shape bigger than this is a card or a panel (drawn with CSS), not artwork. */
const FILL_MAX_SHARE = 0.03;
/** Plain shapes (circles, arcs, small boxes) this small and without text are pieces of an icon. */
const PIECE_MAX_SHARE = 0.015;
/** A plain shape at least this many times longer than it is wide is an accent bar, not an icon piece. */
const ACCENT_BAR_RATIO = 6;

/**
 * Why a single shape is artwork (no text, not a placeholder): a freeform; a small gradient or
 * pattern shape; or a small plain shape (an icon drawn with circles and arcs). Picture-filled
 * shapes are pictures already (extractPptx).
 */
function shapeIsArtwork(el, box) {
  if (el.tag !== "sp" || /<p:ph\b/.test(el.xml) || hasText(el.xml)) return false;
  if (!box || box.w < MIN_SIDE || box.h < MIN_SIDE) return false;
  const share = (box.w * box.h) / 10000;
  const spPr = (el.xml.match(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/) || [""])[0];
  if (/<a:blipFill\b/.test(spPr)) return false;
  if (/<a:custGeom>/.test(spPr)) return share <= SHAPE_MAX_SHARE;
  if (/<a:(gradFill|pattFill)\b/.test(spPr)) return share <= FILL_MAX_SHARE;
  // A plain shape that draws something (a fill or an outline, its own or from its style).
  const draws = /<a:solidFill>/.test(spPr) || /<a:ln\b[^>]*>(?![\s\S]*?<a:noFill\/>[\s\S]*?<\/a:ln>)/.test(spPr) || /<p:style>/.test(el.xml);
  // A long thin plain bar (a card's coloured edge, an accent stripe) is a shape whose colour is
  // content, listed with its fill: not a piece of an icon. Measured on the 16:9 slide.
  const long = Math.max(box.w * 16, box.h * 9) / Math.max(0.01, Math.min(box.w * 16, box.h * 9));
  if (long >= ACCENT_BAR_RATIO) return false;
  return draws && share <= PIECE_MAX_SHARE;
}

/** Why a group is one drawing: small, ≥ 3 shapes, no text and no stored picture. */
function groupIsArtwork(el, box) {
  if (!box || hasText(el.xml) || /<p:pic\b/.test(el.xml)) return false;
  const shapes = (el.xml.match(/<p:(sp|cxnSp)\b/g) || []).length;
  return shapes >= GROUP_MIN && (box.w * box.h) / 10000 <= GROUP_MAX_SHARE && box.w >= MIN_SIDE && box.h >= MIN_SIDE;
}

/**
 * Walk a shape tree: the artwork elements (kept as they are, text emptied) and their boxes.
 * A group that is not one drawing keeps its frame and only its artwork children.
 */
function walk(xmlPart, xf, size, out, texts = []) {
  let kept = "";
  for (const el of children(xmlPart)) {
    if (el.tag === "grpSp") {
      const head = groupHead(el.xml);
      const grpPr = (el.xml.match(/<p:grpSpPr>[\s\S]*?<\/p:grpSpPr>/) || [""])[0];
      const g = frame(grpPr);
      const box = boxOf(g, xf, size);
      if (groupIsArtwork(el, box)) {
        out.push(box);
        kept += el.xml;
        continue;
      }
      if (!head || !g || !g.ch || !g.ch.w || !g.ch.h) continue;
      const sx = g.w / g.ch.w, sy = g.h / g.ch.h;
      const inner = walk(el.xml.slice(head.length), { sx: xf.sx * sx, sy: xf.sy * sy, tx: xf.sx * (g.x - g.ch.x * sx) + xf.tx, ty: xf.sy * (g.y - g.ch.y * sy) + xf.ty }, size, out, texts);
      if (inner) kept += `${head}${inner}</p:grpSp>`;
      continue;
    }
    const spPr = (el.xml.match(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/) || [""])[0];
    const box = boxOf(rotated(frame(spPr)), xf, size);
    if (box && el.tag === "sp" && hasText(el.xml)) texts.push(box);
    if (shapeIsArtwork(el, box)) {
      out.push(box);
      kept += emptyText(el.xml);
    }
  }
  return kept;
}

/** Boxes that touch or overlap become one (an icon made of loose pieces is one cut-out). */
function mergeBoxes(boxes) {
  let list = boxes.map((b) => ({ ...b }));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const apart = a.x > b.x + b.w + MERGE_GAP || b.x > a.x + a.w + MERGE_GAP || a.y > b.y + b.h + MERGE_GAP || b.y > a.y + a.h + MERGE_GAP;
        if (apart) continue;
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        const u = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        // Pieces of one drawing are close together: a union over this size joins separate things.
        if ((u.w * u.h) / 10000 > GROUP_MAX_SHARE) continue;
        list = [...list.slice(0, i), u, ...list.slice(i + 1, j), ...list.slice(j + 1)];
        changed = true;
        break outer;
      }
    }
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  return list.map((b) => ({ x: r2(Math.max(0, b.x)), y: r2(Math.max(0, b.y)), w: r2(Math.min(100 - Math.max(0, b.x), b.w)), h: r2(Math.min(100 - Math.max(0, b.y), b.h)) }));
}

/**
 * A plain shape with a text label laid over it (a "P1" pill, a "NOW" chip, a numbered circle
 * whose label is a separate text box) is a badge: its colour is content and the layout lists it
 * with its fill. It is not artwork, even when it is as small as an icon piece.
 */
function isBadge(b, texts) {
  return texts.some((t) => {
    const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
    return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h && t.w <= b.w * 1.5 + 0.6 && t.h <= b.h * 1.5 + 0.6;
  });
}

/** One slide: its artwork boxes (merged, largest first, capped) and the shape tree that keeps only them. */
function artworkShapes(slideXml, size) {
  const tree = (slideXml.match(/<p:spTree>[\s\S]*<\/p:spTree>/) || [])[0];
  if (!tree || !size || !size.cx || !size.cy) return { boxes: [], xml: "" };
  const head = (tree.match(/^<p:spTree>[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/) || ["<p:spTree>"])[0];
  const found = [];
  const texts = [];
  const kept = walk(tree.slice(head.length), { sx: 1, sy: 1, tx: 0, ty: 0 }, size, found, texts);
  const boxes = mergeBoxes(found).filter((b) => !isBadge(b, texts)).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_PER_SLIDE);
  return { boxes, xml: `${head}${kept}</p:spTree>` };
}

/**
 * Corner marks: the brand logo and badges (a security classification "SEC 1") in a corner of
 * the slide, from the slide itself, its layout or its master. Too small to be figures and, on
 * the master, not on the slide at all, they were lost; they are cut out like artwork instead.
 * A mark is small, carries no text and sits in a corner band (% of the slide).
 */
const MARK_MAX_W = 8;
const MARK_MAX_H = 12;
const MARK_BAND_X = 20;
const MARK_BAND_Y = 16;

function isCornerMark(b) {
  if (!b || b.w < MIN_SIDE || b.h < MIN_SIDE || b.w > MARK_MAX_W || b.h > MARK_MAX_H) return false;
  const top = b.y + b.h <= MARK_BAND_Y, bottom = b.y >= 100 - MARK_BAND_Y;
  const left = b.x + b.w <= MARK_BAND_X, right = b.x >= 100 - MARK_BAND_X;
  return (top || bottom) && (left || right);
}

const isHidden = (xml) => /\bhidden="(?:1|true)"/.test((xml.match(/<p:cNvPr\b[^>]*>/) || [""])[0]);
const isPlaceholder = (xml) => /<p:ph\b/.test((xml.match(/<p:nvPr\b[\s\S]*?<\/p:nvPr>|<p:nvPr\/>/) || [""])[0]);

/**
 * Walk a shape tree for corner marks: kept XML (groups keep their frame) and boxes.
 * `pictures` only: the slide's own drawn marks are artwork already (walk); its pictures are not.
 */
function walkMarks(xmlPart, xf, size, out, picturesOnly, isPhoto) {
  let kept = "";
  for (const el of children(xmlPart)) {
    if (isHidden(el.xml) || isPlaceholder(el.xml)) continue;
    if (el.tag === "grpSp") {
      const head = groupHead(el.xml);
      const grpPr = (el.xml.match(/<p:grpSpPr>[\s\S]*?<\/p:grpSpPr>/) || [""])[0];
      const g = frame(grpPr);
      const box = boxOf(g, xf, size);
      if (!picturesOnly && isCornerMark(box) && !hasText(el.xml)) {
        out.push(box);
        kept += el.xml;
        continue;
      }
      if (!head || !g || !g.ch || !g.ch.w || !g.ch.h) continue;
      const sx = g.w / g.ch.w, sy = g.h / g.ch.h;
      const inner = walkMarks(el.xml.slice(head.length), { sx: xf.sx * sx, sy: xf.sy * sy, tx: xf.sx * (g.x - g.ch.x * sx) + xf.tx, ty: xf.sy * (g.y - g.ch.y * sy) + xf.ty }, size, out, picturesOnly, isPhoto);
      if (inner) kept += `${head}${inner}</p:grpSp>`;
      continue;
    }
    if ((el.tag !== "sp" && el.tag !== "pic") || hasText(el.xml)) continue;
    const spPr = (el.xml.match(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/) || [""])[0];
    const box = boxOf(rotated(frame(spPr)), xf, size);
    if (!isCornerMark(box)) continue;
    const picture = el.tag === "pic" || /<a:blipFill\b/.test(el.xml);
    if (picturesOnly ? !picture : !picture && !shapeIsArtwork(el, box)) continue;
    if (picture && isPhoto(el.xml)) continue; // a portrait in a corner is a photo, not a mark
    out.push(box);
    kept += el.xml;
  }
  return kept;
}

/** More marks than this in one part are a gallery (portraits, a logo wall), not marks. */
const MARKS_PER_PART = 3;

/**
 * One part's corner marks: { boxes, xml } (xml: the marks' elements, as the part has them).
 * `isPhoto(elementXml)` tells a photo (JPEG) apart from a logo or badge.
 */
function cornerMarks(partXml, size, picturesOnly = false, isPhoto = () => false) {
  const tree = (partXml.match(/<p:spTree>[\s\S]*<\/p:spTree>/) || [])[0];
  if (!tree || !size || !size.cx || !size.cy) return { boxes: [], xml: "" };
  const head = (tree.match(/^<p:spTree>[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/) || ["<p:spTree>"])[0];
  const boxes = [];
  const xml = walkMarks(tree.slice(head.length), { sx: 1, sy: 1, tx: 0, ty: 0 }, size, boxes, picturesOnly, isPhoto);
  return boxes.length > MARKS_PER_PART ? { boxes: [], xml: "" } : { boxes, xml };
}

/** The raw <Relationship> elements of a part, by id (targets as the part writes them). */
function rawRels(zip, partPath) {
  const e = zip.getEntry(partPath.replace(/([^/]+)$/, "_rels/$1.rels"));
  const out = {};
  if (!e) return out;
  for (const m of e.getData().toString("utf8").matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
    if (id) out[id] = m[0];
  }
  return out;
}

/**
 * The corner marks a slide shows: its own small pictures in a corner, then its layout's and
 * master's marks (unless the slide or layout hides master graphics: showMasterSp="0").
 * Returns { boxes, parts: [{ part, xml }] } (boxes merged, in % of the slide).
 */
function slideMarks(zip, slidePath, slideXml, size) {
  const { relPart, readRels } = require("./rich-deck.cjs").pptxParts;
  const photoIn = (part) => {
    const rels = readRels(zip, part);
    return (xml) => {
      const rid = (xml.match(/<a:blip\b[^>]*r:embed="([^"]+)"/) || [])[1];
      return !!(rid && rels[rid] && /\.jpe?g$/i.test(rels[rid].target));
    };
  };
  const parts = [];
  const own = cornerMarks(slideXml, size, true, photoIn(slidePath));
  if (own.xml) parts.push({ part: slidePath, xml: own.xml, boxes: own.boxes });
  const shows = (xml, tag) => !new RegExp(`<p:${tag}\\b[^>]*\\bshowMasterSp="(?:0|false)"`).test(xml);
  const layoutPath = shows(slideXml, "sld") ? relPart(zip, slidePath, "slideLayout") : null;
  const layoutXml = layoutPath ? zip.getEntry(layoutPath).getData().toString("utf8") : "";
  if (layoutPath) {
    const m = cornerMarks(layoutXml, size, false, photoIn(layoutPath));
    if (m.xml) parts.push({ part: layoutPath, xml: m.xml, boxes: m.boxes });
    const masterPath = shows(layoutXml, "sldLayout") ? relPart(zip, layoutPath, "slideMaster") : null;
    if (masterPath) {
      const mm = cornerMarks(zip.getEntry(masterPath).getData().toString("utf8"), size, false, photoIn(masterPath));
      if (mm.xml) parts.push({ part: masterPath, xml: mm.xml, boxes: mm.boxes });
    }
  }
  return { boxes: mergeBoxes(parts.flatMap((p) => p.boxes)), parts };
}

/**
 * Corner marks copied into a slide of the artwork copy: their elements (shape ids renumbered,
 * pictures re-linked through new relationships of the slide) and the media they show.
 */
function marksForCopy(zip, slidePath, marks) {
  const slideRels = rawRels(zip, slidePath);
  const addRels = [];
  const media = new Set();
  const { readRels } = require("./rich-deck.cjs").pptxParts;
  let xml = "";
  let nextId = 90000;
  marks.parts.forEach((p, k) => {
    const rels = p.part === slidePath ? slideRels : rawRels(zip, p.part);
    const resolved = readRels(zip, p.part);
    let part = p.xml.replace(/(<p:cNvPr\b[^>]*\bid=")\d+"/g, (_, start) => `${start}${nextId++}"`);
    part = part.replace(/\br:(embed|link)="([^"]+)"/g, (all, attr, rid) => {
      if (resolved[rid]) media.add(resolved[rid].target);
      if (p.part === slidePath || !rels[rid]) return all;
      const id = `rIdMark${k}x${rid}`;
      if (!addRels.some((r) => r.includes(`Id="${id}"`))) addRels.push(rels[rid].replace(/\bId="[^"]+"/, `Id="${id}"`));
      return `r:${attr}="${id}"`;
    });
    xml += part;
  });
  return { xml, addRels, media };
}

/** A solid page background (the copy is drawn once on white, once on black; research R3). */
const solidBg = (hex) => `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;

/** A slide that shows only its artwork on a solid background: no layout or master graphics. */
function artworkSlide(slideXml, treeXml, bgHex) {
  let xml = slideXml.replace(/<p:spTree>[\s\S]*<\/p:spTree>/, () => treeXml);
  const noBg = solidBg(bgHex);
  xml = /<p:bg>[\s\S]*?<\/p:bg>/.test(xml) ? xml.replace(/<p:bg>[\s\S]*?<\/p:bg>/, noBg) : xml.replace(/<p:cSld\b[^>]*>/, (m) => m + noBg);
  xml = /<p:sld\b[^>]*\bshowMasterSp="/.test(xml)
    ? xml.replace(/(<p:sld\b[^>]*\bshowMasterSp=")[^"]*"/, (_, start) => `${start}0"`)
    : xml.replace(/<p:sld\b/, '<p:sld showMasterSp="0"');
  // Animations and transitions are not drawn; drop them so nothing depends on removed shapes.
  return xml.replace(/<p:timing>[\s\S]*?<\/p:timing>/, "").replace(/<p:transition\b[\s\S]*?(?:\/>|<\/p:transition>)/, "");
}

/**
 * The artwork copy of a PowerPoint, or null when it has no artwork (or cannot be read).
 * LibreOffice paints every PDF page opaque, so the copy comes twice: `light` (artwork on white)
 * and `dark` (on black); the browser recovers each pixel's colour and transparency from the two
 * (difference matting). `outline` (optional) is the outline's [{ n, label }] (label = file slide
 * number), to give each box its outline position n; without it, n is the visible position.
 */
function artworkCopy(buffer, outline = null) {
  if (!AdmZip) return null;
  const build = (bgHex) => {
    let zip;
    try {
      zip = new AdmZip(buffer);
    } catch {
      return null;
    }
    const { slideEntries } = require("./rich-deck.cjs").pptxParts;
    const pres = zip.getEntry("ppt/presentation.xml");
    const m = pres && pres.getData().toString("utf8").match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    const size = m ? { cx: Number(m[1]), cy: Number(m[2]) } : { cx: 12192000, cy: 6858000 };
    const entries = slideEntries(zip);
    const byLabel = outline ? new Map(outline.map((s) => [s.label, s.n])) : null;
    const boxes = [];
    const keepMedia = new Set();
    const relsEdits = [];
    entries.forEach(({ entry, n, xml }, i) => {
      const { boxes: found, xml: tree } = artworkShapes(xml, size);
      const at = byLabel ? byLabel.get(n) : i + 1;
      const room = () => Math.max(0, Math.min(MAX_PER_DECK - boxes.length, MAX_PER_SLIDE));
      const take = at ? found.slice(0, room()) : [];
      take.forEach((b, k) => boxes.push({ n: at, page: i + 1, id: `a${k + 1}`, ...b }));
      // Corner marks (logo, classification badge) after the slide's own artwork, so the ids of
      // its own cut-outs stay as they were.
      let marks = { boxes: [], parts: [] };
      try {
        marks = at ? slideMarks(zip, entry.entryName, xml, size) : marks;
      } catch {
        marks = { boxes: [], parts: [] };
      }
      const clear = marks.boxes.filter((b) => !take.some((t) => b.x >= t.x - 0.3 && b.y >= t.y - 0.3 && b.x + b.w <= t.x + t.w + 0.3 && b.y + b.h <= t.y + t.h + 0.3));
      const markTake = clear.slice(0, Math.max(0, Math.min(MAX_PER_DECK - boxes.length, MAX_PER_SLIDE - take.length)));
      markTake.forEach((b, k) => boxes.push({ n: at, page: i + 1, id: `a${take.length + k + 1}`, ...b }));
      let treeXml = take.length ? tree : emptyTree(xml);
      if (markTake.length) {
        const copy = marksForCopy(zip, entry.entryName, marks);
        treeXml = treeXml.replace(/<\/p:spTree>$/, () => `${copy.xml}</p:spTree>`);
        copy.media.forEach((m) => keepMedia.add(m));
        if (copy.addRels.length) relsEdits.push({ part: entry.entryName, rels: copy.addRels });
      }
      // Every visible slide stays, so the copy's pages line up with the slides' pages.
      zip.updateFile(entry.entryName, Buffer.from(artworkSlide(xml, treeXml, bgHex), "utf8"));
    });
    if (!boxes.length) return null;
    for (const { part, rels } of relsEdits) {
      const name = part.replace(/([^/]+)$/, "_rels/$1.rels");
      const e = zip.getEntry(name);
      if (!e) continue;
      zip.updateFile(name, Buffer.from(e.getData().toString("utf8").replace(/<\/Relationships>\s*$/, () => `${rels.join("")}</Relationships>`), "utf8"));
    }
    // Layouts and masters draw backgrounds and brand marks under every slide (LibreOffice draws
    // them even with showMasterSp="0"): in the copy they draw nothing.
    for (const e of zip.getEntries()) {
      // Pictures and videos are not artwork (they are read from the file): a 1-pixel stand-in
      // keeps every relationship valid and makes the copy small and quick to draw.
      if (/^ppt\/media\//.test(e.entryName) && !keepMedia.has(e.entryName)) {
        zip.updateFile(e.entryName, PIXEL_PNG);
        continue;
      }
      if (!/^ppt\/(slideLayouts\/slideLayout|slideMasters\/slideMaster)\d+\.xml$/.test(e.entryName)) continue;
      zip.updateFile(e.entryName, Buffer.from(blankBackdrop(e.getData().toString("utf8"), bgHex), "utf8"));
    }
    return { buffer: zip.toBuffer(), pages: entries.length, boxes };
  };
  const light = build("FFFFFF");
  if (!light) return null;
  const dark = build("000000");
  if (!dark) return null;
  return { light: light.buffer, dark: dark.buffer, pages: light.pages, boxes: light.boxes };
}

/** A layout or master with no shapes but its placeholders' frames, on a solid background. */
function blankBackdrop(xml, bgHex) {
  const noBg = solidBg(bgHex);
  let out = /<p:bg>[\s\S]*?<\/p:bg>/.test(xml) ? xml.replace(/<p:bg>[\s\S]*?<\/p:bg>/, noBg) : xml.replace(/<p:cSld\b[^>]*>/, (m) => m + noBg);
  // Placeholders stay (slides inherit their frames); every other shape goes.
  out = out.replace(/<p:spTree>[\s\S]*<\/p:spTree>/, (tree) => {
    const head = (tree.match(/^<p:spTree>[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/) || ["<p:spTree>"])[0];
    const kept = children(tree.slice(head.length)).filter((el) => el.tag === "sp" && /<p:ph\b/.test(el.xml)).map((el) => emptyText(el.xml));
    return `${head}${kept.join("")}</p:spTree>`;
  });
  return out;
}

/** The slide's shape tree with nothing in it (a blank page in the copy). */
function emptyTree(xml) {
  const tree = (xml.match(/<p:spTree>[\s\S]*<\/p:spTree>/) || ["<p:spTree></p:spTree>"])[0];
  const head = (tree.match(/^<p:spTree>[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/) || ["<p:spTree>"])[0];
  return `${head}</p:spTree>`;
}

module.exports = { artworkShapes, artworkCopy, mergeBoxes, slideMarks, isCornerMark, MAX_PER_SLIDE, MAX_PER_DECK };
