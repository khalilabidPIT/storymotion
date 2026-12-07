/*
 * DrawingML for native shapes in the editable export (008-editable-pptx, research R5, R6, R15).
 *
 * Pure string writers, so they are unit-tested as text. The stage is 1600 × 900 px on a
 * 10 × 5.625 in slide: 1 px = 5715 EMU = 0.45 pt.
 */

const STAGE = { width: 1600, height: 900 };
const EMU_PER_PX = 5715;
/** Hundredths of a point per stage px (0.45 pt × 100). */
const PT100_PER_PX = 45;
/** PowerPoint puts about this share of an exact line pitch above the baseline (R6, calibrated in T025). */
const BASELINE_FACTOR = 0.8;
/** Width slack for text boxes (R6): w × ratio + px. Wide when the font written measures differently. */
/** Width slack: a line that fits in the browser must not wrap in PowerPoint (rounding, hinting). One-line texts get more. */
const SLACK = { ratio: 1.03, oneLineRatio: 1.04, wideRatio: 1.08, px: 4 };

const emu = (px) => Math.round(px * EMU_PER_PX);
const pt100 = (px) => Math.round(px * PT100_PER_PX);

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();

/** "rgb(…)", "rgba(…)", "#rgb", "#rrggbb" → { hex: "RRGGBB", alpha } ; null for transparent or unreadable. */
function parseColor(value) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  let m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (m) {
    let alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    alpha = Math.max(0, Math.min(1, alpha));
    if (alpha === 0) return null;
    return { hex: hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3]), alpha };
  }
  // color-mix() and friends compute to color(srgb r g b / a) with 0–1 channels.
  m = v.match(/^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i);
  if (m) {
    let alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    alpha = Math.max(0, Math.min(1, alpha));
    if (alpha === 0) return null;
    return { hex: hex2(+m[1] * 255) + hex2(+m[2] * 255) + hex2(+m[3] * 255), alpha };
  }
  m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    return { hex: h.toUpperCase(), alpha: 1 };
  }
  return null;
}

/** Split on commas that are not inside parentheses. */
function splitTop(s) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) { out.push(s.slice(start, i).trim()); start = i + 1; }
  }
  out.push(s.slice(start).trim());
  return out;
}

const SIDE_ANGLES = { "to top": 0, "to right": 90, "to bottom": 180, "to left": 270, "to top right": 45, "to right top": 45, "to bottom right": 135, "to right bottom": 135, "to bottom left": 225, "to left bottom": 225, "to top left": 315, "to left top": 315 };

/**
 * A computed `linear-gradient(…)` (the first one of a background-image) → { angleDeg, stops: [{ color, at }] },
 * or null when it is not a single readable linear gradient (every stop must be a readable colour).
 */
function parseLinearGradient(value) {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^linear-gradient\((.*)\)$/is);
  if (!m) return null;
  const parts = splitTop(m[1]);
  let angleDeg = 180;
  const first = parts[0].toLowerCase();
  if (/^-?[\d.]+deg$/.test(first)) { angleDeg = parseFloat(first); parts.shift(); }
  else if (/^-?[\d.]+turn$/.test(first)) { angleDeg = parseFloat(first) * 360; parts.shift(); }
  else if (first in SIDE_ANGLES) { angleDeg = SIDE_ANGLES[first]; parts.shift(); }
  if (parts.length < 2) return null;
  const stops = [];
  for (const p of parts) {
    const sm = p.match(/^(.*?)(?:\s+(-?[\d.]+)%)?$/);
    const color = parseColor(sm[1]);
    if (!color) return null;
    stops.push({ color, at: sm[2] === undefined ? null : parseFloat(sm[2]) / 100 });
  }
  // Missing positions: spread evenly between their neighbours, as CSS does.
  if (stops[0].at === null) stops[0].at = 0;
  if (stops[stops.length - 1].at === null) stops[stops.length - 1].at = 1;
  for (let i = 1; i < stops.length - 1; i++) {
    if (stops[i].at !== null) continue;
    let j = i;
    while (stops[j].at === null) j++;
    const a = stops[i - 1].at, b = stops[j].at, n = j - i + 1;
    for (let k = i; k < j; k++) stops[k].at = a + ((b - a) * (k - i + 1)) / n;
  }
  return { angleDeg: ((angleDeg % 360) + 360) % 360, stops };
}

