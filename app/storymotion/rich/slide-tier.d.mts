/** Types of slide-tier.mjs (009-faithful-futuristic-import, research R1). */
export type Tier = "A" | "B";

export interface SlideSummary {
  words?: number;
  blocks?: number;
  columns?: number;
  pictures?: number;
  smallPictures?: number;
  table?: boolean;
  /** 011: charts on the slide. */
  charts?: number;
  /** 011: filled boxes holding text (cards). */
  cards?: number;
}

export function slideTier(summary: SlideSummary | undefined): { tier: Tier; reason: string };

export const TIER_RULES: Readonly<{
  columns: number;
  columnBlocks: number;
  words: number;
  wordBlocks: number;
  smallPictures: number;
  pictureBlocks: number;
  cards: number;
}>;
