/**
 * The slide picker's data (007-keep-original-slides): one entry per source slide of a
 * PowerPoint or PDF slide deck, with the person's choice. Browser only, never stored.
 * See specs/007-keep-original-slides/data-model.md ("Source slide"); 009 adds the tier.
 */
import { slideTier, type SlideSummary, type Tier } from "./slide-tier.mjs";

export type { Tier };

export interface SourceSlide {
  /** Position among the imported slides; the id used in `rebuild`. */
  n: number;
  /** Number shown in the picker (the file's own slide number, or the PDF page). */
  label: number;
  /** Read title, or "" (shown as "Slide {label}"). */
  title: string;
  /** Small picture (data: URL); undefined while loading or when not available. */
  preview?: string;
  /** False when no picture can be made for this slide: it can only be rebuilt. */
  keepable: boolean;
  choice: "rebuild" | "keep";
  /** 009: how a rebuilt slide is rebuilt: A faithful, B redesign (the person's choice). */
  tier?: Tier;
  /** The automatic choice, for "Reset". */
  autoTier?: Tier;
  /** Why the automatic choice (shown on hover), e.g. "3 columns, 14 text boxes". */
  tierReason?: string;
}

export const slideName = (s: Pick<SourceSlide, "title" | "label">) => s.title.trim() || `Slide ${s.label}`;

export function pickerCounts(slides: SourceSlide[]): { rebuilt: number; kept: number } {
  const kept = slides.filter((s) => s.choice === "keep").length;
  return { rebuilt: slides.length - kept, kept };
}

/** Tick or untick every slide; a slide that cannot be kept always stays rebuilt. */
export function setAll(slides: SourceSlide[], choice: SourceSlide["choice"]): SourceSlide[] {
  return slides.map((s) => ({ ...s, choice: choice === "keep" && s.keepable ? "keep" : "rebuild" }));
}

/** Set one slide's choice (ignored for a slide that cannot be kept). */
export function setChoice(slides: SourceSlide[], n: number, choice: SourceSlide["choice"]): SourceSlide[] {
  return slides.map((s) => (s.n === n ? { ...s, choice: choice === "keep" && s.keepable ? "keep" : "rebuild" } : s));
}

/** Set one slide's tier (009); "auto" restores the automatic choice. */
export function setTier(slides: SourceSlide[], n: number, tier: Tier | "auto"): SourceSlide[] {
  return slides.map((s) => (s.n === n ? { ...s, tier: tier === "auto" ? s.autoTier ?? "A" : tier } : s));
}

/**
 * What the generation request needs: positions to rebuild and keep, whether slide 1 is kept,
 * and the tier of each rebuilt slide (aligned with `rebuild`; 009).
 */
export function requestParts(slides: SourceSlide[]): { rebuild: number[]; keepNs: number[]; titleFromFile: boolean; tiers: Tier[] } {
  const ordered = [...slides].sort((a, b) => a.n - b.n);
  const keepNs = ordered.filter((s) => s.choice === "keep").map((s) => s.n);
  const rebuilt = ordered.filter((s) => s.choice !== "keep");
  return {
    rebuild: rebuilt.map((s) => s.n),
    keepNs,
    titleFromFile: keepNs.includes(ordered[0]?.n ?? 1),
    tiers: rebuilt.map((s) => s.tier ?? s.autoTier ?? "A"),
  };
}

export function nothingToRebuild(slides: SourceSlide[]): boolean {
  return slides.length > 0 && slides.every((s) => s.choice === "keep");
}

/** A PDF page's title, read like the server does: the biggest text in the upper part. */
export function pdfPageTitle(blocks: Array<{ y: number; size: number; text: string }>): string {
  const heading = blocks
    .filter((b) => b.y < 45 && b.text.trim().length >= 3 && !/^[\d\W]+$/.test(b.text.trim()))
    .sort((a, b) => b.size - a.size || a.y - b.y)[0] ?? blocks[0];
  return heading ? heading.text.replace(/\s+/g, " ").trim().slice(0, 120) : "";
}

