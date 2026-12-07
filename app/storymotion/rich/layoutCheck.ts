/**
 * The slide check (010-lighter-checked-imports, US2; research R3): after a slide of an imported
 * deck is generated, it is drawn in a hidden 1600×900 frame, in its finished state, and its text
 * is checked for three faults: text overlapping other text, text cut off by its box or the slide
 * edge, and text of the original missing from it. A faulty slide gets one fix from the AI.
 *
 * `checkLayout`, `faultText` and `checkAndFix` are pure (unit-tested); `measureSlide` needs a
 * browser page and is checked through the quickstart.
 */
import { buildDeckHtml, type RichDeck } from "./shell.ts";
import { ART_LAYER } from "./originals.ts";

export interface Box { x: number; y: number; w: number; h: number }

/** One visible text block of a drawn slide, in stage pixels. */
export interface Block {
  text: string;
  /** Where its text is drawn (overflowing text included). */
  box: Box;
  /** The element's scroll and client sizes (its own overflow). */
  scroll: { w: number; h: number };
  client: { w: number; h: number };
  /** The element itself clips its content (overflow hidden / clip). */
  clips: boolean;
  /** The box of the nearest clipping ancestor, when the text sits in one. */
  clipBox?: Box;
  /** Index of the nearest enclosing text block (nested blocks never overlap). */
  parent?: number;
  /** Text of the deck's own top bar (brand, slide label): fixed, never at fault itself. */
  chrome?: boolean;
}

/** A filled shape of the slide (its own background), and the text blocks it holds in the page. */
export interface Panel extends Box { holds: number[] }

export interface Measure {
  stage: { w: number; h: number };
  blocks: Block[];
  /** Filled shapes (cards, panels, bars), for text sitting half on one. */
  panels?: Panel[];
  /** The slide's pictures, for one running into the deck's top bar. */
  pictures?: Box[];
  /** Small round or square shapes without text (a timeline's dots), for a timeline's dates. */
  markers?: Box[];
}

export interface Fault {
  kind: "overlap" | "cut-off" | "missing" | "split" | "picture-bar" | "timeline-sides";
  texts: string[];
  /** Cut off by the slide edge rather than its own box. */
  edge?: boolean;
  /** An overlap with the deck's top bar (texts[1] is the bar's text). */
  chrome?: boolean;
}

/** Overlap share of the smaller box that counts as a fault. */
const OVERLAP = 0.25;
/**
 * Text half on a shape: between 15% and 85% of the text's box on it. A shape of 90% of the slide
 * or more is the slide's background.
 */
const SPLIT = { min: 0.15, max: 0.85, background: 0.9 };
/** Share of a top-bar text a slide picture covers to be a fault (all of it: the background). */
const PICTURE_BAR = { min: 0.1, max: 0.9 };
/** Pixels of tolerance for overflow and the slide edge. */
const SLACK = 2;
/** At most this many faults per slide (the fix call's cap). */
export const MAX_FAULTS = 20;
const QUOTE = 60;

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h);

/**
 * A timeline: 3 or more markers on one line (centres within MARKER_ALIGN px) spread over at least
 * `span` px. Its dates are the short date-like texts near the line (not on it).
 */
const TIMELINE = { align: 8, minMarkers: 3, rowSpan: 300, colSpan: 250, onLine: 10, rowReach: 260, colReach: 400, overhang: 120 };
const DATE = /^(q[1-4](\s*[–-]\s*q[1-4])?|h[12]|\d{4}|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(\s+\d{1,4})?|(week|month|phase|wave|sprint|step|stage|year)\s*\d+)(\s+\d{4})?$/i;
const isDate = (t: string) => t.trim().length <= 24 && DATE.test(t.trim());

/** Groups of markers sharing a centre on one axis ("y": a row, "x": a column), with their spread. */
function markerLines(markers: Box[], axis: "x" | "y"): Array<{ at: number; from: number; to: number }> {
  const c = (b: Box) => (axis === "y" ? b.y + b.h / 2 : b.x + b.w / 2);
  const o = (b: Box) => (axis === "y" ? b.x + b.w / 2 : b.y + b.h / 2);
  const sorted = [...markers].sort((a, b) => c(a) - c(b));
  const lines: Array<{ at: number; from: number; to: number }> = [];
  let group: Box[] = [];
  const flush = () => {
    if (group.length >= TIMELINE.minMarkers) {
      const from = Math.min(...group.map(o)), to = Math.max(...group.map(o));
      if (to - from >= (axis === "y" ? TIMELINE.rowSpan : TIMELINE.colSpan)) lines.push({ at: group.reduce((s, b) => s + c(b), 0) / group.length, from, to });
    }
    group = [];
  };
  for (const m of sorted) {
    if (group.length && c(m) - c(group[0]) > TIMELINE.align) flush();
    group.push(m);
  }
  flush();
  return lines;
}

