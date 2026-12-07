import { getTemplate } from "../templates.ts";
import type { DeckBrand, Palette } from "../brand.ts";
import { BRAND_FONTS, fontsFromNames, googleFonts } from "../fonts.ts";

/**
 * Rich deck shell — the deterministic half of a rich deck.
 *
 * Rich decks used to be one monolithic HTML file written by Claude in a single
 * 5–10 minute run. Now the AI only authors each slide's CONTENT (an HTML
 * fragment, generated in parallel and streamed in as each finishes), and this
 * module supplies everything else: the 1600×900 scaled stage, navigation,
 * header chrome, theme tokens, a themed component vocabulary, reveal / count-up
 * animation hooks and the runtime that mounts slide fragments.
 *
 * The same runtime powers the live preview (slides arrive over postMessage while
 * generation continues) and the exported single-file HTML (slides embedded as
 * JSON), so what the user sees is exactly what they export.
 */

export type RichSlideStatus = "pending" | "ready" | "error";

export interface RichSlide {
  /** Stable id; the runtime scopes the slide's CSS with a key derived from it. */
  id: string;
  title: string;
  chapter?: string;
  /** Layout hint from the outline (e.g. "cards", "timeline"). */
  layout?: string;
  status: RichSlideStatus;
  /** What the slide must say (from the outline / source slide); used to retry it. */
  brief?: string;
  /** Original pictures of an imported slide (data lives in deck.assets): sent to Claude on retry / AI edit. */
  figures?: RichFigure[];
  /** Things to double-check on this slide (diagram connections that may be wrong, doubts from tracing). */
  review?: string[];
  /** The slide's HTML fragment (may contain one scoped <style> and one <script>). */
  html?: string;
  error?: string;
  /**
   * A kept slide (007-keep-original-slides): the original slide or page as one picture,
   * never sent to the AI. Its html is a single <img class="ipx-original-img">. See
   * specs/007-keep-original-slides/data-model.md.
   */
  original?: SlideOrigin;
  /**
   * 009: how an imported slide is rebuilt: A faithful conversion, B redesign. Optional and
   * additive: decks saved before 009 have none (read as A for PowerPoint / PDF slide decks).
   */
  tier?: "A" | "B";
  /** 011: an imported slide's position among the source's slides (to rebuild it from its original). */
  n?: number;
  /** 012: the template layout the slide uses (an id of the deck's `layouts`), and who chose it. */
  layoutId?: string;
  layoutBy?: "ai" | "person";
}

/** 012: a layout of the template's library, as the deck keeps it (what people may see of it). */
export interface DeckLayout {
  id: string;
  name: string;
  purpose: string;
  kinds: string[];
  theme?: string;
  areas: Array<{ kind: "title" | "text" | "picture" | "figure" | "decoration"; x: number; y: number; w: number; h: number; picture?: boolean }>;
  /** The text-free preview's URL, or null. */
  preview: string | null;
}

/** Where a kept slide came from: the source file and its number there. */
export interface SlideOrigin {
  fileName: string;
  /** Position among the imported slides (visible PowerPoint slides, or PDF pages). */
  n: number;
  /** Number shown to people: the file's own slide number (counts hidden slides) or the page. */
  label: number;
}

/** A picture from the source PowerPoint, by asset id. */
export interface RichFigure {
  id: string;
  name: string;
  /** Share of the original slide it covered (0–1). */
  share: number;
  /** A render of the whole original PDF page: a reference for the AI, never shown on the slide. */
  page?: boolean;
  /** 009: artwork cut out of the original slide (an icon or logo drawn with shapes): kept, never redrawn. */
  artwork?: boolean;
  /** 009: its place on the original slide, % of the slide. */
  frame?: { x: number; y: number; w: number; h: number };
}

/**
 * The structure of a diagram picture, traced by the sidecar (server/diagram.cjs):
 * slides redraw it from this and are checked against it.
 */
export interface DiagramSpec {
  containers: Array<{ id: string; label: string; contains: string[] }>;
  nodes: Array<{ id: string; label: string; kind: string; container: string | null }>;
  edges: Array<{ from: string; to: string; style: "solid" | "dashed"; arrow: "end" | "start" | "both" | "none"; label: string | null; endsOn?: string | null }>;
  /** Connections the tracing was not sure about. */
  unclear: string[];
  /** Made of icons, logos or artwork a redraw cannot reproduce: shown as the original. */
  artwork?: boolean;
}

/** Where a deck came from, so it can be regenerated (also after a reload). */
export type RichSourceMeta =
  | { kind: "story"; story: string; slideCount?: number; extra?: string }
  | { kind: "pptx"; fileName: string; extra?: string }
  | { kind: "html"; fileName: string; extra?: string }
  | { kind: "pdf"; fileName: string; extra?: string };

export interface RichDeck {
  title: string;
  templateId: string;
  slides: RichSlide[];
  /** Brand panel overrides; unset values fall back to the template. */
  brand?: DeckBrand;
  source?: RichSourceMeta;
  /** Original pictures by asset id, as data: URLs. Slides show one with <img data-ipx-asset="id">. */
  assets?: Record<string, string>;
  /** Traced diagram structures by asset id (null = the picture is not a diagram). */
  specs?: Record<string, DiagramSpec | null>;
  /** The look of the uploaded template version this deck was made with (005, FR-009). */
  look?: DeckLook;
  /** That template version, sent with every AI request so the server uses its guide. */
  templateVersion?: number;
  /**
   * 012: the template's layout library the deck was made with (FR-012): later library edits
   * never change it. Missing for built-in and HTML templates (the ten generic layouts).
   */
  layouts?: DeckLayout[];
}

/** Version of the editing data embedded in exported decks (see rich/importHtml.ts). */
export const DECK_DOC_VERSION = 1;

/** Placeholder the AI writes instead of the slide id in scoped CSS / keyframes. */
export const SCOPE_TOKEN = "IPXID";

/** Fonts + headline treatment per template, for the shell and the AI style brief. */
export interface RichFonts {
  display: string;
  body: string;
  mono: string;
  /** Google Fonts stylesheet URL (fonts degrade to system fallbacks offline). */
  href: string;
  /** Headline treatment, e.g. an expanded width for Archivo. */
  headline?: { stretch?: string; weight?: number };
}

const MONO_STACK = '"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';

export const DEFAULT_RICH_FONTS: RichFonts = {
  display: '"Inter", "Segoe UI", system-ui, sans-serif',
  body: '"Inter", "Segoe UI", system-ui, sans-serif',
  mono: MONO_STACK,
  href: googleFonts(["Inter:wght@400;500;600;700;800", "JetBrains+Mono:wght@400;500;600"]),
};

/**
 * Fonts offered in the Brand panel and for templates: the shared font list (../fonts.ts,
 * over fonts.json, also read by the server). Re-exported here for existing callers.
 */
export { BRAND_FONTS, TEMPLATE_FONTS, fontStack, templateFontsHref } from "../fonts.ts";

/** RichFonts for a template given as font names (uploaded templates). */
export function richFontsOf(fonts: { display: string; body: string; mono: string }): RichFonts {
  return fontsFromNames(fonts);
}

/** Where a template's logo shows on generated slides (005-admin-templates, FR-019). */
export type LogoPlacement = "title_closing" | "corner" | "none";

/**
 * The look a deck made with an uploaded template keeps (research R8, FR-009): it never
 * changes when the template does. The logo is a data: URL so exports work offline.
 */
export interface DeckLook {
  version: number;
  name: string;
  palette: Palette;
  fonts: RichFonts;
  logo: { url: string; placement: LogoPlacement } | null;
}

