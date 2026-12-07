/**
 * Which way a slide is rebuilt (009-faithful-futuristic-import, research R1):
 *   A — faithful conversion (the original's look, plus one signature animation)
 *   B — redesign (every word, number and picture kept, laid out around one hero element)
 *
 * One rule for both sides: the server pre-sets PowerPoint slides with it (loaded with
 * require(), Node ≥ 22.12), the browser pre-sets PDF slide-deck pages. Plain JavaScript,
 * no imports.
 *
 * @param {{ words?: number, blocks?: number, columns?: number, pictures?: number,
 *           smallPictures?: number, table?: boolean, charts?: number, cards?: number }} summary
 * @returns {{ tier: "A" | "B", reason: string }}
 */
export function slideTier(summary) {
  const s = summary || {};
  const words = s.words || 0;
  const blocks = s.blocks || 0;
  const columns = s.columns || 0;
  const small = s.smallPictures || 0;
  // 011: a chart keeps its data and look, and cards keep their colours and logos: faithful.
  if (s.charts) return { tier: "A", reason: s.charts === 1 ? "a chart" : `${s.charts} charts` };
  if (s.table) return { tier: "B", reason: "a table or a grid of boxes" };
  if ((s.cards || 0) >= TIER_RULES.cards) return { tier: "A", reason: `${s.cards} coloured cards` };
  if (columns >= TIER_RULES.columns && blocks >= TIER_RULES.columnBlocks) return { tier: "B", reason: `${columns} columns, ${blocks} text boxes` };
  if (words >= TIER_RULES.words && blocks >= TIER_RULES.wordBlocks) return { tier: "B", reason: `${words} words in ${blocks} text boxes` };
  if (small >= TIER_RULES.smallPictures && blocks >= TIER_RULES.pictureBlocks) return { tier: "B", reason: `${small} small pictures with ${blocks} text boxes` };
  if (blocks <= 2 && words <= 40) return { tier: "A", reason: s.pictures ? "title and picture" : "title and short text" };
  return { tier: "A", reason: `${blocks} text boxes, ${words} words` };
}

/** The thresholds (research R1, set on the reference deck). */
export const TIER_RULES = Object.freeze({
  columns: 3,
  columnBlocks: 9,
  words: 110,
  wordBlocks: 8,
  smallPictures: 6,
  pictureBlocks: 6,
  /** 011: filled boxes holding text (cards) that keep the original's look. */
  cards: 4,
});