/** A timeline whose dates sit on both sides of its line (a zigzag that mixes dates and titles). */
function timelineSides(measure: Measure): Fault | null {
  const markers = measure.markers ?? [];
  if (markers.length < TIMELINE.minMarkers) return null;
  const dates = measure.blocks.filter((b) => !b.chrome && isDate(b.text));
  if (dates.length < 2) return null;
  const cx = (b: Block) => b.box.x + b.box.w / 2, cy = (b: Block) => b.box.y + b.box.h / 2;
  for (const [axis, reach] of [["y", TIMELINE.rowReach], ["x", TIMELINE.colReach]] as const) {
    for (const line of markerLines(markers, axis)) {
      const along = (b: Block) => (axis === "y" ? cx(b) : cy(b));
      const across = (b: Block) => (axis === "y" ? cy(b) : cx(b)) - line.at;
      const near = dates.filter((b) => along(b) >= line.from - TIMELINE.overhang && along(b) <= line.to + TIMELINE.overhang && Math.abs(across(b)) >= TIMELINE.onLine && Math.abs(across(b)) <= reach);
      if (near.some((b) => across(b) < 0) && near.some((b) => across(b) > 0)) {
        return { kind: "timeline-sides", texts: near.sort((a, b) => along(a) - along(b)).map((b) => b.text) };
      }
    }
  }
  return null;
}
function intersection(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Lower case, no punctuation, no spaces ("12 %" matches "12%", a line break matches a space). */
export function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function nested(blocks: Block[], a: number, b: number): boolean {
  const up = (from: number, to: number) => {
    for (let p = blocks[from].parent, n = 0; p !== undefined && n < blocks.length; p = blocks[p].parent, n++) if (p === to) return true;
    return false;
  };
  return up(a, b) || up(b, a);
}

/** The faults of a measured slide; `originalTexts` undefined (a PDF deck) skips "missing". */
export function checkLayout(measure: Measure, originalTexts?: string[]): Fault[] {
  const { stage, blocks } = measure;
  const out: Fault[] = [];
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i], b = blocks[j];
      if (a.chrome && b.chrome) continue;
      const smaller = Math.min(area(a.box), area(b.box));
      if (smaller <= 0 || nested(blocks, i, j)) continue;
      if (intersection(a.box, b.box) <= OVERLAP * smaller) continue;
      // Slide text running into the top bar: the slide's text first, the bar's second.
      if (a.chrome || b.chrome) out.push({ kind: "overlap", texts: a.chrome ? [b.text, a.text] : [a.text, b.text], chrome: true });
      else out.push({ kind: "overlap", texts: [a.text, b.text] });
    }
  }
  for (const b of blocks) {
    if (b.chrome) continue;
    const own = b.clips && (b.scroll.h > b.client.h + SLACK || b.scroll.w > b.client.w + SLACK);
    const c = b.clipBox;
    const byAncestor = !!c && (b.box.x < c.x - SLACK || b.box.y < c.y - SLACK || b.box.x + b.box.w > c.x + c.w + SLACK || b.box.y + b.box.h > c.y + c.h + SLACK);
    const edge = b.box.x < -SLACK || b.box.y < -SLACK || b.box.x + b.box.w > stage.w + SLACK || b.box.y + b.box.h > stage.h + SLACK;
    if (own || byAncestor) out.push({ kind: "cut-off", texts: [b.text] });
    else if (edge) out.push({ kind: "cut-off", texts: [b.text], edge: true });
  }
  // Text sitting half on a filled shape it does not belong to (part on the shape, part off it).
  const stageArea = stage.w * stage.h;
  for (const [i, b] of blocks.entries()) {
    // An arrow or a bullet (under 3 letters or digits) touches its neighbours by design.
    if (b.chrome || area(b.box) <= 0 || normalise(b.text).length < 3) continue;
    const split = (measure.panels ?? []).some((p) => {
      if (p.holds.includes(i) || area(p) >= SPLIT.background * stageArea) return false;
      const share = intersection(b.box, p) / area(b.box);
      return share > SPLIT.min && share < SPLIT.max;
    });
    if (split) out.push({ kind: "split", texts: [b.text] });
  }
  // A picture of the slide running into the deck's top bar.
  for (const b of blocks) {
    if (!b.chrome || area(b.box) <= 0) continue;
    // A picture hiding a tenth of the bar's text is already visible as a collision; one under all
    // of it is the slide's background (a cover photo), not a collision.
    const hit = (p: Box) => {
      const share = intersection(b.box, p) / area(b.box);
      return share >= PICTURE_BAR.min && share < PICTURE_BAR.max;
    };
    if ((measure.pictures ?? []).some(hit)) out.push({ kind: "picture-bar", texts: [b.text] });
  }
  // A timeline's dates on both sides of its line.
  const sides = timelineSides(measure);
  if (sides) out.push(sides);
  if (originalTexts) {
    const shown = normalise(blocks.filter((b) => !b.chrome).map((b) => b.text).join(" "));
    for (const t of originalTexts) {
      const n = normalise(t);
      if (n.length >= 3 && !shown.includes(n)) out.push({ kind: "missing", texts: [t] });
    }
  }
  return out.slice(0, MAX_FAULTS);
}

