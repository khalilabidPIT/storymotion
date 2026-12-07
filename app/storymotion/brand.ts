/**
 * Brand primitives shared by templates, the wizard and the rich-deck editor.
 */

/** Audience contexts the wizard offers. */
export const CONTEXTS = ["technical", "commercial", "executive", "mixed"] as const;
export type ContextValue = (typeof CONTEXTS)[number];

export interface Palette {
  bg: string;
  fg: string;
  accent: string;
  accent2: string;
}

/** A template's look: palette, font family and visual style family. */
export interface Theme {
  logoUrl: string | null;
  palette: Palette;
  font: string;
  style?: "executive" | "technical" | "commercial" | "neutral" | "capgemini-group";
}

/**
 * The user's brand overrides on a rich deck (Brand panel). Anything unset falls
 * back to the deck's template.
 */
export interface DeckBrand {
  palette?: Palette;
  /** A font family name from BRAND_FONTS; null = the template's own fonts. */
  font?: string | null;
  logoUrl?: string | null;
  /** Top bar: the deck title at the left (default shown). */
  showDeckTitle?: boolean;
  /** Top bar: the slide's chapter or title at the right (default shown). */
  showSlideLabel?: boolean;
  /** The slide navigation dots at the right edge (default shown). */
  showSlideDots?: boolean;
}

export const isHexColor = (v: unknown): v is string =>
  typeof v === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v);

export function isPalette(v: unknown): v is Palette {
  const p = v as Palette;
  return !!p && isHexColor(p.bg) && isHexColor(p.fg) && isHexColor(p.accent) && isHexColor(p.accent2);
}
