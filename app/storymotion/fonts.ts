import fontList from "./fonts.json" with { type: "json" };

/**
 * The shared font list (fonts.json, also read by the server): Google Fonts, plus three
 * system fonts kept for the Brand panel only (005-admin-templates, research R6, FR-018).
 */
export interface FontEntry {
  name: string;
  fallback: string;
  category?: string;
  weights?: string;
  system?: boolean;
}

/** Fonts offered in the Brand panel (Google Fonts unless `system`). */
export const BRAND_FONTS: FontEntry[] = fontList.fonts.map((f) => ({
  name: f.name,
  fallback: f.fallback,
  category: f.category,
  weights: f.weights,
  ...(f.system ? { system: true } : {}),
}));

/** The fonts an admin can choose for an uploaded template (no system fonts). */
export const TEMPLATE_FONTS = BRAND_FONTS.filter((f) => !f.system);

export const googleFonts = (families: string[]) => `https://fonts.googleapis.com/css2?${families.map((f) => `family=${f}`).join("&")}&display=swap`;

/** CSS font-family value for a font of the list: the font, then its fallback stack. */
export function fontStack(name: string): string {
  const f = BRAND_FONTS.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  return f ? `"${f.name}", ${f.fallback}` : `"${name}", system-ui, sans-serif`;
}

/** The Google Fonts stylesheet for a template's { display, body, mono } font names. */
export function templateFontsHref(fonts: { display: string; body: string; mono: string }): string {
  const seen = new Set<string>();
  const families: string[] = [];
  for (const name of [fonts.display, fonts.body, fonts.mono]) {
    const f = TEMPLATE_FONTS.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
    if (!f || seen.has(f.name)) continue;
    seen.add(f.name);
    families.push(`${f.name.replace(/ /g, "+")}${f.weights ? `:wght@${f.weights}` : ""}`);
  }
  return googleFonts(families);
}

/** Stage fonts (display, body, mono stacks + stylesheet) for font names. */
export function fontsFromNames(fonts: { display: string; body: string; mono: string }) {
  return { display: fontStack(fonts.display), body: fontStack(fonts.body), mono: fontStack(fonts.mono), href: templateFontsHref(fonts) };
}