const quote = (t: string) => {
  const s = t.replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return `"${s.length > QUOTE ? `${s.slice(0, QUOTE - 1)}…` : s}"`;
};

/** A fault as one sentence, for the AI's fix prompt and the slide's review notes. */
export function faultText(f: Fault): string {
  if (f.kind === "overlap" && f.chrome) return `Layout: ${quote(f.texts[0])} runs into the deck's top bar (${quote(f.texts[1] ?? "")})`;
  if (f.kind === "overlap") return `Layout: ${quote(f.texts[0])} overlaps ${quote(f.texts[1] ?? "")}`;
  if (f.kind === "missing") return `Layout: ${quote(f.texts[0])} is missing`;
  if (f.kind === "split") return `Layout: ${quote(f.texts[0])} sits half on a shape behind it`;
  if (f.kind === "picture-bar") return `Layout: a picture runs into the deck's top bar (${quote(f.texts[0])})`;
  if (f.kind === "timeline-sides") return `Layout: the timeline's dates sit on both sides of its line (${f.texts.map(quote).join(", ")}): put every date on the same side, each in the column of its own milestone with its text`;
  return f.edge ? `Layout: ${quote(f.texts[0])} runs past the slide edge` : `Layout: ${quote(f.texts[0])} is cut off`;
}

export interface CheckResult {
  html: string;
  faults: Fault[];
  /** False when the slide could not be drawn (kept as generated, nothing reported). */
  checked: boolean;
  /** True when the fixed version was kept. */
  fixed: boolean;
}

/** The start of the drawn-artwork layer 011 appends to a faithful slide (originals.ts). */
const ART_LAYER_START = `\n<div class="${ART_LAYER}"`;

/**
 * The slide HTML a check result leads to, given what the slide holds now (`now`) and what was
 * checked (`checked`); null when the person changed the slide meanwhile. The drawn-artwork layer
 * may have been laid over the slide during the check: the result still applies and keeps it,
 * unless the fixed version already shows those pictures itself.
 */
export function checkedHtml(now: string, checked: string, result: CheckResult): string | null {
  const base = (h: string) => h.split(ART_LAYER_START)[0];
  if (base(now) !== base(checked)) return null;
  if (!result.fixed) return now;
  const layer = now.slice(base(now).length);
  const ids = [...layer.matchAll(/data-ipx-asset="([^"]+)"/g)].map((m) => m[1]);
  return layer && !ids.some((id) => result.html.includes(`"${id}"`)) ? result.html + layer : result.html;
}

/**
 * The one-fix rule: check the slide; no fault, no AI call; faults, one fix with them and the
 * previous version, kept only when it has fewer faults. A failed drawing, a failed fix or a
 * stopped import keeps the slide as generated.
 */
export async function checkAndFix(args: {
  html: string;
  check: (html: string) => Promise<Fault[] | null>;
  fix: (problems: string[], previousHtml: string) => Promise<string>;
  signal?: AbortSignal;
}): Promise<CheckResult> {
  const { html, check, fix, signal } = args;
  let faults: Fault[] | null;
  try {
    faults = await check(html);
  } catch {
    faults = null;
  }
  if (!faults) return { html, faults: [], checked: false, fixed: false };
  if (!faults.length || signal?.aborted) return { html, faults, checked: true, fixed: false };
  try {
    const next = await fix(faults.map(faultText), html);
    if (signal?.aborted) return { html, faults, checked: true, fixed: false };
    const after = await check(next).catch(() => null);
    if (after && after.length < faults.length) return { html: next, faults: after, checked: true, fixed: true };
  } catch {
    // The AI failed: the slide stays as generated, with its faults.
  }
  return { html, faults, checked: true, fixed: false };
}

