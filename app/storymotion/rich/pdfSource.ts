import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { imageBoxes, pictureBoxes, textBlocks, type PdfBlock, type PdfImageBox } from "./pdfText.ts";

/**
 * Read a PDF in the browser for the sidecar (server/rich-deck.cjs, "PDF import").
 * Loaded on demand (dynamic import from client.ts): pdf.js is big and needs a DOM.
 *
 * - A deck saved as PDF (mostly landscape pages) is rebuilt page by page: each
 *   page's text blocks, with their position, plus a JPEG render of the page that
 *   Claude reads for what the text layer lacks (boxes, arrows, charts), and each
 *   picture on the page (photos, screenshots) cut out of a 2× render, so a slide
 *   can show the original.
 * - A document (portrait pages) is sent as text only and outlined like a story.
 */

export type { PdfBlock };

export interface PdfPage {
  n: number;
  blocks: PdfBlock[];
  /** JPEG render of the page (base64, no data: prefix); slide decks only. */
  image?: string;
  /** The pictures drawn on the page; slide decks only. */
  pictures?: PdfPicture[];
}

export interface PdfPicture {
  /** Top-left corner and size, in % of the page. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** JPEG, or PNG when it has transparent parts (a logo) (base64, no data: prefix). */
  data: string;
  /** Light (white) artwork on a transparent background: it needs a dark backdrop to be seen. */
  light?: boolean;
}

export interface PdfSource {
  fileName: string;
  mode: "slides" | "document";
  pages: PdfPage[];
}

/** Keep in step with MAX_PDF_SLIDES / MAX_PDF_PAGES in server/rich-deck.cjs. */
export const MAX_PDF_SLIDES = 80;
export const MAX_PDF_PAGES = 400;
/** Width of a page render: the slide stage's width. */
const RENDER_WIDTH = 1600;
const JPEG_QUALITY = 0.8;
/** Pictures are cut from a render this many times sharper (small portraits stay crisp)... */
const PICTURE_SCALE = 2;
/** ...capped at this many pixels per side, and per render. */
const MAX_PICTURE_SIDE = 900;
const MAX_RENDER_PIXELS = 16_000_000;

/** pdf.js and its worker, imported on first use (also keeps them out of non-browser bundles). */
async function loadPdfJs() {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

export async function readPdf(file: File, onProgress?: (message: string) => void): Promise<PdfSource> {
  const { getDocument, PasswordException, OPS } = await loadPdfJs();
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    if (e instanceof PasswordException) throw new Error("This PDF is password-protected. Remove the password and import it again.");
    throw new Error(`This file could not be read as a PDF (${(e as Error).message}).`);
  }
  try {
    const total = doc.numPages;
    if (total > MAX_PDF_PAGES) throw new Error(`This PDF has ${total} pages; at most ${MAX_PDF_PAGES} can be imported.`);

    // Landscape pages mean a slide deck.
    let landscape = 0;
    for (let n = 1; n <= total; n++) {
      const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 });
      if (width > height * 1.05) landscape++;
    }
    const mode = landscape * 2 > total ? "slides" : "document";
    if (mode === "slides" && total > MAX_PDF_SLIDES) {
      throw new Error(`This PDF has ${total} pages; at most ${MAX_PDF_SLIDES} can be rebuilt as slides. Split it and import the parts.`);
    }

    const pages: PdfPage[] = [];
    for (let n = 1; n <= total; n++) {
      onProgress?.(`Reading your PDF… page ${n} of ${total}`);
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = content.items.filter((it): it is TextItem => "str" in it);
      const blocks = textBlocks(items, viewport.transform, viewport.width, viewport.height);
      if (mode === "slides") {
        const ops = await page.getOperatorList();
        const boxes = pictureBoxes(imageBoxes(ops.fnArray, ops.argsArray, OPS, viewport.transform), viewport.width, viewport.height);
        pages.push({ n, blocks, ...(await renderPage(page, boxes)) });
      } else {
        pages.push({ n, blocks });
      }
      page.cleanup();
    }
    return { fileName: file.name, mode, pages };
  } finally {
    await task.destroy();
  }
}

