/**
 * The template's small pictures on generated slides (012 blind review fix C): social icons, badge
 * logos and similar marks of a template layout are cut from the layout's text-free preview and
 * laid over each slide made in that layout, at their exact places. The AI leaves those places
 * empty (rich-deck.cjs, templateLayoutBlock). The layer is the same one 011 lays over faithful
 * slides, so the slide check, the editor and the export already handle it.
 */
import type { DeckLayout, RichDeck } from "./shell.ts";
import { ART_LAYER } from "./originals.ts";
import { boxToPixels } from "./slidePictures.ts";

type Box = { x: number; y: number; w: number; h: number };
export interface LayoutCut extends Box { data: string }

/** A template picture at most this wide / high (% of the slide) is a mark to lay over, not a photo. */
const MAX_W = 12;
const MAX_H = 15;
/** Below this share of opaque pixels after keying out the background, a crop holds nothing. */
const MIN_OPAQUE = 0.02;

const onSlide = (a: Box) => a.x < 99.5 && a.y < 99.5 && a.x + a.w > 0.5 && a.y + a.h > 0.5;

/** The boxes to cut: small pictures and picture decorations that sit on the slide. */
export function artworkBoxes(layout: Pick<DeckLayout, "areas">): Box[] {
  return (layout.areas || [])
    .filter((a) => a.kind === "picture" || (a.kind === "decoration" && (a as { picture?: boolean }).picture))
    .filter((a) => a.w <= MAX_W && a.h <= MAX_H && onSlide(a))
    .map(({ x, y, w, h }) => ({ x, y, w, h }));
}

/**
 * Make the crop's background transparent: the colour most common along its border, with a soft
 * edge for anti-aliased pixels. Returns the share of pixels left opaque (0 for a flat crop, such
 * as the grey stand-in of an example photo).
 */
export function keyOutBackground(px: Uint8ClampedArray, w: number, h: number): number {
  const counts = new Map<string, number>();
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  for (const i of border) {
    const k = `${px[i * 4] >> 3},${px[i * 4 + 1] >> 3},${px[i * 4 + 2] >> 3}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const [bg] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["0,0,0"];
  const [br, bgc, bb] = bg.split(",").map((v) => Number(v) * 8 + 4);
  let opaque = 0;
  for (let i = 0; i < w * h; i++) {
    const d = Math.hypot(px[i * 4] - br, px[i * 4 + 1] - bgc, px[i * 4 + 2] - bb);
    const a = d <= 24 ? 0 : d >= 72 ? 255 : Math.round(((d - 24) / 48) * 255);
    px[i * 4 + 3] = Math.min(px[i * 4 + 3], a);
    if (px[i * 4 + 3] >= 128) opaque++;
  }
  return opaque / (w * h);
}

/** Cut the layout's small pictures from its text-free preview (browser only). */
export async function cutLayoutArtwork(layout: DeckLayout): Promise<LayoutCut[]> {
  const boxes = artworkBoxes(layout);
  if (!layout.preview || !boxes.length || typeof createImageBitmap === "undefined") return [];
  const res = await fetch(layout.preview);
  if (!res.ok) return [];
  const bmp = await createImageBitmap(await res.blob());
  const out: LayoutCut[] = [];
  for (const box of boxes) {
    const { sx, sy, sw, sh } = boxToPixels(box, bmp.width, bmp.height);
    const p = { x: sx, y: sy, w: sw, h: sh };
    if (p.w < 2 || p.h < 2) continue;
    const c = document.createElement("canvas");
    c.width = p.w;
    c.height = p.h;
    const g = c.getContext("2d");
    if (!g) continue;
    g.drawImage(bmp, p.x, p.y, p.w, p.h, 0, 0, p.w, p.h);
    const img = g.getImageData(0, 0, p.w, p.h);
    if (keyOutBackground(img.data, p.w, p.h) < MIN_OPAQUE) continue;
    g.putImageData(img, 0, 0);
    // The box as cut (whole pixels), so the overlay lands exactly on the template's place.
    out.push({ x: (p.x / bmp.width) * 100, y: (p.y / bmp.height) * 100, w: (p.w / bmp.width) * 100, h: (p.h / bmp.height) * 100, data: c.toDataURL("image/png").split(",")[1] });
  }
  bmp.close?.();
  return out;
}

const pct = (v: number) => Math.round(v * 100) / 100;

/** The deck with the layout's cut-outs laid over slide `id` (once). Pure. */
export function withLayoutArtwork(deck: RichDeck, id: string, layoutId: string, cuts: LayoutCut[]): RichDeck {
  const slide = deck.slides.find((s) => s.id === id);
  if (!slide || !slide.html || !cuts.length || slide.html.includes(ART_LAYER)) return deck;
  const assets = { ...(deck.assets ?? {}) };
  const imgs = cuts
    .map((c, k) => {
      const asset = `lay-${layoutId}-${k + 1}`;
      assets[asset] = `data:image/png;base64,${c.data}`;
      return `<img data-ipx-asset="${asset}" alt="" style="position:absolute;left:${pct(c.x)}%;top:${pct(c.y)}%;width:${pct(c.w)}%;height:${pct(c.h)}%;object-fit:contain">`;
    })
    .join("");
  const layer = `\n<div class="${ART_LAYER}" aria-hidden="true" style="position:absolute;inset:0;pointer-events:none;z-index:4">${imgs}</div>`;
  return { ...deck, assets, slides: deck.slides.map((s) => (s.id === id ? { ...s, html: `${s.html}${layer}` } : s)) };
}
