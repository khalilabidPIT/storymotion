/**
 * Template fonts (005-admin-templates, research R6, FR-018): every template font is a free
 * web font from app/storymotion/fonts.json. A font the uploaded file names is used as is
 * when it is in that list; otherwise its closest free font is proposed and the original
 * name is kept so the editor can show "substitute for <original>".
 *
 * System fonts (Arial, Calibri, Georgia) are in the list for the Brand panel only: here
 * they are ignored, so they always get their substitute (Arial → Arimo).
 */
const catalogue = require("../../app/storymotion/fonts.json");

const FONTS = catalogue.fonts.filter((f) => !f.system);
const BY_NAME = new Map(FONTS.map((f) => [f.name.toLowerCase(), f]));

/** The fonts an admin may choose for a template, in list order. */
const templateFonts = () => FONTS.map((f) => ({ name: f.name, category: f.category, fallback: f.fallback }));

/** Whether `name` is a template font (exact name, any case). */
const isCatalogueFont = (name) => typeof name === "string" && BY_NAME.has(name.trim().toLowerCase());

/** The catalogue spelling of a template font name, or null. */
const canonicalFont = (name) => (isCatalogueFont(name) ? BY_NAME.get(name.trim().toLowerCase()).name : null);

/** The category a font name suggests, for an unknown font. */
function categoryOf(name) {
  const n = name.toLowerCase();
  if (/mono|code|courier|consol/.test(n)) return "mono";
  if (/serif|times|garamond|georgia|roman|cambria|book antiqua|palatino/.test(n) && !/sans/.test(n)) return "serif";
  return "sans";
}

/**
 * The template font to use for `name` (as the file spells it).
 * → { font, substitutedFrom? }; an empty name gets the sans default without a substitute note.
 */
function pickFont(name, { kind = null } = {}) {
  const original = typeof name === "string" ? name.trim() : "";
  if (!original) return { font: catalogue.defaults[kind === "mono" ? "mono" : "sans"] };
  // "Ubuntu Medium" is Ubuntu: the weight is a style, not another family.
  const exact = canonicalFont(original) || canonicalFont(original.replace(/\s+(Thin|ExtraLight|Light|Regular|Book|Medium|SemiBold|Semibold|DemiBold|Bold|ExtraBold|Black|Heavy)$/i, ""));
  if (exact) return { font: exact };
  const lower = original.toLowerCase();
  const words = lower.split(/\s+/);
  const sub = catalogue.substitutes[lower] || catalogue.substitutes[words.slice(0, 2).join(" ")] || catalogue.substitutes[words[0]];
  if (sub) return { font: sub, substitutedFrom: original };
  // A family that is in the list under its first words ("Ubuntu Medium", "Inter Display").
  const prefix = canonicalFont(words.slice(0, 2).join(" ")) || canonicalFont(words[0]);
  if (prefix) return { font: prefix, substitutedFrom: original };
  return { font: catalogue.defaults[kind === "mono" ? "mono" : categoryOf(original)], substitutedFrom: original };
}

/** CSS font-family value for a template font: the font, then its fallback stack. */
function fontStack(name) {
  const f = BY_NAME.get(String(name).toLowerCase());
  return f ? `"${f.name}", ${f.fallback}` : `"${name}", system-ui, sans-serif`;
}

/** The Google Fonts stylesheet URL for a template's { display, body, mono }. */
function fontsHref(fonts) {
  const seen = new Set();
  const families = [];
  for (const name of [fonts.display, fonts.body, fonts.mono]) {
    const f = BY_NAME.get(String(name || "").toLowerCase());
    if (!f || seen.has(f.name)) continue;
    seen.add(f.name);
    families.push(`family=${f.name.replace(/ /g, "+")}${f.weights ? `:wght@${f.weights}` : ""}`);
  }
  return `https://fonts.googleapis.com/css2?${families.join("&")}&display=swap`;
}

module.exports = { pickFont, isCatalogueFont, canonicalFont, templateFonts, fontsHref, fontStack, catalogue };
