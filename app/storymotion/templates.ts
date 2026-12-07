import type { Palette, Theme } from "./brand.ts";
import type { DeckLayout, DeckLook, LogoPlacement, RichFonts } from "./rich/shell.ts";
import builtinData from "./builtin-templates.json" with { type: "json" };
import { fontStack, fontsFromNames } from "./fonts.ts";

/**
 * Templates — named starting styles the user picks in the wizard. A template is
 * a theme (palette + font) plus a default audience context and a short
 * description. Picking one seeds `deck.theme`, so the whole deck adopts that
 * look immediately (and stays rebrandable afterwards in the Brand panel).
 *
 * Executive, Technical and Commercial are drawn from the real reference decks
 * the user shared (CrossLync, the Forge demo and PiDF Light respectively);
 * Neutral is a light version of Executive. Each of the four has a
 * hand-written style reference in ./references that the sidecar inlines into
 * every slide prompt.
 */
export interface Template {
  id: string;
  name: string;
  description: string;
  context: "executive" | "commercial" | "technical" | "mixed";
  theme: Theme;
  /** Screenshot frames (served from /public). Multiple frames auto-crossfade as an animated preview. */
  frames?: string[];
  /** Optional live demo the user can open before choosing. */
  demoUrl?: string;
  /** Rich (AI-designed HTML) deck settings: fonts for the slide stage. */
  rich?: { fonts: RichFonts };
  /** Part of the product (read-only); false for templates admins uploaded (005). */
  builtin?: boolean;
  /** An uploaded template's published version (null / absent for built-ins). */
  version?: number | null;
  /** An uploaded template's logo: its URL, where slides show it, and a data: URL once fetched. */
  logo?: { url: string; placement: LogoPlacement; dataUrl?: string } | null;
  /** 012: an uploaded PowerPoint template's visible layouts (what people may see of them). */
  layouts?: DeckLayout[];
}

/** What GET /api/templates returns for each template (contracts/http-api.md). */
export interface ServerTemplate {
  id: string;
  builtin: boolean;
  version: number | null;
  name: string;
  description: string;
  context: Template["context"];
  palette: Palette;
  fonts: { display: string; body: string; mono: string; href: string };
  logo: { url: string; placement: LogoPlacement } | null;
  previews: string[];
  /** 012: the version's visible layouts, when it has a library. */
  layouts?: DeckLayout[];
}

const MONO = '"JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';
const gf = (families: string) => `https://fonts.googleapis.com/css2?${families}&display=swap`;

type BuiltinData = (typeof builtinData.templates)[number];

/**
 * App-only settings of each built-in; the public data (name, description, audience,
 * palette, previews) comes from builtin-templates.json, shared with the server.
 */
const APP_SETTINGS: Record<string, { demoUrl?: string; rich: { fonts: RichFonts }; font: string; logoUrl: string | null }> = {
  executive: {
    demoUrl: "/demos/executive.html",
    rich: { fonts: { display: '"Geist", "Inter", system-ui, sans-serif', body: '"Geist", "Inter", system-ui, sans-serif', mono: `"Geist Mono", ${MONO}`, href: gf("family=Geist:wght@400;500;600;700;800;900&family=Geist+Mono:wght@400;500;600") } },
    font: "\"Geist\", \"Inter\", system-ui, sans-serif",
    logoUrl: null,
  },
  technical: {
    demoUrl: "/demos/technical.html",
    rich: { fonts: { display: '"Archivo", "Segoe UI Variable Display", "Segoe UI", sans-serif', body: '"Hanken Grotesk", "Segoe UI", system-ui, sans-serif', mono: MONO, href: gf("family=Archivo:wdth,wght@62..125,400..900&family=Hanken+Grotesk:wght@300..700&family=JetBrains+Mono:wght@400..600"), headline: { stretch: "118%", weight: 850 } } },
    font: "\"Hanken Grotesk\", \"Segoe UI\", system-ui, sans-serif",
    logoUrl: null,
  },
  commercial: {
    demoUrl: "/demos/commercial.html",
    rich: { fonts: { display: '"Archivo", "Segoe UI Variable Display", "Segoe UI", sans-serif', body: '"Hanken Grotesk", "Segoe UI", system-ui, sans-serif', mono: MONO, href: gf("family=Archivo:wdth,wght@62..125,400..900&family=Hanken+Grotesk:wght@300..700&family=JetBrains+Mono:wght@400..600"), headline: { stretch: "118%", weight: 850 } } },
    font: "\"Hanken Grotesk\", \"Segoe UI\", system-ui, sans-serif",
    logoUrl: null,
  },
  neutral: {
    demoUrl: "/demos/neutral.html",
    rich: { fonts: { display: '"Geist", "Inter", system-ui, sans-serif', body: '"Geist", "Inter", system-ui, sans-serif', mono: `"Geist Mono", ${MONO}`, href: gf("family=Geist:wght@400;500;600;700;800;900&family=Geist+Mono:wght@400;500;600") } },
    font: "\"Geist\", \"Inter\", system-ui, sans-serif",
    logoUrl: null,
  },
  "capgemini-group": {
    rich: { fonts: { display: '"Ubuntu", "Segoe UI", system-ui, sans-serif', body: '"Ubuntu", "Segoe UI", system-ui, sans-serif', mono: '"Ubuntu Mono", "Cascadia Mono", Consolas, ui-monospace, monospace', href: gf("family=Ubuntu:wght@300;400;500;700&family=Ubuntu+Mono:wght@400;700"), headline: { weight: 500 } } },
    font: "\"Ubuntu\", \"Segoe UI\", system-ui, sans-serif",
    logoUrl: "/brand/capgemini-mark.svg",
  },
};