/* ------------------------------------------------------------------------------------------ */
/* Drawing (browser only).                                                                     */

/** Runs in the slide frame: the visible text blocks of the active slide, in stage pixels. */
export function measureDocument(doc: Document): Measure | null {
  const stage = doc.getElementById("ipx-stage");
  const slide = doc.querySelector(".ipx-slide.is-active");
  const win = doc.defaultView;
  if (!stage || !slide || !win) return null;
  const sr = stage.getBoundingClientRect();
  const scale = sr.width / 1600 || 1;
  const toStage = (r: DOMRect): Box => ({ x: (r.left - sr.left) / scale, y: (r.top - sr.top) / scale, w: r.width / scale, h: r.height / scale });
  const clipsStyle = (cs: CSSStyleDeclaration) => /hidden|clip/.test(cs.overflow) || /hidden|clip/.test(cs.overflowX) || /hidden|clip/.test(cs.overflowY);
  // `decoration`: a shape marked aria-hidden (a timeline's dots) is still drawn.
  const visible = (el: Element, decoration = false) => {
    let opacity = 1;
    for (let n: Element | null = el; n && n !== slide.parentElement; n = n.parentElement) {
      const cs = win.getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || (!decoration && n.getAttribute("aria-hidden") === "true")) return false;
      opacity *= parseFloat(cs.opacity) || 0;
    }
    // Faded decoration (a big background number) is not reading text.
    return opacity >= 0.35;
  };
  const leaves: Element[] = [];
  slide.querySelectorAll("*").forEach((el) => {
    if (el.closest("svg, script, style, noscript")) return;
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || "").trim());
    if (own && visible(el)) leaves.push(el);
  });
  // The deck's own top bar (brand, slide label): slide text must not run into it.
  const chrome = new Set<Element>();
  stage.querySelectorAll(".ipx-top *").forEach((el) => {
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || "").trim());
    if (own && visible(el)) { chrome.add(el); leaves.push(el); }
  });
  const index = new Map(leaves.map((el, i) => [el, i]));
  const blocks: Block[] = leaves.map((el) => {
    const cs = win.getComputedStyle(el);
    const range = doc.createRange();
    range.selectNodeContents(el);
    const tr = range.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const textRect = tr.width > 0 && tr.height > 0 ? tr : er;
    let parent: number | undefined;
    for (let p = el.parentElement; p && p !== slide; p = p.parentElement) if (index.has(p)) { parent = index.get(p); break; }
    let clipBox: Box | undefined;
    for (let p = el.parentElement; p && p !== slide.parentElement; p = p.parentElement) {
      if (clipsStyle(win.getComputedStyle(p))) { clipBox = toStage(p.getBoundingClientRect()); break; }
    }
    return {
      text: (el.textContent || "").replace(/\s+/g, " ").trim(),
      box: toStage(textRect),
      scroll: { w: (el as HTMLElement).scrollWidth, h: (el as HTMLElement).scrollHeight },
      client: { w: (el as HTMLElement).clientWidth, h: (el as HTMLElement).clientHeight },
      clips: clipsStyle(cs) && cs.display !== "inline",
      ...(clipBox ? { clipBox } : {}),
      ...(parent !== undefined ? { parent } : {}),
      ...(chrome.has(el) ? { chrome: true } : {}),
    };
  });
  // Filled shapes (an element with its own background) and the text blocks each one holds; a
  // highlight inside a text is part of that text, not a shape under it.
  // A solid fill only: a gradient background is mostly a soft glow, not a shape under the text.
  const filled = (cs: CSSStyleDeclaration) => {
    const m = cs.backgroundColor.match(/[\d.]+/g);
    return !!m && (m.length < 4 || parseFloat(m[3]) >= 0.5) && !/^rgba?\(0, 0, 0, 0\)$/.test(cs.backgroundColor);
  };
  const textLeaves = leaves.filter((el) => !chrome.has(el));
  const panels: Panel[] = [];
  slide.querySelectorAll("*").forEach((el) => {
    if (el.closest("svg, script, style, noscript") || el.tagName === "IMG") return;
    if (textLeaves.some((l) => l !== el && l.contains(el))) return;
    if (!filled(win.getComputedStyle(el)) || !visible(el)) return;
    const box = toStage(el.getBoundingClientRect());
    if (box.w * box.h < 900) return;
    panels.push({ ...box, holds: leaves.flatMap((l, i) => (el.contains(l) ? [i] : [])) });
  });
  const pictures = Array.from(slide.querySelectorAll("img"))
    .filter((img) => visible(img))
    .map((img) => toStage(img.getBoundingClientRect()))
    .filter((b) => b.w > 1 && b.h > 1);
  // A timeline's markers: small, about as wide as high, no text, filled, outlined or round
  // (HTML dots) or SVG circles.
  const markers: Box[] = [];
  const dotSized = (b: Box) => b.w >= 6 && b.w <= 120 && Math.abs(b.w - b.h) <= Math.max(3, 0.12 * b.w);
  slide.querySelectorAll("*").forEach((el) => {
    const svgDot = el.tagName.toLowerCase() === "circle" || el.tagName.toLowerCase() === "ellipse";
    if (!svgDot && (el.closest("svg, script, style, noscript") || el.tagName === "IMG" || (el.textContent || "").trim())) return;
    if (!visible(el, true)) return;
    const box = toStage(el.getBoundingClientRect());
    if (!dotSized(box)) return;
    if (!svgDot) {
      const cs = win.getComputedStyle(el);
      const round = parseFloat(cs.borderTopLeftRadius) >= 0.3 * box.w * scale;
      if (!filled(cs) && !(parseFloat(cs.borderTopWidth) > 0) && !round) return;
    }
    markers.push(box);
  });
  return { stage: { w: 1600, h: 900 }, blocks, panels, pictures, markers };
}

