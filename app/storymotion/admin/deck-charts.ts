/**
 * Pure helpers for the Decks tab charts (no JSX, so `node --test` can load them).
 *
 * Colours follow the template, never its rank in a chart: the server gives each of the five
 * templates most used so far a colour slot (0–4) that holds in every chart and every period; any
 * other template is drawn in the "other" grey. The hues are the Capgemini 2026 accents (cyan,
 * coral, blue, yellow, lavender), with their lightness moved into the band that reads on the dark
 * back-office panel and the slot order chosen so neighbours stay apart for colour-blind readers.
 * The CSS (`.sm-deckstats [data-slot]`) holds the same values; these are for tests and docs.
 */
export const SLOT_COLORS = ["#01A9E1", "#EC705E", "#2A75CA", "#CC8E01", "#8278D0"] as const;
export const OTHER_COLOR = "#64748B";

/** The `data-slot` value of a colour slot: "0"–"4", or "x" for any other template. */
export function slotAttr(slot: number | null | undefined): string {
  return typeof slot === "number" && slot >= 0 && slot < SLOT_COLORS.length ? String(slot) : "x";
}

/** Whole percentages that add up to 100 (largest remainder); all zeros when the total is 0. */
export function percentages(values: number[]): number[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (!total) return values.map(() => 0);
  const exact = values.map((v) => (Math.max(0, v) / total) * 100);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((s, v) => s + v, 0);
  const order = exact.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

/**
 * Donut segments as dashes on one circle: each value's share of `circumference`, less `gap` so a
 * strip of the surface shows between neighbours, and the dash offset that places it clockwise
 * from 12 o'clock (the circle is turned −90°). A lone segment closes the ring, without a gap.
 */
export function donutDashes(values: number[], circumference: number, gap: number): { length: number; offset: number }[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (!total) return values.map(() => ({ length: 0, offset: 0 }));
  const shown = values.filter((v) => v > 0).length;
  let at = 0;
  return values.map((v) => {
    const span = (Math.max(0, v) / total) * circumference;
    const length = v > 0 ? (shown > 1 ? Math.max(0.6, span - gap) : circumference) : 0;
    const seg = { length, offset: -at };
    at += span;
    return seg;
  });
}

type TemplateLike = { id: string | null; name: string; decks: number; slot: number | null; other?: true };

/**
 * Templates for the donut: one segment per coloured template, and the rest (all grey) merged into
 * one "other" segment, so two grey segments never sit side by side looking like one. Most decks
 * first, the grey segment last.
 */
export function donutGroups<T extends TemplateLike>(rows: T[]): { key: string; name: string; decks: number; slot: number | null }[] {
  const coloured = rows.filter((r) => r.slot !== null && r.slot !== undefined);
  const rest = rows.filter((r) => r.slot === null || r.slot === undefined);
  const out = coloured
    .map((r) => ({ key: `t${r.slot}`, name: r.name, decks: r.decks, slot: r.slot }))
    .sort((a, b) => b.decks - a.decks || (a.slot ?? 0) - (b.slot ?? 0));
  const restDecks = rest.reduce((s, r) => s + r.decks, 0);
  if (restDecks > 0) {
    const name = rest.length === 1 && !rest[0].other ? rest[0].name : "Other templates";
    out.push({ key: "other", name, decks: restDecks, slot: null });
  }
  return out.filter((g) => g.decks > 0);
}
