/*
 * The font names written into an editable export (008-editable-pptx, research R7, spec FR-007).
 *
 * Order: the deck's Brand panel font (headings and body; code keeps the mono font) → the uploaded template version's original
 * PowerPoint names (`substitutes`, else its `fonts`) → the built-in template's CSS tokens as they
 * are → Arial / Consolas when nothing resolves. Notes say where the written font differs from
 * the one the slide was drawn in, and which fonts Office does not include.
 */

const FALLBACK = { display: "Arial", body: "Arial", mono: "Consolas" };
const ROLES = ["display", "body", "mono"];

/** Fonts that ship with Microsoft Office on Windows and macOS (lower case). */
const OFFICE_FONTS = new Set([
  "arial", "arial black", "arial narrow", "aptos", "aptos display", "aptos narrow", "book antiqua", "bookman old style",
  "calibri", "calibri light", "cambria", "candara", "century gothic", "comic sans ms", "consolas", "constantia", "corbel",
  "courier new", "franklin gothic medium", "garamond", "georgia", "gill sans mt", "impact", "lucida console",
  "lucida sans unicode", "palatino linotype", "segoe ui", "segoe ui light", "segoe ui semibold", "segoe ui semilight",
  "tahoma", "times new roman", "trebuchet ms", "verdana", "symbol", "wingdings", "webdings", "cascadia code", "cascadia mono",
]);

/** Fonts with the same metrics, so lines break in the same places (lower case → group). */
const METRIC_GROUPS = [
  ["arial", "arimo", "liberation sans", "helvetica"],
  ["times new roman", "tinos", "liberation serif"],
  ["courier new", "cousine", "liberation mono"],
  ["calibri", "carlito"],
  ["cambria", "caladea"],
];

const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "emoji", "math"]);

/** The first family of a CSS font stack, unquoted (generic families are skipped), or null. */
function firstFamily(stack) {
  if (typeof stack !== "string") return null;
  for (const raw of stack.split(",")) {
    const name = raw.trim().replace(/^["']|["']$/g, "").trim();
    if (name && !GENERIC.has(name.toLowerCase())) return name;
  }
  return null;
}

const lower = (s) => String(s || "").trim().toLowerCase();

function metricCompatible(a, b) {
  const x = lower(a), y = lower(b);
  if (x === y) return true;
  return METRIC_GROUPS.some((g) => g.includes(x) && g.includes(y));
}

const isOfficeFont = (name) => OFFICE_FONTS.has(lower(name));

/**
 * { display, body, mono, notes, wideRoles }.
 *   doc         — the deck's editing data from the exported HTML (`ipx-data` → doc): templateId, templateVersion, brand
 *   tokens      — the CSS font stacks the page drew with: { display, body, mono }
 *   templateLook(id, version) — the uploaded template version's look, or null (built-in or unknown)
 */
function exportFonts({ doc, tokens, templateLook }) {
  const drawn = Object.fromEntries(ROLES.map((r) => [r, firstFamily(tokens && tokens[r])]));
  const written = {};
  const brandFont = doc && doc.brand && typeof doc.brand.font === "string" && doc.brand.font.trim();
  const look = doc && doc.templateId && typeof templateLook === "function" ? templateLook(doc.templateId, doc.templateVersion) : null;
  for (const role of ROLES) {
    let name = null;
    // The Brand panel font replaces the heading and body fonts, as it does in the deck; code keeps the mono font.
    if (brandFont && role !== "mono") name = brandFont;
    else if (look) name = (look.substitutes && look.substitutes[role]) || firstFamily(look.fonts && look.fonts[role]);
    else name = drawn[role];
    written[role] = name || FALLBACK[role];
  }
  const notes = [];
  const wideRoles = new Set();
  for (const role of ROLES) {
    const from = drawn[role];
    const to = written[role];
    if (from && !metricCompatible(from, to)) {
      notes.push({ kind: "font", role, from, to });
      notes.push({ kind: "font-metrics", role, from, to });
      wideRoles.add(role);
    }
  }
  for (const name of new Set(ROLES.map((r) => written[r]))) {
    if (!isOfficeFont(name)) notes.push({ kind: "font-not-office", name });
  }
  return { ...written, notes, wideRoles };
}

module.exports = { exportFonts, firstFamily, metricCompatible, isOfficeFont, FALLBACK };
