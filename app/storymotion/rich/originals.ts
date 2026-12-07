/**
 * "Rebuild as original" (011-import-charts-logos): a PowerPoint import never waits for the
 * server to draw the original slides. The drawing goes on in the background (this session
 * only), and the editor can rebuild one slide as a faithful conversion once it is there: the
 * slide's picture (the AI's visual truth, never kept) and the logos cut out of it.
 */
import type { RichDeck, RichFigure, RichSlide } from "./shell.ts";
import type { ArtworkCut } from "./slidePictures.ts";

/** ready: picture and cut-outs are there · drawing: still on their way · none: not in this session. */
export type OriginalsState = "ready" | "drawing" | "none";

export interface Originals {
  /** Whether this deck's original slides are available here. */
  state(deck: RichDeck): OriginalsState;
  /** The original slide n (its position among the imported slides): its picture and cut-outs. */
  get(n: number): Promise<{ page?: string; cuts: ArtworkCut[] }>;
}

/** The asset id of a cut-out of slide n (stable: rebuilding twice reuses it). */
export const cutAssetId = (n: number, cut: ArtworkCut) => `orig-s${n}-${cut.id}`;

/**
 * The deck with slide `id`'s cut-outs added as original pictures (assets + figures with their
 * place), unless the slide already has artwork from the import. Pure.
 */
export function withOriginalArtwork(deck: RichDeck, id: string, n: number, cuts: ArtworkCut[]): RichDeck {
  const slide = deck.slides.find((s) => s.id === id);
  if (!slide || !cuts.length || (slide.figures ?? []).some((f) => f.artwork)) return deck;
  const assets = { ...(deck.assets ?? {}) };
  const added: RichFigure[] = cuts.map((c, k) => {
    const assetId = cutAssetId(n, c);
    assets[assetId] = `data:image/png;base64,${c.data}`;
    return { id: assetId, name: `artwork-${n}-${k + 1}.png`, share: Math.min(1, (c.w * c.h) / 10000), artwork: true, frame: { x: c.x, y: c.y, w: c.w, h: c.h } };
  });
  return {
    ...deck,
    assets,
    slides: deck.slides.map((s) => (s.id === id ? { ...s, figures: [...(s.figures ?? []), ...added] } : s)),
  };
}

/**
 * The cut-outs that do not cover a picture the slide already shows (boxes in % of the slide):
 * a cut-out overlapping one by 30% of the smaller of the two is left out, so the slide's own
 * picture stays visible (a drawn cylinder never hides the logo the AI placed on it).
 */
export function cutsClearOf(cuts: ArtworkCut[], pictures: Array<{ x: number; y: number; w: number; h: number }>): ArtworkCut[] {
  const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return cuts.filter((c) => !pictures.some((p) => overlap(c, p) >= 0.3 * Math.min(c.w * c.h, p.w * p.h)));
}

/** Marks the layer of original artwork laid over a faithful slide. */
export const ART_LAYER = "ipx-art-layer";

/**
 * A faithful slide built before its drawn logos were cut out: the deck lays them over the slide
 * at their exact places (the slide left those areas empty; positions are % of the full slide).
 * Adds the cut-outs as original pictures too. Pure; unchanged when nothing applies.
 */
export function withArtworkOverlay(deck: RichDeck, id: string, n: number, cuts: ArtworkCut[]): RichDeck {
  const slide = deck.slides.find((s) => s.id === id);
  if (!slide || !slide.html || !cuts.length || (slide.tier ?? "A") !== "A" || slide.html.includes(ART_LAYER)) return deck;
  if ((slide.figures ?? []).some((f) => f.artwork)) return deck;
  const next = withOriginalArtwork(deck, id, n, cuts);
  const imgs = cuts
    .map((c) => `<img data-ipx-asset="${cutAssetId(n, c)}" alt="" style="position:absolute;left:${c.x}%;top:${c.y}%;width:${c.w}%;height:${c.h}%;object-fit:contain">`)
    .join("");
  const layer = `\n<div class="${ART_LAYER}" aria-hidden="true" style="position:absolute;inset:0;pointer-events:none;z-index:4">${imgs}</div>`;
  return { ...next, slides: next.slides.map((s) => (s.id === id ? { ...s, html: `${s.html}${layer}` } : s)) };
}

/** The slide's own picture, sent with the rebuild only (never kept with the deck). */
export function pageFigure(n: number, data: string) {
  return { id: `orig-slide${n}`, name: `slide-${n}.jpg`, share: 1, page: true as const, mediaType: "image/jpeg", data };
}

/** Whether a slide can be rebuilt from its original (an imported PowerPoint slide, not a kept one). */
export const canRebuild = (deck: RichDeck, slide: RichSlide | undefined) =>
  !!slide && deck.source?.kind === "pptx" && Number.isInteger(slide.n) && !slide.original;
