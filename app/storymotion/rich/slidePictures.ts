/**
 * The original slides' pictures and their artwork, prepared in the browser for a PowerPoint
 * rebuild (009-faithful-futuristic-import, research R2 and R3).
 *
 * - Slide pictures: each rebuilt slide's page of the PDF the server drew for the picker, as a
 *   JPEG 1280 px wide. The AI sees the original look; the picture is never kept.
 * - Artwork cut-outs: the server's artwork copy (only the shape-drawn icons and logos) comes
 *   drawn twice, on white and on black. From the two, each pixel's colour and transparency are
 *   recovered (difference matting), each artwork box is cut out, trimmed and sent as a PNG.
 *
 * The pure parts (box maths, matting, trimming, sizes) are exported for tests; the drawing
 * itself needs a browser.
 */
import { drawPdfPages, openPdf } from "./pdfSource.ts";

/** Width of a slide picture sent to the AI. */
export const SLIDE_PICTURE_WIDTH = 1280;
/** The artwork pages are drawn twice the stage width, so cut-outs stay sharp at 2×. */
export const ARTWORK_PAGE_WIDTH = 3200;
/** Longest side of a cut-out (px). */
export const MAX_CUT_SIDE = 1200;
/** Largest cut-out sent (bytes of PNG); the server refuses bigger ones. */
export const MAX_CUT_BYTES = 300 * 1024;
/** All pictures of one request (bytes); slide pictures of the last slides are left out first. */
export const MAX_REQUEST_PICTURE_BYTES = 120 * 1024 * 1024;

/** A piece of artwork on a slide (% of the slide), as the outline route sends it. */
export interface ArtworkBox { n: number; page: number; id: string; x: number; y: number; w: number; h: number }
/** A cut-out sent with the rebuild: the box (tightened to the artwork) and the PNG (base64). */
export interface ArtworkCut { n: number; id: string; x: number; y: number; w: number; h: number; data: string }
/** The artwork event of the outline route. */
export interface ArtworkCopy { light: Uint8Array; dark: Uint8Array; pages: number; boxes: ArtworkBox[] }

/** A box in % of the page → whole pixels on a W×H drawing (outward, clamped). */
export function boxToPixels(box: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  const sx = Math.max(0, Math.floor((box.x / 100) * W));
  const sy = Math.max(0, Math.floor((box.y / 100) * H));
  const ex = Math.min(W, Math.ceil(((box.x + box.w) / 100) * W));
  const ey = Math.min(H, Math.ceil(((box.y + box.h) / 100) * H));
  return { sx, sy, sw: Math.max(0, ex - sx), sh: Math.max(0, ey - sy) };
}

/**
 * Difference matting: the same artwork drawn over white (`light`) and over black (`dark`),
 * RGBA, same size → its own colours with transparency. Over white a pixel is a·C + (1−a)·255,
 * over black a·C, so a = 1 − (light − dark)/255 and C = dark / a.
 */
export function matte(light: Uint8ClampedArray, dark: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(light.length));
  for (let i = 0; i < light.length; i += 4) {
    const diff = (light[i] - dark[i] + light[i + 1] - dark[i + 1] + light[i + 2] - dark[i + 2]) / 3;
    const a = Math.max(0, Math.min(1, 1 - diff / 255));
    if (a < 0.02) continue; // transparent (left as 0,0,0,0)
    out[i] = dark[i] / a;
    out[i + 1] = dark[i + 1] / a;
    out[i + 2] = dark[i + 2] / a;
    out[i + 3] = Math.round(a * 255);
  }
  return out;
}