/** CSS gradient angle (0deg = to top, clockwise) → DrawingML `a:lin ang` (0 = left to right, clockwise, 60000ths). */
const gradAngle = (cssDeg) => ((((cssDeg - 90) % 360) + 360) % 360) * 60000;

const clr = ({ hex, alpha }) => (alpha < 1 ? `<a:srgbClr val="${hex}"><a:alpha val="${Math.round(alpha * 100000)}"/></a:srgbClr>` : `<a:srgbClr val="${hex}"/>`);
const solidFill = (c) => `<a:solidFill>${clr(c)}</a:solidFill>`;
const gradFill = (g) =>
  `<a:gradFill rotWithShape="1"><a:gsLst>${g.stops.map((s) => `<a:gs pos="${Math.round(s.at * 100000)}">${clr(s.color)}</a:gs>`).join("")}</a:gsLst>` +
  `<a:lin ang="${gradAngle(g.angleDeg)}" scaled="0"/></a:gradFill>`;

/** The fill of a run: its gradient when readable, else its colour, else nothing (inherits). */
function runFill(run) {
  const g = run.gradient ? parseLinearGradient(run.gradient) : null;
  if (g) return gradFill(g);
  const c = parseColor(run.color);
  // Nearly opaque text is written opaque: it looks the same, and LibreOffice clips the last glyph
  // of each line of translucent text. Deliberately dimmed text keeps its transparency.
  if (c) return solidFill(c.alpha >= 0.85 ? { ...c, alpha: 1 } : c);
  if (run.gradient) {
    // Unreadable gradient and no colour: the first readable stop, if any.
    const first = (String(run.gradient).match(/rgba?\([^)]*\)|#[0-9a-f]{3,6}\b/i) || [])[0];
    const fc = first && parseColor(first);
    if (fc) return solidFill(fc);
  }
  return "";
}

/**
 * A run's CSS text-shadow as a DrawingML effect: a centred blur is a glow, an offset one an outer
 * shadow. Only the first shadow is kept. "" when there is none or it cannot be read.
 */
function runEffect(run) {
  if (!run.shadow) return "";
  const first = String(run.shadow).split(/,(?![^(]*\))/)[0].trim();
  const colour = (first.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/i) || [])[0];
  const c = colour && parseColor(colour);
  if (!c) return "";
  const [x = 0, y = 0, blur = 0] = first.replace(colour, "").trim().split(/\s+/).map((v) => parseFloat(v) || 0);
  if (!x && !y && !blur) return "";
  if (!x && !y) {
    // A glow: PowerPoint draws its radius fully opaque, so it is kept smaller and lighter than the CSS blur.
    return `<a:effectLst><a:glow rad="${emu(blur * 0.5)}">${clr({ hex: c.hex, alpha: c.alpha * 0.6 })}</a:glow></a:effectLst>`;
  }
  const dist = Math.hypot(x, y);
  const dir = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 * 60000);
  return `<a:effectLst><a:outerShdw blurRad="${emu(blur)}" dist="${emu(dist)}" dir="${dir}" algn="ctr" rotWithShape="0">${clr(c)}</a:outerShdw></a:effectLst>`;
}

/** Distance (px) from where PowerPoint puts a line's baseline to where the browser put it (R6). */
function baselineOffset({ lineHeightPx, ascentPx, descentPx }) {
  return (lineHeightPx - (ascentPx + descentPx)) / 2 + ascentPx - BASELINE_FACTOR * lineHeightPx;
}

/** The text box in stage px: width slack away from the alignment edge, baseline-matched top (R6). */
function layoutBox(block, { wide = false } = {}) {
  const ratio = wide ? SLACK.wideRatio : block.lines === 1 ? SLACK.oneLineRatio : SLACK.ratio;
  let w = block.w * ratio + SLACK.px;
  const extra = w - block.w;
  let x = block.align === "ctr" ? block.x - extra / 2 : block.align === "r" ? block.x - extra : block.x;
  if (x < 0) { w += x; x = 0; }
  if (x + w > STAGE.width) w = STAGE.width - x;
  const p0 = block.paragraphs && block.paragraphs[0];
  const fl = block.firstLine;
  const dy = fl && p0 ? baselineOffset({ lineHeightPx: p0.lineHeightPx, ascentPx: fl.ascentPx, descentPx: fl.descentPx }) : 0;
  return { x, y: block.y + dy, w, h: block.h };
}

