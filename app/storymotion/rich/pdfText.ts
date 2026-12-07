/**
 * PDF text layer -> positioned text blocks (pure: no pdf.js import, so it is
 * testable in node). Used by pdfSource.ts.
 */

export interface PdfBlock {
  /** Top-left corner and size, in % of the page. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Font size in pt. */
  size: number;
  text: string;
}

/** The text-item fields used here (pdf.js TextItem). */
export interface PdfTextItem {
  str: string;
  /** PDF transform matrix [a, b, c, d, e, f]. */
  transform: number[];
  width: number;
  hasEOL: boolean;
}

/** m1 × m2 for PDF 2D matrices (same as pdf.js Util.transform). */
const multiply = (m1: number[], m2: number[]) => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];

interface Line {
  left: number;
  right: number;
  top: number;
  bottom: number;
  baseline: number;
  size: number;
  text: string;
}

const BULLET = /^([•●▪■◦○►▶✓✔·*–—-]|\d{1,2}[.)])\s/;

/**
 * The page's text as blocks: runs on one baseline become lines, and lines that
 * continue each other (same size, just below, overlapping) become one block,
 * joined by a space where the text wraps and by " / " where the author broke
 * the line. A bullet starts a new block. Positions are in % of the page, sizes in pt.
 */
export function textBlocks(items: PdfTextItem[], vt: number[], pageW: number, pageH: number): PdfBlock[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  const close = () => {
    if (cur && cur.text.trim()) lines.push({ ...cur, text: cur.text.replace(/\s+/g, " ").trim() });
    cur = null;
  };
  for (const it of items) {
    // Whitespace runs only mark a space: their width can span a gap between separate texts.
    if (!it.str.trim()) {
      if (cur && it.str) (cur as Line).text += " ";
      if (it.hasEOL) close();
      continue;
    }
    const t = multiply(vt, it.transform);
    const size = Math.hypot(t[2], t[3]) || 1;
    const x = t[4];
    const baseline = t[5];
    const right = x + it.width;
    const c = cur as Line | null;
    const sameLine = c && Math.abs(baseline - c.baseline) < Math.max(size, c.size) * 0.4 && x > c.left && x - c.right < Math.max(size, c.size) * 1.5;
    if (c && sameLine) {
      const gap = x - c.right > Math.min(size, c.size) * 0.15 && !/\s$/.test(c.text) && !/^\s/.test(it.str);
      c.text += (gap ? " " : "") + it.str;
      c.right = Math.max(c.right, right);
      c.top = Math.min(c.top, baseline - size);
      c.bottom = Math.max(c.bottom, baseline + size * 0.25);
      c.size = Math.max(c.size, size);
    } else {
      close();
      cur = { left: x, right, top: baseline - size, bottom: baseline + size * 0.25, baseline, size, text: it.str };
    }
    if (it.hasEOL) close();
  }
  close();

  /** lastRight: where the block's last line ends (tells a wrap from a line break). */
  type Block = Omit<Line, "baseline"> & { lastRight: number };
  const blocks: Block[] = [];
  for (const l of lines) {
    const b = blocks[blocks.length - 1];
    const continues =
      b &&
      !BULLET.test(l.text) &&
      Math.abs(l.size - b.size) <= b.size * 0.15 &&
      l.top - b.bottom > -b.size * 0.3 &&
      l.top - b.bottom < b.size * 0.9 &&
      l.left < b.right &&
      l.right > b.left;
    if (b && continues) {
      // A wrap: the line's first word would not have fitted after the previous line.
      // Otherwise the author broke the line (a label over a sub-label): keep it as " / ".
      const firstWord = (l.text.split(" ")[0] || "").length / Math.max(1, l.text.length) * (l.right - l.left);
      const wrapped = b.lastRight + firstWord + b.size * 0.3 >= Math.max(b.right, l.right) - b.size * 0.5;
      b.text += wrapped ? (b.text.endsWith("-") ? "" : " ") + l.text : ` / ${l.text}`;
      b.left = Math.min(b.left, l.left);
      b.right = Math.max(b.right, l.right);
      b.bottom = Math.max(b.bottom, l.bottom);
      b.lastRight = l.right;
    } else {
      blocks.push({ left: l.left, right: l.right, top: l.top, bottom: l.bottom, size: l.size, text: l.text, lastRight: l.right });
    }
  }
  const pct = (v: number, of: number) => Math.round((Math.max(0, Math.min(of, v)) / of) * 1000) / 10;
  return blocks.map((b) => ({
    x: pct(b.left, pageW),
    y: pct(b.top, pageH),
    w: Math.round((pct(b.right, pageW) - pct(b.left, pageW)) * 10) / 10,
    h: Math.round((pct(b.bottom, pageH) - pct(b.top, pageH)) * 10) / 10,
    size: Math.round(b.size * 10) / 10,
    text: b.text,
  }));
}