/** The tight box of the pixels that show (alpha above 8), or null when nothing shows. */
export function trimBounds(rgba: Uint8ClampedArray, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** The size a cut-out is stored at: its drawn size, scaled down to MAX_CUT_SIDE on its long side. */
export function cutSize(w: number, h: number, max = MAX_CUT_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Bytes of a base64 string. */
export const b64Bytes = (b64: string) => Math.floor((b64.length * 3) / 4);

/**
 * Keep the request's pictures within MAX_REQUEST_PICTURE_BYTES: cut-outs first (they are small
 * and are kept in the deck), then slide pictures from the first slide on. Slide pictures that do
 * not fit (those of the last slides) are left out: those slides are rebuilt without one.
 */
export function fitPictures<P extends { n: number; data: string }, A extends { data: string }>(pages: P[], cuts: A[], max = MAX_REQUEST_PICTURE_BYTES): { pages: P[]; cuts: A[] } {
  let total = 0;
  const keptCuts: A[] = [];
  for (const c of cuts) {
    if (total + b64Bytes(c.data) > max) break;
    total += b64Bytes(c.data);
    keptCuts.push(c);
  }
  const keptPages: P[] = [];
  for (const p of [...pages].sort((a, b) => a.n - b.n)) {
    if (total + b64Bytes(p.data) > max) break;
    total += b64Bytes(p.data);
    keptPages.push(p);
  }
  return { pages: keptPages, cuts: keptCuts };
}

/** Each slide's picture (pages of the picker's PDF, page k = visible slide k): base64 JPEGs. */
export async function drawSlidePages(pdf: Uint8Array, ns: number[]): Promise<Array<{ n: number; data: string }>> {
  const drawn = await drawPdfPages(pdf, SLIDE_PICTURE_WIDTH, ns);
  return ns.filter((n) => drawn.has(n)).map((n) => ({ n, data: drawn.get(n)!.split(",")[1] }));
}

/** One page of both artwork PDFs drawn at ARTWORK_PAGE_WIDTH, as RGBA canvases. */
async function drawBoth(light: Awaited<ReturnType<typeof openPdf>>, dark: Awaited<ReturnType<typeof openPdf>>, page: number) {
  const draw = async (doc: Awaited<ReturnType<typeof openPdf>>["doc"]) => {
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: ARTWORK_PAGE_WIDTH / base.width });
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    await p.render({ canvas: c, viewport }).promise;
    p.cleanup();
    return c;
  };
  return { light: await draw(light.doc), dark: await draw(dark.doc) };
}

/**
 * The artwork of the slides `ns`, cut out with transparency: one PNG per box, trimmed to the
 * artwork, at most MAX_CUT_SIDE px and MAX_CUT_BYTES. A page that fails is skipped.
 */
export async function cutArtwork(copy: ArtworkCopy, ns: number[]): Promise<ArtworkCut[]> {
  const wanted = new Set(ns);
  const boxes = copy.boxes.filter((b) => wanted.has(b.n));
  if (!boxes.length) return [];
  const light = await openPdf(copy.light);
  const dark = await openPdf(copy.dark);
  const out: ArtworkCut[] = [];
  try {
    for (const page of [...new Set(boxes.map((b) => b.page))]) {
      let both;
      try {
        both = await drawBoth(light, dark, page);
      } catch {
        continue;
      }
      const W = both.light.width, H = both.light.height;
      const lctx = both.light.getContext("2d")!, dctx = both.dark.getContext("2d")!;
      for (const b of boxes.filter((x) => x.page === page)) {
        const { sx, sy, sw, sh } = boxToPixels(b, W, H);
        if (sw < 2 || sh < 2) continue;
        const rgba = matte(lctx.getImageData(sx, sy, sw, sh).data, dctx.getImageData(sx, sy, sw, sh).data);
        const t = trimBounds(rgba, sw, sh);
        if (!t) continue;
        const full = document.createElement("canvas");
        full.width = sw;
        full.height = sh;
        full.getContext("2d")!.putImageData(new ImageData(rgba, sw, sh), 0, 0);
        let data = "";
        for (let max = MAX_CUT_SIDE; max >= 64; max = Math.floor(max * 0.7)) {
          const size = cutSize(t.w, t.h, max);
          const c = document.createElement("canvas");
          c.width = size.w;
          c.height = size.h;
          c.getContext("2d")!.drawImage(full, t.x, t.y, t.w, t.h, 0, 0, size.w, size.h);
          data = c.toDataURL("image/png").split(",")[1];
          if (b64Bytes(data) <= MAX_CUT_BYTES) break;
          data = "";
        }
        if (!data) continue;
        const r2 = (v: number) => Math.round(v * 100) / 100;
        out.push({ n: b.n, id: b.id, x: r2(((sx + t.x) / W) * 100), y: r2(((sy + t.y) / H) * 100), w: r2((t.w / W) * 100), h: r2((t.h / H) * 100), data });
      }
      both.light.width = both.light.height = both.dark.width = both.dark.height = 0;
    }
  } finally {
    await light.task.destroy();
    await dark.task.destroy();
  }
  return out;
}