const ROLES = new Set(["display", "body", "mono"]);
/**
 * Families whose light and medium weights install as fonts of their own name: a run at weight
 * 300 or 500 uses that face, so it keeps its width (PowerPoint only knows regular and bold).
 */
const WEIGHT_FACES = {
  Ubuntu: { 300: "Ubuntu Light", 500: "Ubuntu Medium" },
  Roboto: { 300: "Roboto Light", 500: "Roboto Medium" },
  "Segoe UI": { 300: "Segoe UI Light", 600: "Segoe UI Semibold" },
};
const fontOf = (run, fonts) => {
  // A run that carries its own family (an imported HTML deck) keeps it; else the role's font.
  const face = run.family || fonts[ROLES.has(run.role) ? run.role : "body"] || fonts.body;
  const faces = WEIGHT_FACES[face];
  const w = run.weight || 400;
  if (!faces) return face;
  if (w <= 350 && faces[300]) return faces[300];
  if (w > 450 && w < 600 && faces[500]) return faces[500];
  if (w >= 600 && w < 700 && faces[600]) return faces[600];
  return face;
};

function runProps(run, fonts) {
  const attrs = [`lang="en-US"`, `sz="${Math.max(100, Math.min(400000, pt100(run.sizePx)))}"`];
  const face = fontOf(run, fonts);
  if (run.bold && !/Semibold$/.test(face)) attrs.push(`b="1"`);
  if (run.italic) attrs.push(`i="1"`);
  if (run.underline) attrs.push(`u="sng"`);
  if (run.strike) attrs.push(`strike="sngStrike"`);
  if (run.caps) attrs.push(`cap="all"`);
  if (run.letterSpacingPx) attrs.push(`spc="${pt100(run.letterSpacingPx)}"`);
  attrs.push(`dirty="0"`);
  const typeface = escAttr(face);
  // Outlined text (-webkit-text-stroke): the outline, and no fill when the fill is transparent
  // (otherwise PowerPoint draws such text in its default black).
  const sc = run.stroke ? parseColor(run.stroke.color) : null;
  const outline = sc ? `<a:ln w="${emu(run.stroke.widthPx)}">${solidFill(sc)}</a:ln>` : "";
  const fill = sc && run.noFill ? "<a:noFill/>" : runFill(run);
  return `<a:rPr ${attrs.join(" ")}>${outline}${fill}${runEffect(run)}<a:latin typeface="${typeface}"/><a:ea typeface="${typeface}"/><a:cs typeface="${typeface}"/></a:rPr>`;
}

/** One run → `<a:r>` elements, with `<a:br>` for line breaks inside it. */
function runXml(run, fonts) {
  const props = runProps(run, fonts);
  return String(run.text)
    .split("\n")
    .map((piece) => (piece ? `<a:r>${props}<a:t>${esc(piece)}</a:t></a:r>` : ""))
    .join(`<a:br>${props}</a:br>`);
}

function paraXml(p, align, fonts) {
  const b = p.bullet;
  const attrs = [`algn="${align}"`];
  if (b) attrs.push(`marL="${emu(b.indentPx)}"`, `indent="${-emu(b.indentPx)}"`);
  let inner = `<a:lnSpc><a:spcPts val="${pt100(p.lineHeightPx)}"/></a:lnSpc>`;
  if (p.spaceBeforePx) inner += `<a:spcBef><a:spcPts val="${pt100(p.spaceBeforePx)}"/></a:spcBef>`;
  if (b) {
    const bc = parseColor(b.color);
    if (bc) inner += `<a:buClr>${clr(bc)}</a:buClr>`;
    inner += b.autonum ? `<a:buAutoNum type="arabicPeriod"/>` : `<a:buFont typeface="Arial"/><a:buChar char="${escAttr(b.char || "•")}"/>`;
  } else inner += `<a:buNone/>`;
  const runs = p.runs.map((r) => runXml(r, fonts)).join("");
  const last = p.runs[p.runs.length - 1];
  const end = last ? `<a:endParaRPr lang="en-US" sz="${pt100(last.sizePx)}" dirty="0"/>` : "";
  return `<a:p><a:pPr ${attrs.join(" ")}>${inner}</a:pPr>${runs}${end}</a:p>`;
}

/** "Text: <first 40 characters>" (chrome texts: "Text (chrome): …"). */
function textName(block) {
  const text = block.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join(" ").replace(/\s+/g, " ").trim();
  const cut = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return `${block.chrome ? "Text (chrome)" : "Text"}: ${cut}`;
}