function builtin(t: BuiltinData): Template {
  const app = APP_SETTINGS[t.id];
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    context: t.context as Template["context"],
    builtin: true,
    frames: t.previews,
    ...(app.demoUrl ? { demoUrl: app.demoUrl } : {}),
    rich: app.rich,
    theme: { logoUrl: app.logoUrl, palette: t.palette, font: app.font, style: t.id as Theme["style"] },
  };
}

export const TEMPLATES: Template[] = builtinData.templates.map(builtin);

export const DEFAULT_TEMPLATE_ID = "executive";

/** Retired template ids, so decks saved under an old id keep their look. */
const LEGACY_IDS: Record<string, string> = { "pidf-light": "commercial" };

// ---------------------------------------------------------------------------
// Uploaded templates (005-admin-templates): a registry filled from GET /api/templates, so
// every existing getTemplate() caller also resolves uploaded template ids.
// ---------------------------------------------------------------------------

/** The picker list from the server (built-ins not hidden, then uploaded); null until loaded. */
let serverOrder: Template[] | null = null;
/** id → newest known, and `${id}@${version}` → that version. */
const uploaded = new Map<string, Template>();

/** An uploaded template as the app uses it (theme + stage fonts from its font names). */
export function templateFromServer(p: ServerTemplate): Template {
  const fonts = fontsFromNames(p.fonts);
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    context: p.context,
    builtin: false,
    version: p.version,
    frames: p.previews,
    rich: { fonts: { ...fonts, href: p.fonts.href || fonts.href } },
    theme: { logoUrl: null, palette: p.palette, font: fontStack(p.fonts.body) },
    logo: p.logo ? { ...p.logo } : null,
    ...(Array.isArray(p.layouts) && p.layouts.length ? { layouts: p.layouts } : {}),
  };
}

/** Keep one version of an uploaded template known (e.g. the one an opened deck uses). */
export function registerTemplateVersion(p: ServerTemplate): Template {
  if (p.builtin || p.version === null) return getTemplate(p.id);
  const t = templateFromServer(p);
  const key = `${p.id}@${p.version}`;
  const known = uploaded.get(key);
  if (known && known.logo?.dataUrl && t.logo) t.logo.dataUrl = known.logo.dataUrl;
  uploaded.set(key, t);
  const newest = uploaded.get(p.id);
  if (!newest || (newest.version ?? 0) <= (p.version ?? 0)) uploaded.set(p.id, t);
  return t;
}

/** The server's picker list arrived: remember it in order. */
export function setServerTemplates(list: ServerTemplate[]): Template[] {
  serverOrder = list.map((p) => (p.builtin ? TEMPLATES.find((t) => t.id === p.id) : registerTemplateVersion(p))).filter((t): t is Template => !!t);
  return serverOrder;
}

/** The templates to offer in pickers: the server's list, or the built-ins until it loads. */
export function visibleTemplates(): Template[] {
  return serverOrder && serverOrder.length ? serverOrder : TEMPLATES;
}

export function getTemplate(id: string, version?: number | null): Template {
  if (id.startsWith("t-")) {
    const hit = (version ? uploaded.get(`${id}@${version}`) : undefined) ?? uploaded.get(id);
    if (hit) return hit;
  }
  const key = LEGACY_IDS[id] ?? id;
  return TEMPLATES.find((t) => t.id === key) ?? TEMPLATES[0];
}

/** Whether `id` names an uploaded template (its look and guide come from the server). */
export const isUploadedTemplate = (id: string) => id.startsWith("t-");

/**
 * The look a new deck keeps when made with an uploaded template (research R8, FR-009):
 * palette, fonts and logo of that version. Built-ins need none (they never change).
 */
export function lookSnapshot(t: Template, logoDataUrl?: string): DeckLook | undefined {
  if (t.builtin !== false || !t.version) return undefined;
  const fonts: RichFonts = t.rich?.fonts ?? fontsFromNames({ display: "Inter", body: "Inter", mono: "JetBrains Mono" });
  return {
    version: t.version,
    name: t.name,
    palette: { ...t.theme.palette },
    fonts: { ...fonts },
    logo: t.logo ? { url: logoDataUrl ?? t.logo.dataUrl ?? t.logo.url, placement: t.logo.placement } : null,
  };
}

/** Forget the server list (tests). */
export function resetServerTemplates(): void {
  serverOrder = null;
  uploaded.clear();
}