/** Groups of values within `tol` of each other; the size of each group. */
function clusterSizes(values: number[], tol: number): number[] {
  const sizes: number[] = [];
  let start: number | null = null;
  for (const v of [...values].sort((a, b) => a - b)) {
    if (start === null || v - start > tol) { sizes.push(1); start = v; }
    else sizes[sizes.length - 1]++;
  }
  return sizes;
}

/**
 * The tier summary of a PDF page (009, data-model "Slide summary"), from its text blocks and
 * pictures (% of the page): the same fields the server reads from a PowerPoint slide.
 */
export function pdfSlideSummary(blocks: Array<{ x: number; y: number; text: string }>, pictures: Array<{ w: number; h: number }> = []): SlideSummary {
  const texts = blocks.filter((b) => b.text && b.text.trim());
  const words = texts.reduce((n, b) => n + b.text.trim().split(/\s+/).length, 0);
  const columns = clusterSizes(texts.map((b) => b.x), 2).filter((c) => c >= 3).length;
  const rows = clusterSizes(texts.map((b) => b.y), 2).filter((c) => c >= 3).length;
  return {
    words,
    blocks: texts.length,
    columns,
    pictures: pictures.length,
    smallPictures: pictures.filter((q) => (q.w * q.h) / 10000 <= 0.03).length,
    table: columns >= 3 && rows >= 3,
  };
}

/**
 * Read a PDF for the picker as soon as it is chosen (research R5). A slide deck gives one
 * entry per page, with its page render as preview; a document (portrait pages) gives null,
 * so no picker is shown. The result is reused by generation (not read twice).
 */
export async function loadPdfSlides(file: File, onProgress?: (message: string) => void) {
  const { readPdf } = await import("./pdfSource.ts");
  const read = await readPdf(file, onProgress);
  if (read.mode !== "slides") return null;
  const slides: SourceSlide[] = read.pages.map((p) => {
    const { tier, reason } = slideTier(pdfSlideSummary(p.blocks, p.pictures));
    return {
      n: p.n,
      label: p.n,
      title: pdfPageTitle(p.blocks),
      preview: p.image ? `data:image/jpeg;base64,${p.image}` : undefined,
      keepable: !!p.image,
      choice: "rebuild",
      tier,
      autoTier: tier,
      tierReason: reason,
    };
  });
  return { read, slides };
}

/** What the picker says when a PowerPoint's slides cannot be drawn (no slide can be kept). */
export const UNAVAILABLE_MESSAGES: Record<string, string> = {
  no_renderer: "Previews not available on this server — slides can only be rebuilt.",
  failed: "The slides could not be drawn as pictures — they can only be rebuilt.",
  timeout: "Drawing the slides took too long — they can only be rebuilt.",
  mismatch: "The slide pictures did not line up with the slides — they can only be rebuilt.",
  too_many: "This file has too many slides to keep originals (at most 80) — slides can only be rebuilt.",
};

/** Picker entries for a PowerPoint's outline: nothing keepable until its pictures arrive. */
export function outlineSlides(outline: Array<{ n: number; label: number; title: string; tier?: Tier; tierReason?: string }>): SourceSlide[] {
  return outline.map((s) => {
    const tier: Tier = s.tier === "B" ? "B" : "A";
    return { n: s.n, label: s.label, title: s.title, keepable: false, choice: "rebuild", tier, autoTier: tier, ...(s.tierReason ? { tierReason: s.tierReason } : {}) };
  });
}

/** Add previews (by n): a slide with a picture becomes keepable; choices already made stay. */
export function withPreviews(slides: SourceSlide[], previews: Map<number, string>): SourceSlide[] {
  return slides.map((s) => (previews.has(s.n) ? { ...s, preview: previews.get(s.n), keepable: true } : s));
}