const ALIGNS = new Set(["l", "ctr", "r", "just"]);

/**
 * A native text box for a measured block (data-model.md TextBlock).
 * opts: { id (≥ 1000), fonts: { display, body, mono }, wide?: boolean }
 */
function textBoxXml(block, { id, fonts, wide = false }) {
  const box = layoutBox(block, { wide });
  const align = ALIGNS.has(block.align) ? block.align : "l";
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escAttr(textName(block))}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.w)}" cy="${emu(box.h)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="${block.noWrap ? "none" : "square"}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>` +
    block.paragraphs.map((p) => paraXml(p, align, fonts)).join("") +
    `</p:txBody></p:sp>`
  );
}

/** A shape's fill: solid, a readable linear gradient (else its first colour), or none. */
function shapeFill(fill) {
  if (!fill) return "<a:noFill/>";
  if (fill.type === "gradient") {
    const g = parseLinearGradient(fill.css);
    if (g) return gradFill(g);
    const first = (String(fill.css).match(/rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,6}\b/i) || [])[0];
    const c = first && parseColor(first);
    return c ? solidFill(c) : "<a:noFill/>";
  }
  const c = parseColor(fill.color);
  return c ? solidFill(c) : "<a:noFill/>";
}

/**
 * A native shape (research R15): data-model.md NativeShape → `<p:sp>`. A CSS border is inside
 * the box, a DrawingML line is centred on the edge, so the shape is inset by half the border.
 * opts: { id (≥ 1000), n (the shape's number in its name) }
 */
function shapeXml(s, { id, n }) {
  const name = `Shape ${n}`;
  if (s.geometry === "line") {
    const horizontal = s.w >= s.h;
    const width = Math.max(0.5, horizontal ? s.h : s.w);
    const c = s.fill && s.fill.type === "solid" ? parseColor(s.fill.color) : parseColor((String(s.fill && s.fill.css).match(/rgba?\([^)]*\)/) || [])[0]);
    const off = horizontal ? { x: s.x, y: s.y + s.h / 2 } : { x: s.x + s.w / 2, y: s.y };
    const ext = horizontal ? { cx: emu(s.w), cy: 0 } : { cx: 0, cy: emu(s.h) };
    return (
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${emu(off.x)}" y="${emu(off.y)}"/><a:ext cx="${ext.cx}" cy="${ext.cy}"/></a:xfrm>` +
      `<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:noFill/>` +
      `<a:ln w="${emu(width)}">${c ? solidFill(c) : "<a:noFill/>"}</a:ln></p:spPr></p:sp>`
    );
  }
  const bw = s.border && s.border.widthPx > 0 ? s.border.widthPx : 0;
  const bc = bw ? parseColor(s.border.color) : null;
  const box = { x: s.x + bw / 2, y: s.y + bw / 2, w: Math.max(1, s.w - bw), h: Math.max(1, s.h - bw) };
  const adj = Math.min(50000, Math.round(((s.radiusPx || 0) / Math.min(s.w, s.h)) * 100000));
  const geom = s.geometry === "roundRect" && adj > 0
    ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`
    : `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
  const line = bc ? `<a:ln w="${emu(bw)}">${solidFill(bc)}</a:ln>` : "<a:ln><a:noFill/></a:ln>";
  let effect = "";
  const sc = s.shadow ? parseColor(s.shadow.color) : null;
  if (sc) {
    const dist = Math.hypot(s.shadow.dx, s.shadow.dy);
    const dir = ((((Math.atan2(s.shadow.dy, s.shadow.dx) * 180) / Math.PI) % 360) + 360) % 360;
    effect = `<a:effectLst><a:outerShdw blurRad="${emu(s.shadow.blurPx)}" dist="${emu(dist)}" dir="${Math.round(dir * 60000)}" algn="ctr" rotWithShape="0">${clr(sc)}</a:outerShdw></a:effectLst>`;
  }
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.w)}" cy="${emu(box.h)}"/></a:xfrm>` +
    geom + shapeFill(s.fill) + line + effect + `</p:spPr></p:sp>`
  );
}

module.exports = {
  STAGE, EMU_PER_PX, BASELINE_FACTOR, SLACK,
  emu, pt100, esc, escAttr,
  parseColor, parseLinearGradient, gradAngle, solidFill, gradFill, clr,
  baselineOffset, layoutBox, textBoxXml, textName,
  shapeXml,
};