/** The pdf.js operator codes imageBoxes() reads (pdfjs-dist OPS). */
export interface PdfOps {
  save: number;
  restore: number;
  transform: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  beginGroup: number;
  endGroup: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
}

/** A picture's box on the page, in viewport units (scale 1: pt from the top-left). */
export interface PdfImageBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** The image object pdf.js painted (page.objs), when drawn upright as is: its own pixels can be used. */
  image?: string;
}

/**
 * Where the page draws its pictures: walks the operator list, tracking the
 * transform matrix through save / restore, transforms and form XObjects; each
 * image paints the unit square under the current matrix. `vt` is the viewport
 * transform (scale 1). Image masks (icons, glyph stencils) are not pictures.
 */
export function imageBoxes(fnArray: number[], argsArray: unknown[][], ops: PdfOps, vt: number[]): PdfImageBox[] {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const boxes: PdfImageBox[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] || [];
    if (fn === ops.save || fn === ops.beginGroup) stack.push(ctm);
    else if (fn === ops.restore || fn === ops.endGroup || fn === ops.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === ops.transform) ctm = multiply(ctm, args as number[]);
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm);
      const m = args[0];
      if (Array.isArray(m) && m.length === 6) ctm = multiply(ctm, m as number[]);
    } else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject) {
      const m = multiply(vt, ctm);
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        xs.push(m[0] * u + m[2] * v + m[4]);
        ys.push(m[1] * u + m[3] * v + m[5]);
      }
      // Upright: not rotated or mirrored (image rows run top to bottom on the page).
      const upright = m[1] === 0 && m[2] === 0 && m[0] > 0 && m[3] < 0;
      const id = fn === ops.paintImageXObject && typeof args[0] === "string" && upright ? args[0] : undefined;
      boxes.push({ left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys), ...(id ? { image: id } : {}) });
    }
  }
  return boxes;
}

/**
 * The pictures worth sending: inside the page, not a background (most of the
 * page), not a speck (bullets, rules, tracking pixels), duplicates merged.
 * Sizes are in viewport units of a W×H page.
 */
export function pictureBoxes(boxes: PdfImageBox[], pageW: number, pageH: number, max = 24): PdfImageBox[] {
  const kept: PdfImageBox[] = [];
  for (const raw of boxes) {
    const inside = raw.left >= -1 && raw.top >= -1 && raw.right <= pageW + 1 && raw.bottom <= pageH + 1;
    const b: PdfImageBox = {
      left: Math.max(0, raw.left), top: Math.max(0, raw.top), right: Math.min(pageW, raw.right), bottom: Math.min(pageH, raw.bottom),
      // A picture cut by the page edge is taken from the render (its own pixels would show the hidden part).
      ...(raw.image && inside ? { image: raw.image } : {}),
    };
    const w = b.right - b.left;
    const h = b.bottom - b.top;
    if (w <= 0 || h <= 0) continue;
    const share = (w * h) / (pageW * pageH);
    if (share > 0.6 || share < 0.0012 || Math.min(w, h) < Math.min(pageW, pageH) * 0.015) continue;
    // The same spot drawn twice (an image and its soft mask, a frame): keep one.
    if (kept.some((k) => Math.abs(k.left - b.left) < 2 && Math.abs(k.top - b.top) < 2 && Math.abs(k.right - b.right) < 2 && Math.abs(k.bottom - b.bottom) < 2)) continue;
    kept.push(b);
  }
  // Biggest first when there are too many, then back in reading order.
  return kept
    .sort((a, b) => (b.right - b.left) * (b.bottom - b.top) - (a.right - a.left) * (a.bottom - a.top))
    .slice(0, max)
    .sort((a, b) => a.top - b.top || a.left - b.left);
}