/** The page as a JPEG (RENDER_WIDTH wide) and its pictures cut out of a sharper render. */
async function renderPage(page: PDFPageProxy, boxes: PdfImageBox[]): Promise<{ image: string; pictures: PdfPicture[] }> {
  const base = page.getViewport({ scale: 1 });
  const target = RENDER_WIDTH / base.width;
  // Render once at the sharper scale when there are pictures to cut (within the pixel budget).
  const wanted = boxes.length ? target * PICTURE_SCALE : target;
  const scale = Math.min(wanted, Math.sqrt(MAX_RENDER_PIXELS / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const full = document.createElement("canvas");
  full.width = Math.round(viewport.width);
  full.height = Math.round(viewport.height);
  await page.render({ canvas: full, viewport, background: "#ffffff" }).promise;

  const png = (c: HTMLCanvasElement) => {
    const url = c.toDataURL("image/png");
    return url.slice(url.indexOf(",") + 1);
  };
  const jpeg = (c: HTMLCanvasElement) => {
    const url = c.toDataURL("image/jpeg", JPEG_QUALITY);
    return url.slice(url.indexOf(",") + 1);
  };
  const draw = (sx: number, sy: number, sw: number, sh: number, w: number, h: number, fill?: string) => {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const ctx = c.getContext("2d", { willReadFrequently: !fill });
    if (!ctx) throw new Error("this browser cannot draw the PDF pages");
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(full, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  };

  const page1x = draw(0, 0, full.width, full.height, base.width * target, base.height * target);
  const image = jpeg(page1x);
  page1x.width = page1x.height = 0;

  const pct = (v: number, of: number) => Math.round((v / of) * 1000) / 10;
  const pictures = boxes.flatMap((b): PdfPicture[] => {
    const sw = (b.right - b.left) * scale;
    const sh = (b.bottom - b.top) * scale;
    const fit = Math.min(1, MAX_PICTURE_SIDE / Math.max(sw, sh));
    const args = [b.left * scale, b.top * scale, sw, sh, sw * fit, sh * fit] as const;
    const at = { x: pct(b.left, base.width), y: pct(b.top, base.height), w: pct(b.right - b.left, base.width), h: pct(b.bottom - b.top, base.height) };
    // A picture with transparent parts (a logo): its own pixels, as PNG. Cut from the render it would
    // lose what is behind it on the page; a white logo on a dark slide printed without its
    // background would come out white on white.
    const own = b.image ? imageCanvas(page, b.image, MAX_PICTURE_SIDE) : null;
    if (own) {
      const look = pictureLook(own);
      if (look.transparent) {
        const data = look.see ? png(own) : "";
        own.width = own.height = 0;
        return data ? [{ ...at, data, ...(look.light ? { light: true } : {}) }] : []; // nothing visible: skip
      }
      own.width = own.height = 0;
    }
    // Otherwise as the page shows it (round portraits keep their clip).
    const c = draw(...args, "#ffffff");
    const data = jpeg(c);
    c.width = c.height = 0;
    return [{ ...at, data }];
  });
  full.width = full.height = 0;
  return { image, pictures };
}

/**
 * What a cut-out picture looks like: anything drawn at all, with transparent parts
 * (a logo without its backdrop: kept as PNG), and light artwork (white on transparent).
 */
function pictureLook(c: HTMLCanvasElement): { see: boolean; transparent: boolean; light: boolean } {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { see: true, transparent: false, light: false };
  const px = ctx.getImageData(0, 0, c.width, c.height).data;
  let clear = 0;
  let ink = 0;
  let luma = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a < 250) clear++;
    if (a < 128) continue;
    ink++;
    luma += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
  }
  const total = px.length / 4;
  return { see: ink > 0, transparent: clear > total * 0.02, light: ink > 0 && luma / ink > 0.8 };
}

/** An image object of the page (after rendering) on a canvas at most `maxSide` px, or null. */
function imageCanvas(page: PDFPageProxy, id: string, maxSide: number): HTMLCanvasElement | null {
  let obj: { width?: number; height?: number; bitmap?: CanvasImageSource } | null = null;
  try {
    obj = page.objs.has(id) ? page.objs.get(id) : page.commonObjs.has(id) ? page.commonObjs.get(id) : null;
  } catch {
    return null;
  }
  if (!obj || !obj.bitmap || !obj.width || !obj.height) return null;
  const fit = Math.min(1, maxSide / Math.max(obj.width, obj.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(obj.width * fit));
  c.height = Math.max(1, Math.round(obj.height * fit));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(obj.bitmap, 0, 0, c.width, c.height);
  return c;
}

// ---------------------------------------------------------------------------
// Page pictures for the slide picker and kept slides (007-keep-original-slides, R7)
// ---------------------------------------------------------------------------

/** Width of a kept slide's picture: sharp enough for full-screen presenting (SC-005). */
export const KEPT_WIDTH = 2400;
const KEPT_QUALITY = 0.85;
/** Width of picker thumbnails drawn from a converted PowerPoint. */
export const THUMB_WIDTH = 480;
/** Width of the picker's large preview. */
export const PREVIEW_WIDTH = RENDER_WIDTH;

/** Open PDF bytes with pdf.js (a copy: pdf.js detaches the buffer it is given). */
export async function openPdf(data: ArrayBuffer | Uint8Array) {
  const { getDocument } = await loadPdfJs();
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  const task = getDocument({ data: bytes });
  return { task, doc: await task.promise };
}

/** One page drawn `width` px wide, as a JPEG data: URL. */
async function drawPage(page: PDFPageProxy, width: number, quality: number): Promise<string> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(width / base.width, Math.sqrt(MAX_RENDER_PIXELS / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const c = document.createElement("canvas");
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  await page.render({ canvas: c, viewport, background: "#ffffff" }).promise;
  const url = c.toDataURL("image/jpeg", quality);
  c.width = c.height = 0;
  return url;
}

/**
 * Draw pages of a PDF (a PDF import, or a PowerPoint converted on the server) `width` px
 * wide. `pages`: 1-based page numbers (default: all). `onPage` sees each one as it is ready.
 */
export async function drawPdfPages(
  data: ArrayBuffer | Uint8Array,
  width: number,
  pages?: number[],
  onPage?: (n: number, url: string) => void,
): Promise<Map<number, string>> {
  const { task, doc } = await openPdf(data);
  const out = new Map<number, string>();
  try {
    const list = pages ?? Array.from({ length: doc.numPages }, (_, i) => i + 1);
    for (const n of list) {
      if (n < 1 || n > doc.numPages) continue;
      const page = await doc.getPage(n);
      const url = await drawPage(page, width, width >= KEPT_WIDTH ? KEPT_QUALITY : JPEG_QUALITY);
      page.cleanup();
      out.set(n, url);
      onPage?.(n, url);
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/** Pictures of kept pages (KEPT_WIDTH wide, JPEG 0.85), by page number. */
export function keptPictures(data: ArrayBuffer | Uint8Array, pages: number[]): Promise<Map<number, string>> {
  return drawPdfPages(data, KEPT_WIDTH, pages);
}