/** Relative luminance of a #rgb / #rrggbb colour (0 = black, 1 = white). */
export function luminance(hex: string): number {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isLightPalette(palette: Palette): boolean {
  return luminance(palette.bg) > 0.5;
}

/** The deck's effective look: template defaults with the Brand panel overrides applied. */
export interface ResolvedBrand {
  palette: Palette;
  fonts: RichFonts;
  logoUrl: string | null;
  /** Where the logo shows: a Brand-panel logo is on every slide (corner). */
  logoPlacement: LogoPlacement;
  light: boolean;
}

/** What resolveBrand reads from a deck. */
export type BrandSource = Pick<RichDeck, "templateId" | "brand"> & { look?: DeckLook };

/**
 * The deck's look, in order of precedence: the Brand panel overrides, then the deck's own
 * look snapshot (uploaded templates, FR-009), then the template.
 */
export function resolveBrand(deck: BrandSource): ResolvedBrand {
  const template = getTemplate(deck.templateId);
  const look = deck.look;
  const palette = deck.brand?.palette ?? look?.palette ?? template.theme.palette;
  let fonts = look?.fonts ?? template.rich?.fonts ?? DEFAULT_RICH_FONTS;
  const chosen = deck.brand?.font ? BRAND_FONTS.find((f) => f.name === deck.brand!.font) : undefined;
  if (chosen) {
    const family = `"${chosen.name}", ${chosen.fallback}`;
    const families = ["JetBrains+Mono:wght@400;500;600"];
    if (!chosen.system) families.unshift(`${chosen.name.replace(/ /g, "+")}:wght@400;500;600;700;800`);
    fonts = { display: family, body: family, mono: MONO_STACK, href: googleFonts(families) };
  }
  // A Brand-panel logo keeps today's behaviour (every slide); else the template's choice.
  const brandLogo = deck.brand?.logoUrl ?? null;
  const logoUrl = brandLogo ?? (look?.logo && look.logo.placement !== "none" ? look.logo.url : null);
  const logoPlacement: LogoPlacement = brandLogo ? "corner" : look?.logo?.placement ?? "corner";
  return { palette, fonts, logoUrl, logoPlacement, light: isLightPalette(palette) };
}

/** CSS custom properties for the stage. */
export function themeTokens({ palette, fonts, light }: ResolvedBrand): string {
  const { bg, fg, accent, accent2 } = palette;
  return [
    `--bg:${bg}`,
    `--fg:${fg}`,
    `--accent:${accent}`,
    `--accent2:${accent2}`,
    `--muted:color-mix(in srgb, ${fg} ${light ? 62 : 58}%, ${bg})`,
    `--faint:color-mix(in srgb, ${fg} 35%, ${bg})`,
    `--line:color-mix(in srgb, ${fg} ${light ? 13 : 12}%, transparent)`,
    `--line2:color-mix(in srgb, ${fg} ${light ? 22 : 20}%, transparent)`,
    light
      ? `--panel:color-mix(in srgb, #ffffff 82%, ${bg})`
      : `--panel:color-mix(in srgb, ${fg} 4%, transparent)`,
    light
      ? `--shadow:0 28px 70px -34px color-mix(in srgb, ${fg} 34%, transparent)`
      : `--shadow:0 0 60px color-mix(in srgb, ${accent} 12%, transparent)`,
    `--glow:color-mix(in srgb, ${accent} ${light ? 18 : 30}%, transparent)`,
    `--grad:linear-gradient(100deg, ${accent} 0%, ${accent2} 100%)`,
    `--grad-soft:linear-gradient(120deg, color-mix(in srgb, ${accent} 12%, transparent), color-mix(in srgb, ${accent2} 10%, transparent))`,
    `--on-accent:${light ? "#ffffff" : bg}`,
    `--font-display:${fonts.display}`,
    `--font-body:${fonts.body}`,
    `--font-mono:${fonts.mono}`,
    `--display-stretch:${fonts.headline?.stretch ?? "100%"}`,
    ...(fonts.headline?.weight ? [`--display-weight:${fonts.headline.weight}`] : []),
    `color-scheme:${light ? "light" : "dark"}`,
  ].join(";");
}

/** What the runtime needs to (re)apply the brand: used at load and on every sync. */
export function brandPayload(deck: BrandSource) {
  const brand = resolveBrand(deck);
  return {
    tokens: themeTokens(brand),
    fontHref: brand.fonts.href,
    logoUrl: brand.logoUrl,
    logoPlacement: brand.logoPlacement,
    showTitle: deck.brand?.showDeckTitle !== false,
    showLabel: deck.brand?.showSlideLabel !== false,
    showDots: deck.brand?.showSlideDots !== false,
  };
}

/**
 * The component vocabulary the AI is told about (keep in sync with SHELL_CSS).
 * Shared with the sidecar prompt via the generation request.
 */
export const COMPONENT_GUIDE = `Layout: .stack (vertical flow, gap 24px) · .row (horizontal, gap 24px, centered) · .split (two equal columns, centered) · .split-wide (60/40 columns) · .cols-2 / .cols-3 / .cols-4 (equal grid) · .center (centered text + items) · .grow (fill remaining space) · .end (push to bottom)
Type: .kicker (mono uppercase label; put a number in <b>04</b> for a pill badge) · .title (hero headline, ~104px) · .h2 (slide headline, ~64px) · .h3 (card heading) · .lead (large muted sub-line, ≤ 2 lines) · .muted · .small · .mono · .grad (gradient emphasis text — use on ONE phrase per headline) · .statement (huge centered declaration)
Blocks: .panel (themed glass card) · .card (padded panel; put an .h3 + <p> inside) · .icon (rounded badge for an emoji or inline <svg>) · .chip / .chips (small mono tags) · .list (bullets with accent dots; use <ul class="list">) · .checks (✓ list) · .quote (pull quote) · .divider (thin line)
Data: .metric (a stat block) containing .metric-value (huge gradient number) + .metric-label · .bar (progress bar: <div class="bar" style="--v:72%"></div>) · .placeholder (dashed box for a figure that is NOT in the source)
Flow: .timeline containing .step elements (each: <b>label</b> + .h3 + <p>) — horizontal with a connector line
Visual: .visual (a framed area for your own inline SVG / CSS illustration) · .shot (frame for an ORIGINAL picture, only when given an asset id: <figure class="shot"><img data-ipx-asset="ID" alt="…"></figure>) · .orb (glowing accent orb with rotating rings — the deck's signature motif)`;

/** Base stylesheet for the stage, chrome and component vocabulary. */
const SHELL_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);overflow:hidden}
body{font-family:var(--font-body);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
#ipx-viewport{position:fixed;inset:0;overflow:hidden;background:var(--bg)}
#ipx-stage{position:absolute;left:50%;top:50%;width:1600px;height:900px;overflow:hidden;transform-origin:center center;transform:translate(-50%,-50%);background:var(--bg)}
.ipx-ambient{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.ipx-ambient i{position:absolute;border-radius:50%;filter:blur(90px);opacity:.55;animation:ipx-drift 26s ease-in-out infinite alternate}
.ipx-ambient i:nth-child(1){width:720px;height:720px;left:-220px;top:-260px;background:var(--glow)}
.ipx-ambient i:nth-child(2){width:620px;height:620px;right:-200px;bottom:-240px;background:color-mix(in srgb,var(--accent2) 22%,transparent);animation-duration:32s}
.ipx-ambient i:nth-child(3){width:420px;height:420px;left:46%;top:38%;background:color-mix(in srgb,var(--accent) 10%,transparent);animation-duration:38s}
.ipx-grid{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:64px 64px;opacity:.35;mask-image:radial-gradient(ellipse at 50% 40%,#000 0%,transparent 75%)}
@keyframes ipx-drift{to{transform:translate(60px,40px) scale(1.08)}}

.ipx-top{position:absolute;left:64px;right:64px;top:36px;display:flex;align-items:center;justify-content:space-between;z-index:5;font:500 13px/1 var(--font-mono);letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
.ipx-brand{display:flex;align-items:center;gap:12px;color:var(--fg);letter-spacing:.08em;font-weight:600;max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ipx-brand::before{content:"";width:12px;height:12px;border-radius:50%;flex:none;background:var(--grad);box-shadow:0 0 16px var(--accent)}
.ipx-brand.has-logo::before{display:none}
.ipx-logo{height:30px;width:auto;max-width:180px;object-fit:contain;flex:none}
.ipx-brand-name{overflow:hidden;text-overflow:ellipsis}
.ipx-where b{color:var(--fg);font-weight:600}
.ipx-dots{position:absolute;right:40px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:12px;z-index:5}
.ipx-dots button{width:12px;height:12px;padding:0;border-radius:50%;border:1.5px solid var(--line2);background:transparent;cursor:pointer;transition:all .3s}
.ipx-dots button.ready{border-color:var(--muted)}
.ipx-dots button.pending{border-style:dashed;animation:ipx-pulse 1.6s ease-in-out infinite}
.ipx-dots button.error{border-color:#e5484d}
.ipx-dots button.on{background:var(--accent);border-color:var(--accent);box-shadow:0 0 14px var(--accent);transform:scale(1.25)}
@keyframes ipx-pulse{50%{opacity:.35}}
.ipx-rail{position:absolute;left:24px;right:24px;bottom:8px;display:flex;align-items:center;gap:18px;z-index:5;font:500 10px/1 var(--font-mono);letter-spacing:.18em;text-transform:uppercase;color:var(--faint)}
.ipx-nav{display:flex;gap:6px}
.ipx-nav button{width:26px;height:26px;border-radius:50%;border:1px solid var(--line2);background:var(--panel);color:var(--fg);font:12px/1 var(--font-body);cursor:pointer;opacity:.75;transition:border-color .2s,opacity .2s}
.ipx-nav button:hover{border-color:var(--accent);opacity:1}
.ipx-nav .ipx-full{display:grid;place-items:center}
.ipx-nav .ipx-full[hidden]{display:none}
.ipx-full svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ipx-full .ipx-exit,.ipx-full.on .ipx-enter{display:none}
.ipx-full.on .ipx-exit{display:block}
.ipx-chapters{display:flex;gap:26px;flex:1;justify-content:center;overflow:hidden}
.ipx-chapters span{padding-bottom:4px;border-bottom:2px solid transparent;white-space:nowrap;transition:all .35s}
.ipx-chapters span.on{color:var(--fg);border-color:var(--accent)}
.ipx-progress{flex:1;height:1px;background:var(--line);border-radius:2px;overflow:hidden}
.ipx-progress i{display:block;height:100%;background:var(--grad);transition:width .5s cubic-bezier(.16,1,.3,1)}
.ipx-count{min-width:56px;text-align:right}

.ipx-slide{position:absolute;inset:0;padding:72px 72px 56px;display:flex;flex-direction:column;justify-content:center;gap:28px;opacity:0;visibility:hidden;transition:opacity .6s ease,visibility 0s linear .6s;z-index:2}
#ipx-slides>.ipx-slide{position:absolute!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important}
.ipx-slide.is-active{opacity:1;visibility:visible;transition:opacity .6s ease}
.ipx-slide [data-reveal]{opacity:0;transform:translateY(24px);filter:blur(6px);transition:opacity .8s cubic-bezier(.16,1,.3,1),transform .8s cubic-bezier(.16,1,.3,1),filter .8s cubic-bezier(.16,1,.3,1);transition-delay:calc(min(var(--i,0),14) * 110ms + 120ms)}
.ipx-slide [data-reveal="left"]{transform:translateX(-36px)}
.ipx-slide [data-reveal="scale"]{transform:scale(.92)}
.ipx-slide [data-reveal="fade"]{transform:none}
.ipx-slide.is-active [data-reveal]{opacity:1;transform:none;filter:none}
.ipx-slide.ipx-measure{justify-content:flex-start!important}
.ipx-slide.ipx-original{padding:0;gap:0;background:#000;display:block;transition:none}
.ipx-original-img{display:block;width:100%;height:100%;object-fit:contain;object-position:center}
#ipx-stage.ipx-showing-original{background:#000}
#ipx-stage.ipx-showing-original .ipx-ambient,#ipx-stage.ipx-showing-original .ipx-grid,#ipx-stage.ipx-showing-original .ipx-top,#ipx-stage.ipx-showing-original .ipx-dots,#ipx-stage.ipx-showing-original .ipx-rail{visibility:hidden}
.ipx-slide.ipx-measure [data-reveal]{transform:none!important;transition:none!important}
.ipx-slide.ipx-measure-end [data-reveal]{transition:none!important}
.ipx-pending{align-items:center;justify-content:center;text-align:center;gap:18px}
.ipx-pending .ipx-spin{width:56px;height:56px;border-radius:50%;border:3px solid var(--line2);border-top-color:var(--accent);animation:ipx-rot 1s linear infinite}
.ipx-pending h2{margin:0;font:700 40px/1.15 var(--font-display);color:var(--fg)}
.ipx-pending p{margin:0;font:500 14px/1 var(--font-mono);letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
.ipx-pending.ipx-failed .ipx-spin{animation:none;border-top-color:#e5484d}
@keyframes ipx-rot{to{transform:rotate(360deg)}}

/* Components for AI slides. An HTML deck made elsewhere (.ipx-foreign) keeps only its own styles; :where() keeps specificity. */
.ipx-slide:where(:not(.ipx-foreign)) .stack{display:flex;flex-direction:column;gap:24px}
.ipx-slide:where(:not(.ipx-foreign)) .row{display:flex;align-items:center;gap:24px;flex-wrap:wrap}
.ipx-slide:where(:not(.ipx-foreign)) .split{display:grid;grid-template-columns:1fr 1fr;gap:64px;align-items:center}
.ipx-slide:where(:not(.ipx-foreign)) .split-wide{display:grid;grid-template-columns:1.5fr 1fr;gap:64px;align-items:center}
.ipx-slide:where(:not(.ipx-foreign)) .cols-2,.ipx-slide:where(:not(.ipx-foreign)) .cols-3,.ipx-slide:where(:not(.ipx-foreign)) .cols-4{display:grid;gap:24px}
.ipx-slide:where(:not(.ipx-foreign)) .cols-2{grid-template-columns:repeat(2,1fr)}
.ipx-slide:where(:not(.ipx-foreign)) .cols-3{grid-template-columns:repeat(3,1fr)}
.ipx-slide:where(:not(.ipx-foreign)) .cols-4{grid-template-columns:repeat(4,1fr)}
.ipx-slide:where(:not(.ipx-foreign)) .center{text-align:center;align-items:center;justify-content:center;margin-inline:auto}
.ipx-slide:where(:not(.ipx-foreign)) .grow{flex:1}
.ipx-slide:where(:not(.ipx-foreign)) .end{margin-top:auto}
.ipx-slide:where(:not(.ipx-foreign)) h1,.ipx-slide:where(:not(.ipx-foreign)) h2,.ipx-slide:where(:not(.ipx-foreign)) h3,.ipx-slide:where(:not(.ipx-foreign)) p{margin:0}
.ipx-slide:where(:not(.ipx-foreign)) .kicker{display:inline-flex;align-items:center;gap:12px;align-self:flex-start;font:500 15px/1 var(--font-mono);letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}
.ipx-slide:where(:not(.ipx-foreign)) .center .kicker,.ipx-slide:where(:not(.ipx-foreign)) .kicker.center{align-self:center}
.ipx-slide:where(:not(.ipx-foreign)) .kicker b{display:inline-grid;place-items:center;min-width:40px;height:28px;padding:0 10px;border-radius:99px;background:var(--grad);color:var(--on-accent);font-weight:600;letter-spacing:.04em}
.ipx-slide:where(:not(.ipx-foreign)) .title{font:800 104px/.98 var(--font-display);font-weight:var(--display-weight,800);font-stretch:var(--display-stretch);letter-spacing:-.035em;text-wrap:balance}
.ipx-slide:where(:not(.ipx-foreign)) .h2{font:750 64px/1.04 var(--font-display);font-weight:var(--display-weight,750);font-stretch:var(--display-stretch);letter-spacing:-.03em;text-wrap:balance}
.ipx-slide:where(:not(.ipx-foreign)) .h3{font:700 26px/1.2 var(--font-display);letter-spacing:-.01em}
.ipx-slide:where(:not(.ipx-foreign)) .statement{font:800 84px/1.04 var(--font-display);font-weight:var(--display-weight,800);font-stretch:var(--display-stretch);letter-spacing:-.035em;text-align:center;text-wrap:balance;max-width:1200px;margin-inline:auto}
.ipx-slide:where(:not(.ipx-foreign)) .lead{font:400 28px/1.42 var(--font-body);color:var(--muted);max-width:60ch;text-wrap:pretty}
.ipx-slide:where(:not(.ipx-foreign)) p{font-size:20px;line-height:1.5}
.ipx-slide:where(:not(.ipx-foreign)) .muted{color:var(--muted)}
.ipx-slide:where(:not(.ipx-foreign)) .small{font-size:16px}
.ipx-slide:where(:not(.ipx-foreign)) .mono{font-family:var(--font-mono);letter-spacing:.04em}
.ipx-slide:where(:not(.ipx-foreign)) .grad{background:var(--grad);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-box-decoration-break:clone;box-decoration-break:clone;animation:ipx-shimmer 7s ease-in-out infinite alternate}
@keyframes ipx-shimmer{to{background-position:100% 0}}
.ipx-slide:where(:not(.ipx-foreign)) .panel{background:var(--panel);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);backdrop-filter:blur(14px)}
.ipx-slide:where(:not(.ipx-foreign)) .card{background:var(--panel);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);padding:30px 32px;display:flex;flex-direction:column;gap:12px}
.ipx-slide:where(:not(.ipx-foreign)) .card p{color:var(--muted);font-size:19px}
.ipx-slide:where(:not(.ipx-foreign)) .icon{width:56px;height:56px;border-radius:16px;display:grid;place-items:center;flex:none;background:var(--grad-soft);border:1px solid var(--line2);font-size:26px;color:var(--accent)}
.ipx-slide:where(:not(.ipx-foreign)) .icon svg{width:28px;height:28px}
.ipx-slide:where(:not(.ipx-foreign)) .chips{display:flex;flex-wrap:wrap;gap:10px}
.ipx-slide:where(:not(.ipx-foreign)) .chip{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:99px;border:1px solid var(--line2);font:500 14px/1 var(--font-mono);letter-spacing:.12em;text-transform:uppercase;color:var(--muted);background:var(--panel)}
.ipx-slide:where(:not(.ipx-foreign)) .list,.ipx-slide:where(:not(.ipx-foreign)) .checks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:18px}
.ipx-slide:where(:not(.ipx-foreign)) .list li,.ipx-slide:where(:not(.ipx-foreign)) .checks li{position:relative;padding-left:34px;font-size:24px;line-height:1.4}
.ipx-slide:where(:not(.ipx-foreign)) .list li::before{content:"";position:absolute;left:4px;top:.55em;width:10px;height:10px;border-radius:50%;background:var(--grad);box-shadow:0 0 12px var(--accent)}
.ipx-slide:where(:not(.ipx-foreign)) .checks li::before{content:"✓";position:absolute;left:0;top:0;color:var(--accent);font-weight:700}
.ipx-slide:where(:not(.ipx-foreign)) .quote{font:500 40px/1.3 var(--font-display);letter-spacing:-.015em;padding-left:32px;border-left:4px solid var(--accent)}
.ipx-slide:where(:not(.ipx-foreign)) .divider{height:1px;background:var(--line);width:100%}
.ipx-slide:where(:not(.ipx-foreign)) .metric{display:flex;flex-direction:column;gap:10px}
.ipx-slide:where(:not(.ipx-foreign)) .metric-value{font:800 96px/1 var(--font-display);letter-spacing:-.04em;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent;font-variant-numeric:tabular-nums;font-weight:var(--display-weight,800);font-stretch:var(--display-stretch)}
.ipx-slide:where(:not(.ipx-foreign)) .metric-label{font:500 15px/1.4 var(--font-mono);letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
.ipx-slide:where(:not(.ipx-foreign)) .bar{height:10px;border-radius:99px;background:var(--line);overflow:hidden;position:relative}
.ipx-slide:where(:not(.ipx-foreign)) .bar::after{content:"";position:absolute;inset:0 auto 0 0;width:0;border-radius:inherit;background:var(--grad);transition:width 1.4s cubic-bezier(.16,1,.3,1) .4s}
.ipx-slide.is-active:where(:not(.ipx-foreign)) .bar::after{width:var(--v,50%)}
.ipx-slide:where(:not(.ipx-foreign)) .placeholder{display:inline-flex;align-items:center;justify-content:center;min-width:120px;padding:6px 16px;border:2px dashed #22d3ee;border-radius:12px;color:#22d3ee;font:500 .5em/1.2 var(--font-mono);letter-spacing:.08em;text-transform:uppercase;-webkit-text-fill-color:#22d3ee;background:none}
.ipx-slide:where(:not(.ipx-foreign)) .timeline{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:28px;position:relative}
.ipx-slide:where(:not(.ipx-foreign)) .timeline::before{content:"";position:absolute;left:0;right:0;top:19px;height:2px;background:linear-gradient(90deg,var(--accent),var(--accent2));opacity:.5}
.ipx-slide:where(:not(.ipx-foreign)) .step{position:relative;display:flex;flex-direction:column;gap:12px;padding-top:56px}
.ipx-slide:where(:not(.ipx-foreign)) .step>b{position:absolute;top:0;left:0;min-width:40px;height:40px;padding:0 12px;border-radius:99px;display:grid;place-items:center;background:var(--grad);color:var(--on-accent);font:600 15px/1 var(--font-mono);letter-spacing:.08em;box-shadow:0 0 18px var(--glow)}
.ipx-slide:where(:not(.ipx-foreign)) .step p{color:var(--muted);font-size:18px}
.ipx-slide:where(:not(.ipx-foreign)) .visual{position:relative;min-height:420px;border-radius:24px;border:1px solid var(--line);background:var(--panel);box-shadow:var(--shadow);overflow:hidden;display:grid;place-items:center}
.ipx-slide:where(:not(.ipx-foreign)) .visual svg{max-width:100%;max-height:100%}
.ipx-slide:where(:not(.ipx-foreign)) .shot{margin:0;min-height:0;display:grid;place-items:center;padding:10px;border-radius:20px;border:1px solid var(--line);background:var(--panel);box-shadow:var(--shadow);overflow:hidden}
.ipx-slide:where(:not(.ipx-foreign)) .shot img{display:block;max-width:100%;max-height:540px;width:auto;height:auto;object-fit:contain;border-radius:12px}
.ipx-slide:where(:not(.ipx-foreign)) .shot figcaption{margin-top:10px;font:500 14px/1.4 var(--font-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);text-align:center}
.ipx-slide:where(:not(.ipx-foreign)) img[data-ipx-asset]:not([src]){min-width:320px;min-height:180px;border:2px dashed var(--line2);border-radius:12px}
.ipx-slide:where(:not(.ipx-foreign)) .orb{position:relative;width:360px;height:360px;display:grid;place-items:center;margin-inline:auto}
.ipx-slide:where(:not(.ipx-foreign)) .orb::before{content:"";width:34%;height:34%;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff,var(--accent) 45%,var(--accent2) 100%);box-shadow:0 0 80px var(--accent),0 0 160px var(--glow);animation:ipx-breathe 4s ease-in-out infinite}
.ipx-slide:where(:not(.ipx-foreign)) .orb::after{content:"";position:absolute;inset:0;border-radius:50%;border:1.5px dashed color-mix(in srgb,var(--accent) 55%,transparent);animation:ipx-rot 28s linear infinite}
@keyframes ipx-breathe{50%{transform:scale(1.08)}}

body.ipx-editing .ipx-slide.is-active{outline:2px dashed color-mix(in srgb,var(--accent) 50%,transparent);outline-offset:-24px}
body.ipx-editing .ipx-slide.is-active *:focus{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:4px}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.01ms!important;transition-delay:0s!important}}
@media print{html,body{overflow:visible;height:auto}#ipx-viewport{position:static}#ipx-stage{position:relative;left:0;top:0;transform:none!important}}
`;

/**
 * The stage runtime (plain ES2017, runs inside the deck document). Reads the
 * embedded deck data, renders chrome + slides, and — in live mode — accepts
 * {source:"ipx-host", type:"sync"} messages so slides can arrive or change
 * without reloading the page. Exposes window.ipx for the host app.
 */
const RUNTIME_JS = String.raw`(function(){
  var TOKEN = "IPXID";
  var dataEl = document.getElementById("ipx-data");
  var data = JSON.parse(dataEl.textContent);
  var stage = document.getElementById("ipx-stage");
  var slidesHost = document.getElementById("ipx-slides");
  var dotsEl = document.querySelector(".ipx-dots");
  var whereEl = document.querySelector(".ipx-where");
  var countEl = document.querySelector(".ipx-count");
  var chaptersEl = document.querySelector(".ipx-chapters");
  var progressEl = document.querySelector(".ipx-progress i");
  var brandEl = document.querySelector(".ipx-brand");
  var brandNameEl = document.querySelector(".ipx-brand-name");
  var logoEl = document.querySelector(".ipx-logo");
  var fontLink = document.getElementById("ipx-font");
  var live = !!data.live;
  var order = [];          // slide ids in display order
  var meta = {};           // id -> {title, chapter, status, html, error}
  var assets = data.assets || {}; // asset id -> data: URL (original pictures)
  var rendered = {};       // id -> {el, html, status, enter: [], cleanup: [], styles: [], scripts: []}
  var cur = 0;
  var editing = false;
  var logoUrl = null, logoMode = "corner";

  function pad(n){ return (n < 10 ? "0" : "") + n; }
  function esc(s){ return String(s == null ? "" : s).replace(/[&<>"]/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }

  function fit(){
    var s = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
    stage.style.transform = "translate(-50%,-50%) scale(" + s + ")";
  }
  window.addEventListener("resize", fit);

  // The real frame callback, kept even if the page swaps window.requestAnimationFrame
  // later (the PowerPoint export replays slide scripts on a clock of its own).
  var nextFrame = window.requestAnimationFrame.bind(window);

  function runEnter(r){
    (r.cleanup || []).forEach(function(fn){ try { fn(); } catch(e){} });
    r.cleanup = [];
    (r.enter || []).forEach(function(fn){
      try { var c = fn(); if (typeof c === "function") r.cleanup.push(c); } catch(e){ console.error(e); }
    });
    // An imported deck with its own script counts up itself.
    if (!(r.el.classList.contains("ipx-foreign") && r.scripts && r.scripts.length)) countUp(r.el);
  }

  function countUp(el){
    var nodes = el.querySelectorAll("[data-count]");
    Array.prototype.forEach.call(nodes, function(n){
      var target = parseFloat(n.getAttribute("data-count"));
      if (isNaN(target)) return;
      var dec = (String(n.getAttribute("data-count")).split(".")[1] || "").length;
      var pre = n.getAttribute("data-prefix") || "", suf = n.getAttribute("data-suffix") || "";
      if (!n.hasAttribute("data-ipx-final")) n.setAttribute("data-ipx-final", n.textContent);
      var t0 = null, dur = 1100;
      function frame(t){
        if (t0 === null) t0 = t;
        var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        n.textContent = pre + (target * e).toFixed(dec) + suf;
        if (p < 1 && n.isConnected) requestAnimationFrame(frame);
        else n.textContent = n.getAttribute("data-ipx-final") || (pre + target.toFixed(dec) + suf);
      }
      requestAnimationFrame(frame);
    });
  }

  function pendingHtml(m, i){
    var failed = m.status === "error";
    return '<div class="ipx-spin"></div><p>' + (failed ? "Slide " + pad(i + 1) + " failed" : "Generating slide " + pad(i + 1)) +
      '</p><h2>' + esc(m.title || "") + '</h2>' + (failed && m.error ? '<p style="text-transform:none;letter-spacing:0">' + esc(m.error) + '</p>' : '');
  }

  function render(id){
    var m = meta[id], i = order.indexOf(id);
    var r = rendered[id];
    if (!r) {
      r = rendered[id] = { el: document.createElement("section") };
      r.el.setAttribute("data-ipx-id", id);
      slidesHost.appendChild(r.el);
    }
    (r.cleanup || []).forEach(function(fn){ try { fn(); } catch(e){} });
    r.enter = []; r.cleanup = []; r.scripts = [];
    r.html = m.html; r.status = m.status;
    r.el.removeAttribute("contenteditable");
    if (m.status !== "ready" || !m.html) {
      r.el.className = "ipx-slide ipx-pending" + (m.status === "error" ? " ipx-failed" : "");
      r.el.innerHTML = pendingHtml(m, i);
    } else if (m.original) {
      // A kept original (007): the picture alone, whole on black; no scripts, entrance or fit.
      r.el.className = "ipx-slide ipx-original";
      var holder = document.createElement("template");
      holder.innerHTML = m.html;
      var pic = holder.content.querySelector("img.ipx-original-img");
      r.el.innerHTML = "";
      if (pic) r.el.appendChild(pic);
      fillAssets(r.el);
    } else {
      // The AI scopes CSS, class names and keyframes with the IPXID token. Swap it
      // for a per-render unique key everywhere (style, markup, script) so slides
      // never collide, and so serialize() can reliably swap it back.
      r.key = String(id).replace(/[^A-Za-z0-9_-]/g, "") + "-" + Math.random().toString(36).slice(2, 7);
      r.el.className = "ipx-slide ipx-" + r.key;
      var tpl = document.createElement("template");
      tpl.innerHTML = m.html.split(TOKEN).join(r.key);
      var frag = tpl.content;
      Array.prototype.forEach.call(frag.querySelectorAll("script"), function(s){
        r.scripts.push(s.textContent);
        s.parentNode.removeChild(s);
      });
      // A slide of an HTML deck made elsewhere (rich/foreignDeck.ts) keeps its own styles,
      // entrances and count-ups: the shell's components and effects leave it alone.
      var foreign = !!frag.querySelector("style[data-ipx-foreign]");
      if (foreign) r.el.classList.add("ipx-foreign");
      r.el.innerHTML = "";
      r.el.appendChild(frag);
      fillAssets(r.el);
      // Every slide moves: one without entrance effects (older decks, imports) gets
      // a staggered entrance on its top-level blocks (not saved back; see serialize).
      if (!foreign && !r.el.querySelector("[data-reveal]")) {
        Array.prototype.forEach.call(r.el.children, function(n){
          if (n.tagName !== "STYLE") { n.setAttribute("data-reveal", ""); n.setAttribute("data-ipx-auto", ""); }
        });
      }
      var k = 0;
      Array.prototype.forEach.call(r.el.querySelectorAll("[data-reveal]"), function(n){
        if (!n.style.getPropertyValue("--i")) { n.style.setProperty("--i", k); n.setAttribute("data-ipx-i", ""); }
        k++;
      });
      var api = { onEnter: function(fn){ r.enter.push(fn); }, slide: r.el, id: id };
      r.scripts.forEach(function(code){
        try { new Function("slide", "ipx", code)(r.el, api); } catch(e){ console.error("slide " + id + " script:", e); }
      });
      fitSlide(r);
    }
    if (order[cur] === id) { activate(r, id); if (editing) setEditable(true); }
  }

  /**
   * Show a slide and play its entrance. Reveal effects are CSS transitions keyed
   * on .is-active, so the hidden start state must be committed first: a slide
   * that becomes active in the same frame its content was inserted would appear
   * already revealed (no animation on load, on generation or after an edit).
   */
  function activate(r, id){
    r.el.classList.remove("is-active");
    var token = r.activation = {};
    void r.el.offsetWidth;
    nextFrame(function(){
      if (r.activation !== token || order[cur] !== id) return;
      r.activation = null;
      r.el.classList.add("is-active");
      if (meta[id] && meta[id].status === "ready") runEnter(r);
    });
  }

  /** Point <img data-ipx-asset="id"> at its original picture (once the asset has arrived). */
  function fillAssets(el){
    Array.prototype.forEach.call(el.querySelectorAll("img[data-ipx-asset]"), function(img){
      var url = assets[img.getAttribute("data-ipx-asset")];
      if (url && img.getAttribute("src") !== url) { img.setAttribute("src", url); img.addEventListener("load", function(){ var id = el.getAttribute("data-ipx-id"); if (rendered[id]) fitSlide(rendered[id]); }, { once: true }); }
    });
    /* Icons of a redrawn picture: SVG <image data-ipx-asset="id">. */
    Array.prototype.forEach.call(el.querySelectorAll("image[data-ipx-asset]"), function(im){
      var url = assets[im.getAttribute("data-ipx-asset")];
      if (url && im.getAttribute("href") !== url) im.setAttribute("href", url);
    });
  }

  /**
   * Fit a slide's content to its content box: over-full content is zoomed down to fit
   * (never clipped); short content is zoomed up (at most MAX_GROW) to fill the stage.
   */
  function fitSlide(r){
    if (!r || r.status !== "ready" || r.el.classList.contains("ipx-original")) return;
    // Measuring switches reveal transitions off, which would cut a playing entrance
    // short (fonts and pictures often finish loading mid-entrance): wait for it.
    var playing = r.el.getAnimations ? r.el.getAnimations({ subtree: true }).filter(function(a){ return a.transitionProperty && a.playState === "running"; }) : [];
    if (playing.length) {
      Promise.all(playing.map(function(a){ return a.finished.catch(function(){}); })).then(function(){ if (rendered[r.el.getAttribute("data-ipx-id")] === r) fitSlide(r); });
      return;
    }
    var kids = Array.prototype.filter.call(r.el.children, function(n){ return n.tagName !== "STYLE"; });
    kids.forEach(function(n){
      if (!n.hasAttribute("data-ipx-zoom")) return;
      n.style.zoom = ""; n.removeAttribute("data-ipx-zoom");
      if (!n.getAttribute("style")) n.removeAttribute("style");
    });
    // A slide laid out on the original's geometry (every block placed absolutely on the
    // 1600×900 slide, as a rebuilt PowerPoint slide is) has nothing to fit: zoom would move
    // and shrink its blocks.
    var inFlow = kids.filter(function(n){ var ps = getComputedStyle(n).position; return ps !== "absolute" && ps !== "fixed"; });
    if (kids.length && !inFlow.length) return;
    var m = measureSlide(r.el);
    // The gaps between top-level blocks do not zoom: only the rest of the height scales.
    var gaps = Math.max(0, kids.filter(function(n){ var ps = getComputedStyle(n).position; return ps !== "absolute" && ps !== "fixed"; }).length - 1) * (parseFloat(getComputedStyle(r.el).rowGap) || 0);
    var scaleTo = function(h){ return Math.max(1, BOX_H - gaps) / Math.max(1, h - gaps); };
    var f = Math.min(1, scaleTo(m.h), BOX_W / Math.max(m.w, 1));
    if (f < 0.995) {
      var z = String(Math.max(0.5, f * 0.97));
      kids.forEach(function(n){ n.style.zoom = z; n.setAttribute("data-ipx-zoom", ""); });
      return;
    }
    // Room to spare: enlarge the content (not decorative absolute layers such as logos) so a
    // short slide fills the stage instead of floating in empty space. Zoom also narrows the
    // layout, so text rewraps: measure again and step back if it no longer fits.
    var flow = kids.filter(function(n){ var ps = getComputedStyle(n).position; return ps !== "absolute" && ps !== "fixed"; });
    var g = Math.min(MAX_GROW, scaleTo(m.painted) * 0.96);
    if (!flow.length || g < 1.04) return;
    var apply = function(v){ flow.forEach(function(n){ n.style.zoom = String(v); n.setAttribute("data-ipx-zoom", ""); }); };
    var fits = function(v){ apply(v); var m2 = measureSlide(r.el); return m2.painted <= BOX_H && m2.w <= BOX_W + 1; };
    // Largest zoom that still fits (zoom rewraps text, so the height does not scale linearly).
    var lo = 1, hi = g;
    if (fits(hi)) lo = hi;
    else for (var i = 0; i < 5; i++) { var mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
    if (lo >= 1.04) apply(lo * 0.99);
    else flow.forEach(function(n){ n.style.zoom = ""; n.removeAttribute("data-ipx-zoom"); if (!n.getAttribute("style")) n.removeAttribute("style"); });
  }

  /** The content box (stage px) and a slide's content size, in stage px. */
  var BOX_W = 1456, BOX_H = 772, PAD_X = 72, PAD_TOP = 72, PAD_BOTTOM = 56;
  /** At most this much bigger when a slide has room to spare. */
  var MAX_GROW = 1.3;
  function measureSlide(el){
    el.classList.add("ipx-measure");
    var h = el.scrollHeight - PAD_TOP - PAD_BOTTOM, w = el.scrollWidth - 2 * PAD_X;
    // The painted extent of the content's blocks: scrollHeight misses content that overflows a
    // nested box or sits in an overflow:hidden wrapper, and counts positioned layers (logos in a
    // corner, decoration), which must neither shrink nor block the slide. Everything inside such
    // a layer is skipped too.
    var sc = stage.getBoundingClientRect().width / 1600 || 1, top = Infinity, bot = -Infinity, left = Infinity, right = -Infinity;
    var layers = [];
    el.querySelectorAll("*").forEach(function(n){
      if (n.tagName === "STYLE" || n.tagName === "SCRIPT") return;
      if (layers.some(function(l){ return l.contains(n); })) return;
      var ps = getComputedStyle(n).position;
      if (ps === "absolute" || ps === "fixed") { layers.push(n); return; }
      var b = n.getBoundingClientRect();
      if (!b.width && !b.height) return;
      if (b.top < top) top = b.top;
      if (b.bottom > bot) bot = b.bottom;
      if (b.left < left) left = b.left;
      if (b.right > right) right = b.right;
    });
    var painted = bot > top ? (bot - top) / sc : h;
    if (bot > top) { h = painted; w = (right - left) / sc; }
    // Back to the real start state without a transition: with transitions on, the transform
    // returning from none would start a stray transition, and a slide activated during it
    // loses its entrance's travel (the rise of data-reveal: only the fade would play).
    el.classList.add("ipx-measure-end");
    el.classList.remove("ipx-measure");
    void el.offsetWidth;
    el.classList.remove("ipx-measure-end");
    // h, w: the content size (the scroll size when nothing is painted); painted: its height.
    return { h: h, w: w, painted: painted };
  }

  function chrome(){
    brandNameEl.textContent = data.title || "";
    dotsEl.innerHTML = "";
    order.forEach(function(id, i){
      var b = document.createElement("button");
      b.className = (meta[id].status || "ready") + (i === cur ? " on" : "");
      b.title = pad(i + 1) + " · " + (meta[id].title || "");
      b.addEventListener("click", function(){ go(i); });
      dotsEl.appendChild(b);
    });
    var m = meta[order[cur]] || {};
    whereEl.innerHTML = m.chapter ? "<b>" + esc(m.chapter) + "</b>" : esc(m.title || "");
    countEl.textContent = pad(cur + 1) + " / " + pad(order.length);
    var chapters = [];
    order.forEach(function(id){ var c = meta[id].chapter; if (c && chapters.indexOf(c) < 0) chapters.push(c); });
    if (chapters.length > 1 && chapters.length <= 9) {
      chaptersEl.style.display = ""; progressEl.parentNode.style.display = "none";
      chaptersEl.innerHTML = chapters.map(function(c){ return '<span' + (c === m.chapter ? ' class="on"' : '') + '>' + esc(c) + '</span>'; }).join("");
    } else {
      chaptersEl.style.display = "none"; progressEl.parentNode.style.display = "";
      progressEl.style.width = (order.length ? ((cur + 1) / order.length) * 100 : 0) + "%";
    }
  }

  function go(i){
    if (!order.length) return;
    i = Math.max(0, Math.min(order.length - 1, i));
    var prev = rendered[order[cur]];
    if (prev && i !== cur) {
      prev.el.classList.remove("is-active");
      (prev.cleanup || []).forEach(function(fn){ try { fn(); } catch(e){} });
      prev.cleanup = [];
      if (editing) prev.el.removeAttribute("contenteditable");
    }
    var changed = i !== cur;
    cur = i;
    var r = rendered[order[cur]];
    // A kept original hides the deck chrome (top bar, dots, rail, backdrop) while it is shown.
    stage.classList.toggle("ipx-showing-original", !!(meta[order[cur]] && meta[order[cur]].original));
    if (r && (changed || (!r.el.classList.contains("is-active") && !r.activation))) activate(r, order[cur]);
    if (editing) setEditable(true);
    chrome();
    showLogo();
    if (live && window.parent !== window) window.parent.postMessage({ source: "ipx-deck", type: "active", index: cur, id: order[cur] }, "*");
    if (!live) rememberSlide();
  }

  // The exported deck keeps the slide in its address (deck.html#5, from 1), so a refresh or a
  // shared link opens that slide. replaceState: moving through slides does not fill the history.
  function slideFromUrl(){
    var m = /^#(\d{1,4})$/.exec(location.hash || "");
    return m ? Number(m[1]) - 1 : null;
  }
  function rememberSlide(){
    var hash = "#" + (cur + 1);
    if (location.hash === hash) return;
    try { history.replaceState(null, "", hash); } catch(e) { /* a page without a real address */ }
  }

  /**
   * The logo in the top bar: on every slide ("corner"), only on the first and last slide
   * ("title_closing", an uploaded template's default) or never ("none").
   */
  function showLogo(){
    var on = !!logoUrl && (logoMode === "corner" || (logoMode === "title_closing" && (cur === 0 || cur === order.length - 1)));
    if (on) { if (logoEl.getAttribute("src") !== logoUrl) logoEl.setAttribute("src", logoUrl); logoEl.hidden = false; brandEl.classList.add("has-logo"); }
    else { logoEl.hidden = true; brandEl.classList.remove("has-logo"); }
    brandEl.style.visibility = brandNameEl.hidden && !on ? "hidden" : "";
  }

  /** Apply brand tokens, font and logo (Brand panel edits arrive live). */
  function applyBrand(b){
    if (!b) return;
    document.documentElement.setAttribute("style", b.tokens);
    if (fontLink && b.fontHref && fontLink.getAttribute("href") !== b.fontHref) {
      fontLink.setAttribute("href", b.fontHref);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ Object.keys(rendered).forEach(function(id){ fitSlide(rendered[id]); }); });
    }
    logoUrl = b.logoUrl || null;
    logoMode = b.logoPlacement || "corner";
    if (!logoUrl) logoEl.removeAttribute("src");
    // Top bar labels (Brand panel → Top bar): the deck title and the slide's chapter / title.
    brandNameEl.hidden = b.showTitle === false;
    showLogo();
    whereEl.style.visibility = b.showLabel === false ? "hidden" : "";
    // Slide navigation dots at the right edge (Brand panel → Top bar); keys and arrows still navigate.
    dotsEl.style.display = b.showDots === false ? "none" : "";
  }

  function sync(next){
    if (next.title != null) data.title = next.title;
    if (next.brand) applyBrand(next.brand);
    if (next.assets) { Object.keys(next.assets).forEach(function(k){ assets[k] = next.assets[k]; }); Object.keys(rendered).forEach(function(id){ fillAssets(rendered[id].el); }); }
    var ids = next.slides.map(function(s){ return s.id; });
    var activeId = order[cur];
    Object.keys(rendered).forEach(function(id){
      if (ids.indexOf(id) < 0) { var r = rendered[id]; (r.cleanup || []).forEach(function(fn){ try { fn(); } catch(e){} }); r.el.remove(); delete rendered[id]; delete meta[id]; }
    });
    order = ids;
    next.slides.forEach(function(s){
      var old = meta[s.id];
      meta[s.id] = s;
      var r = rendered[s.id];
      if (!r || r.html !== s.html || r.status !== s.status || (s.status !== "ready" && (!old || old.title !== s.title || old.error !== s.error))) render(s.id);
    });
    order.forEach(function(id){ slidesHost.appendChild(rendered[id].el); });
    var keep = order.indexOf(activeId);
    if (typeof next.index === "number") go(next.index);
    else go(keep >= 0 ? keep : Math.min(cur, order.length - 1));
  }

  function setEditable(on){
    order.forEach(function(id, i){
      var r = rendered[id];
      if (!r) return;
      if (on && i === cur && meta[id].status === "ready" && !meta[id].original) r.el.setAttribute("contenteditable", "true");
      else r.el.removeAttribute("contenteditable");
    });
  }

  /** Clean fragment HTML for a slide (strips runtime state, restores its style/script source). */
  function serialize(id){
    var r = rendered[id];
    // A kept original (007) is never rewritten: its stored html is returned as-is.
    if (!r || meta[id].status !== "ready" || meta[id].original) return meta[id] ? meta[id].html : null;
    var c = r.el.cloneNode(true);
    Array.prototype.forEach.call(c.querySelectorAll("script"), function(n){ n.parentNode.removeChild(n); });
    Array.prototype.forEach.call(c.querySelectorAll("[data-ipx-zoom]"), function(n){
      n.style.zoom = ""; n.removeAttribute("data-ipx-zoom");
      if (!n.getAttribute("style")) n.removeAttribute("style");
    });
    Array.prototype.forEach.call(c.querySelectorAll("[data-ipx-auto]"), function(n){
      n.removeAttribute("data-reveal"); n.removeAttribute("data-ipx-auto");
    });
    Array.prototype.forEach.call(c.querySelectorAll("[data-ipx-i]"), function(n){
      n.style.removeProperty("--i"); n.removeAttribute("data-ipx-i");
      if (!n.getAttribute("style")) n.removeAttribute("style");
    });
    Array.prototype.forEach.call(c.querySelectorAll("img[data-ipx-asset]"), function(n){ n.removeAttribute("src"); });
    Array.prototype.forEach.call(c.querySelectorAll("image[data-ipx-asset]"), function(n){ n.removeAttribute("href"); });
    Array.prototype.forEach.call(c.querySelectorAll("[data-ipx-final]"), function(n){
      n.textContent = n.getAttribute("data-ipx-final"); n.removeAttribute("data-ipx-final");
    });
    var out = c.innerHTML.trim();
    r.scripts.forEach(function(s){ out += "\n<script>" + s + "<\/script>"; });
    return out.split(r.key).join(TOKEN);
  }

  window.ipx = {
    go: go,
    next: function(){ go(cur + 1); },
    prev: function(){ go(cur - 1); },
    sync: sync,
    current: function(){ return { index: cur, id: order[cur] }; },
    setEditing: function(on){ editing = !!on; document.body.classList.toggle("ipx-editing", editing); setEditable(editing); },
    serialize: serialize,
    serializeAll: function(){ return order.map(function(id){ return { id: id, html: serialize(id) }; }); }
  };

  document.addEventListener("keydown", function(e){
    if (editing || e.altKey || e.ctrlKey || e.metaKey) return;
    var k = e.key;
    if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || (k === " " && !e.shiftKey)) { e.preventDefault(); go(cur + 1); }
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || (k === " " && e.shiftKey)) { e.preventDefault(); go(cur - 1); }
    else if (k === "Home") go(0);
    else if (k === "End") go(order.length - 1);
    else if (/^[1-9]$/.test(k)) go(Number(k) - 1);
    else if (k === "f" || k === "F") toggleFullscreen();
  });
  /** Full screen on / off (the button next to the arrows, or F). */
  function toggleFullscreen(){
    var el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(function(){});
    else if (document.exitFullscreen) document.exitFullscreen().catch(function(){});
  }
  var fullEl = document.querySelector(".ipx-full");
  if (!document.fullscreenEnabled) fullEl.hidden = true;
  fullEl.addEventListener("click", function(){ toggleFullscreen(); fullEl.blur(); });
  document.addEventListener("fullscreenchange", function(){
    var on = !!document.fullscreenElement;
    fullEl.classList.toggle("on", on);
    fullEl.setAttribute("aria-label", on ? "Exit full screen" : "Full screen");
    fullEl.title = on ? "Exit full screen (F)" : "Full screen (F)";
  });
  document.querySelector(".ipx-prev").addEventListener("click", function(){ go(cur - 1); });
  document.querySelector(".ipx-next").addEventListener("click", function(){ go(cur + 1); });

  window.addEventListener("message", function(e){
    var d = e.data;
    if (!d || d.source !== "ipx-host") return;
    if (d.type === "sync") sync(d.deck);
    else if (d.type === "goto") go(d.index);
    else if (d.type === "edit") window.ipx.setEditing(d.on);
  });

  fit();
  // Web fonts change text metrics; re-check over-full slides once they load.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ Object.keys(rendered).forEach(function(id){ fitSlide(rendered[id]); }); });
  var fromUrl = live ? null : slideFromUrl();
  if (!live) window.addEventListener("hashchange", function(){ var n = slideFromUrl(); if (n !== null && n !== cur) go(n); });
  sync({ title: data.title, slides: data.slides, brand: data.brand, index: fromUrl !== null ? fromUrl : data.index || 0 });
  if (live && window.parent !== window) window.parent.postMessage({ source: "ipx-deck", type: "ready" }, "*");
})();`;

/**
 * Characters that must not appear raw in JSON embedded in a <script>: "<" (could
 * close the element) and U+2028 / U+2029 (line terminators in older engines).
 * Built from char codes so the source stays free of escape sequences.
 */
const UNSAFE_IN_SCRIPT = new RegExp("[" + String.fromCharCode(0x3c, 0x2028, 0x2029) + "]", "g");

/** Make a JSON payload safe to embed inside a <script> element. */
function embedJson(value: unknown): string {
  const backslash = String.fromCharCode(92);
  return JSON.stringify(value).replace(UNSAFE_IN_SCRIPT, (c) => backslash + "u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/**
 * Build the full deck document.
 *  - live: true  → preview mode for the app's iframe; includes pending/failed
 *    slides as placeholders and listens for sync messages.
 *  - live: false → the exported single-file deck; only ready slides.
 */
export function buildDeckHtml(deck: RichDeck, opts: { live?: boolean; index?: number } = {}): string {
  const live = !!opts.live;
  const brand = brandPayload(deck);
  const slides = (live ? deck.slides : deck.slides.filter((s) => s.status === "ready" && s.html)).map((s) => ({
    id: s.id,
    title: s.title,
    chapter: s.chapter,
    status: s.status,
    html: s.html,
    error: s.error,
    // Not used by the runtime: lets the editor re-open an exported deck (Import HTML).
    layout: s.layout,
    brief: s.brief,
    figures: s.figures,
    review: s.review,
    original: s.original,
  }));
  const assets = Object.fromEntries(
    Object.entries(deck.assets ?? {}).filter(([id]) => live || slides.some((s) => s.html && usesAsset(s.html, id))),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(deck.title || "Presentation")}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" id="ipx-font" href="${escapeHtml(brand.fontHref)}">
<style>:root{${brand.tokens}}${SHELL_CSS}</style>
</head>
<body>
<div id="ipx-viewport"><div id="ipx-stage">
<div class="ipx-ambient" aria-hidden="true"><i></i><i></i><i></i></div>
<div class="ipx-grid" aria-hidden="true"></div>
<header class="ipx-top"><span class="ipx-brand"><img class="ipx-logo" alt="" hidden><span class="ipx-brand-name"></span></span><span class="ipx-where"></span></header>
<div id="ipx-slides"></div>
<nav class="ipx-dots" aria-label="Slides"></nav>
<footer class="ipx-rail"><span class="ipx-nav"><button class="ipx-prev" aria-label="Previous slide">←</button><button class="ipx-next" aria-label="Next slide">→</button><button class="ipx-full" aria-label="Full screen" title="Full screen (F)"><svg class="ipx-enter" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg><svg class="ipx-exit" viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg></button></span><span class="ipx-chapters"></span><span class="ipx-progress"><i></i></span><span class="ipx-count"></span></footer>
</div></div>
<script type="application/json" id="ipx-data">${embedJson({ title: deck.title, live, index: opts.index ?? 0, brand, slides, assets, doc: { v: DECK_DOC_VERSION, templateId: deck.templateId, brand: deck.brand, source: deck.source, specs: deck.specs, look: deck.look, templateVersion: deck.templateVersion } })}</script>
<script>${RUNTIME_JS}</script>
</body>
</html>`;
}

/** Whether slide HTML shows the original picture with this asset id. */
export function usesAsset(html: string, id: string): boolean {
  return html.includes(`data-ipx-asset="${id}"`);
}

/** Counts for progress UI. */
export function deckProgress(deck: RichDeck): { ready: number; pending: number; failed: number; total: number } {
  let ready = 0, pending = 0, failed = 0;
  for (const s of deck.slides) {
    if (s.status === "ready") ready++;
    else if (s.status === "pending") pending++;
    else failed++;
  }
  return { ready, pending, failed, total: deck.slides.length };
}

/** A filesystem-friendly name for downloads. */
export function deckFileName(title: string, ext: "html" | "pptx" = "html"): string {
  return `${(title || "presentation").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "presentation"}.${ext}`;
}
