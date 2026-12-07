import { DEFAULT_TEMPLATE_ID, TEMPLATES, isUploadedTemplate } from "../templates.ts";
import type { DeckBrand, Palette } from "../brand.ts";
import type { DeckLook, DiagramSpec, RichDeck, RichFigure, RichSlide, RichSourceMeta, SlideOrigin } from "./shell.ts";

/**
 * Re-open an exported deck (Import HTML). An export embeds everything in
 * <script id="ipx-data">: title, slides (with their HTML), the original pictures
 * and — since DECK_DOC_VERSION 1 — the editing data (template, Brand panel
 * settings, source, each slide's brief and figures).
 *
 * Older exports have no editing data: the template is recognised from the
 * exported colour tokens, or the colours are kept as a brand override.
 */
/** The file is an HTML page StoryMotion did not export (it can still be rebuilt by the AI). */
export class ForeignHtmlError extends Error {
  constructor() {
    super("This file is not a StoryMotion deck (no slide data found).");
    this.name = "ForeignHtmlError";
  }
}

export function parseDeckHtml(html: string): RichDeck {
  const m = /<script type="application\/json" id="ipx-data">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new ForeignHtmlError();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(m[1]);
  } catch {
    throw new Error("The deck's slide data is damaged and cannot be read.");
  }

  const used = new Set<string>();
  const slides: RichSlide[] = (Array.isArray(data.slides) ? data.slides : [])
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object" && typeof s.html === "string" && s.html.trim() !== "")
    .map((s, i) => {
      let id = typeof s.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(s.id) ? s.id : `s${i + 1}`;
      while (used.has(id)) id = `${id}x`;
      used.add(id);
      return {
        id,
        title: text(s.title) || `Slide ${i + 1}`,
        chapter: text(s.chapter) || undefined,
        layout: text(s.layout) || undefined,
        brief: text(s.brief) || undefined,
        figures: figures(s.figures),
        review: Array.isArray(s.review) && s.review.every((r) => typeof r === "string") && s.review.length ? (s.review as string[]) : undefined,
        status: "ready" as const,
        html: s.html as string,
        ...(keptOrigin(s) ? { original: keptOrigin(s) } : {}),
      };
    });
  if (slides.length === 0) throw new Error("This deck has no finished slides to edit.");

  const doc = data.doc && typeof data.doc === "object" ? (data.doc as Record<string, unknown>) : null;
  const exported = data.brand && typeof data.brand === "object" ? (data.brand as Record<string, unknown>) : {};
  let templateId: string;
  let brand: DeckBrand | undefined;
  // A deck made with an uploaded template carries its look snapshot (005, FR-009).
  const look = doc && isDeckLook(doc.look) ? doc.look : undefined;
  const templateVersion = doc && Number.isInteger(doc.templateVersion) && (doc.templateVersion as number) > 0 ? (doc.templateVersion as number) : undefined;
  if (doc && typeof doc.templateId === "string" && (TEMPLATES.some((t) => t.id === doc.templateId) || (look && isUploadedTemplate(doc.templateId)))) {
    templateId = doc.templateId;
    brand = doc.brand && typeof doc.brand === "object" ? (doc.brand as DeckBrand) : undefined;
  } else {
    const palette = paletteFromTokens(text(exported.tokens));
    const match = palette && TEMPLATES.find((t) => samePalette(t.theme.palette, palette));
    templateId = match ? match.id : DEFAULT_TEMPLATE_ID;
    const logoUrl = typeof exported.logoUrl === "string" && exported.logoUrl.startsWith("data:") ? exported.logoUrl : undefined;
    brand = palette && !match ? { palette, ...(logoUrl ? { logoUrl } : {}) } : logoUrl ? { logoUrl } : undefined;
  }

  const assets: Record<string, string> = {};
  if (data.assets && typeof data.assets === "object") {
    for (const [id, url] of Object.entries(data.assets as Record<string, unknown>)) {
      if (typeof url === "string" && /^data:image\/[a-z+.-]+;base64,/.test(url)) assets[id] = url;
    }
  }

  return {
    title: text(data.title) || "Imported presentation",
    templateId,
    slides,
    ...(brand ? { brand } : {}),
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(doc && isSource(doc.source) ? { source: doc.source } : {}),
    ...(doc && doc.specs && typeof doc.specs === "object" ? { specs: doc.specs as Record<string, DiagramSpec | null> } : {}),
    ...(look && isUploadedTemplate(templateId) ? { look, ...(templateVersion ? { templateVersion } : {}) } : {}),
  };
}

/**
 * A kept slide's source (007, data-model "Validation"): only a valid `original` on a slide whose
 * html is exactly the single original picture survives, so a hand-edited export cannot turn
 * arbitrary HTML into a slide that hides AI actions.
 */
const KEPT_HTML = /^<img class="ipx-original-img" data-ipx-asset="[A-Za-z0-9_-]{1,80}" alt="[^"<>]*">$/;
function keptOrigin(s: Record<string, unknown>): SlideOrigin | undefined {
  const o = s.original as Record<string, unknown> | undefined;
  if (!o || typeof o !== "object") return undefined;
  const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 1;
  if (typeof o.fileName !== "string" || o.fileName.length < 1 || o.fileName.length > 255 || !whole(o.n) || !whole(o.label)) return undefined;
  if (typeof s.html !== "string" || !KEPT_HTML.test(s.html)) return undefined;
  return { fileName: o.fileName, n: o.n as number, label: o.label as number };
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function figures(v: unknown): RichFigure[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const list = v
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object" && typeof f.id === "string")
    .map((f) => ({ id: f.id as string, name: text(f.name) || (f.id as string), share: Number(f.share) || 0, ...(f.page === true ? { page: true } : {}) }));
  return list.length ? list : undefined;
}

/** The four brand colours from exported CSS tokens ("--bg:#04121f;--fg:…"). */
export function paletteFromTokens(tokens: string): Palette | null {
  const get = (name: string) => new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(tokens)?.[1].toLowerCase();
  const bg = get("bg"), fg = get("fg"), accent = get("accent"), accent2 = get("accent2");
  return bg && fg && accent && accent2 ? { bg, fg, accent, accent2 } : null;
}

const samePalette = (a: Palette, b: Palette) =>
  (["bg", "fg", "accent", "accent2"] as const).every((k) => a[k].toLowerCase() === b[k].toLowerCase());

function isSource(v: unknown): v is RichSourceMeta {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (s.kind === "story" && typeof s.story === "string") || ((s.kind === "pptx" || s.kind === "html" || s.kind === "pdf") && typeof s.fileName === "string");
}

/** A look snapshot as buildDeckHtml embeds it (palette, fonts, optional logo). */
function isDeckLook(v: unknown): v is DeckLook {
  if (!v || typeof v !== "object") return false;
  const l = v as Record<string, any>;
  const hex = (c: unknown) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
  return (
    Number.isInteger(l.version) &&
    typeof l.name === "string" &&
    !!l.palette && ["bg", "fg", "accent", "accent2"].every((k) => hex(l.palette[k])) &&
    !!l.fonts && ["display", "body", "mono", "href"].every((k) => typeof l.fonts[k] === "string") &&
    (l.logo === null || l.logo === undefined || (typeof l.logo.url === "string" && ["title_closing", "corner", "none"].includes(l.logo.placement)))
  );
}