/**
 * Draw one slide (with `html` in place of its current HTML) in a hidden 1600×900 frame, finish
 * its entrances, and measure its text. Null when it cannot be drawn within `timeoutMs`.
 */
export function measureSlide(deck: RichDeck, slideId: string, html: string, opts: { timeoutMs?: number } = {}): Promise<Measure | null> {
  return drawSlide(deck, slideId, html, measureDocument, opts);
}

/** In the slide frame: the boxes (in % of the slide) of the active slide's own pictures. */
function pictureBoxes(doc: Document): Array<{ x: number; y: number; w: number; h: number }> | null {
  const stage = doc.getElementById("ipx-stage");
  const slide = doc.querySelector(".ipx-slide.is-active");
  if (!stage || !slide) return null;
  const sr = stage.getBoundingClientRect();
  return Array.from(slide.querySelectorAll("img[data-ipx-asset]"))
    .filter((img) => !img.closest(`.${ART_LAYER}`))
    .map((img) => img.getBoundingClientRect())
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({ x: ((r.left - sr.left) / sr.width) * 100, y: ((r.top - sr.top) / sr.height) * 100, w: (r.width / sr.width) * 100, h: (r.height / sr.height) * 100 }));
}

/**
 * Where a slide shows its own pictures (011's drawn-artwork layer aside), in % of the slide, in
 * its finished state; null when it cannot be drawn. The overlay keeps its cut-outs clear of them.
 */
export function slidePictureBoxes(deck: RichDeck, slideId: string, html: string, opts: { timeoutMs?: number } = {}) {
  return drawSlide(deck, slideId, html, pictureBoxes, opts);
}

/** Draw one slide in a hidden 1600×900 frame, finish its entrances, and read it with `read`. */
async function drawSlide<T>(deck: RichDeck, slideId: string, html: string, read: (doc: Document) => T | null, { timeoutMs = 8000 } = {}): Promise<T | null> {
  if (typeof document === "undefined") return null;
  const slide = deck.slides.find((s) => s.id === slideId);
  if (!slide) return null;
  const one: RichDeck = { ...deck, slides: [{ ...slide, html, status: "ready" }] };
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-20000px;top:0;width:1600px;height:900px;border:0;opacity:0;pointer-events:none";
  const done = new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    frame.onload = async () => {
      try {
        const win = frame.contentWindow as (Window & { ipx?: { go: (n: number) => void } }) | null;
        const doc = frame.contentDocument;
        if (!win || !doc) return resolve(null);
        await doc.fonts?.ready;
        await Promise.all(Array.from(doc.images).map((img) => (img.complete ? null : img.decode().catch(() => null))));
        win.ipx?.go(0);
        await new Promise((r) => setTimeout(r, 50));
        // The finished state: every entrance played to its end (an endless loop is left as it is).
        for (const a of doc.getAnimations()) {
          try { a.finish(); } catch { /* infinite */ }
        }
        await new Promise((r) => setTimeout(r, 30));
        resolve(read(doc));
      } catch {
        resolve(null);
      } finally {
        clearTimeout(timer);
      }
    };
  });
  frame.srcdoc = buildDeckHtml(one, { index: 0 });
  document.body.appendChild(frame);
  try {
    return await done;
  } finally {
    frame.remove();
  }
}
