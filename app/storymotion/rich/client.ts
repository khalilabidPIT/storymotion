import { getTemplate, isUploadedTemplate } from "../templates.ts";
import type { DeckBrand } from "../brand.ts";
import { COMPONENT_GUIDE, resolveBrand, type DeckLayout, type DeckLook, type DiagramSpec, type RichDeck, type RichSlide } from "./shell.ts";
import { aiOutline, splitLines, type KeptInput, type RichEvent } from "./deck.ts";
import type { PdfSource } from "./pdfSource.ts";
import type { ChatImage } from "./attachments.ts";
import type { Tier } from "./slide-tier.mjs";
import type { ArtworkBox, ArtworkCopy, ArtworkCut } from "./slidePictures.ts";
import { apiFetch } from "../auth/api.ts";

/** What a rich deck is generated from. */
export type RichSource =
  | { kind: "story"; story: string; slideCount?: number }
  | { kind: "pptx"; file: File }
  /** An HTML presentation not made by StoryMotion, rebuilt by the AI. */
  | { kind: "html"; file: File }
  /** A PDF: a deck saved as PDF is rebuilt page by page, a document is outlined. */
  | { kind: "pdf"; file: File; /** Already read by the slide picker (007): not read again. */ read?: PdfSource };

export interface RichRequest {
  source: RichSource;
  templateId: string;
  extra?: string;
  /** Brand overrides to keep (e.g. when regenerating a rebranded deck). */
  brand?: DeckBrand;
  /** An uploaded template: the look of the version the deck keeps (005, FR-009). */
  look?: DeckLook;
  templateVersion?: number;
  /**
   * Keep original slides (007): the source positions to rebuild (ascending) and the
   * slides kept as pictures. Unset = rebuild every slide, as before.
   */
  rebuild?: number[];
  keep?: KeptInput[];
  /** 009: the tier of each slide to rebuild (aligned with `rebuild`): A faithful, B redesign. */
  tiers?: Tier[];
  /** 009: each rebuilt PowerPoint slide's picture (base64 JPEG), for the AI only. */
  pages?: Array<{ n: number; data: string }>;
  /** 009: the artwork cut out of the original slides (base64 PNG, % of the slide). */
  artwork?: ArtworkCut[];
  /** 012 US3: the outline the person reviewed (a story only): no plan call on the server. */
  plan?: OutlinePlan;
}

/** 012 US3: one planned slide of a story, as the outline review shows and edits it. */
export interface OutlinePlanSlide {
  id: string;
  title: string;
  chapter: string;
  brief: string;
  /** A layout id of the template's library, a generic layout name, or null ("Let AI choose"). */
  layout: string | null;
  layoutBy: "ai" | "person";
}

/** 012 US3: POST /api/rich/outline's reply. */
export interface OutlinePlan {
  title: string;
  templateVersion: number | null;
  /** The template's visible layouts (none: the ten generic ones). */
  layouts?: DeckLayout[];
  slides: OutlinePlanSlide[];
}

/** 012 US3: plan a story deck without generating it (the template's layouts are the server's). */
export async function planOutline(req: RichRequest, signal?: AbortSignal): Promise<OutlinePlan> {
  if (req.source.kind !== "story") throw new Error("only a story can be outlined");
  const res = await apiFetch("/api/rich/outline", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ templateId: req.templateId, style: styleFor(req), extra: req.extra ?? "", story: req.source.story, slideCount: req.source.slideCount }),
    signal,
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error((detail as { message?: string; error?: string }).message || (detail as { error?: string }).error || `outline failed: ${res.status}`);
  }
  return (await res.json()) as OutlinePlan;
}

/** The look the sidecar folds into every slide prompt: template + brand overrides. */
function styleFor(deck: Pick<RichDeck, "templateId" | "brand" | "look" | "templateVersion">) {
  const template = getTemplate(deck.templateId, deck.templateVersion);
  const { palette, fonts } = resolveBrand(deck);
  // An uploaded template: the server adds its guide for this version (research R7); the
  // browser never sends one.
  const uploaded = isUploadedTemplate(deck.templateId);
  return {
    templateId: uploaded ? deck.templateId : template.id,
    ...(uploaded ? { templateVersion: deck.templateVersion ?? deck.look?.version ?? template.version ?? undefined } : {}),
    name: uploaded ? deck.look?.name ?? template.name : template.name,
    description: template.description,
    palette,
    fonts: { display: fonts.display, body: fonts.body, mono: fonts.mono },
    /** The user's own palette: an imported PowerPoint's theme does not replace it. */
    customPalette: !!deck.brand?.palette,
  };
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error((detail as { error?: string }).error || `request failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

/**
 * A request body carrying a JSON object and one file as bytes (009): 4 bytes (big-endian)
 * with the JSON's length, the JSON, then the file. The file is never turned into a string,
 * so a PowerPoint with videos (hundreds of MB) uploads like any other. See server/router.cjs.
 */
export const UPLOAD_TYPE = "application/vnd.storymotion.upload";
export function uploadBody(json: unknown, file: Blob): Blob {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, text.length, false);
  return new Blob([head, text, file]);
}

/**
 * Generate a rich deck slide by slide. Calls `onEvent` for every streamed event
 * (plan, each finished slide, errors, done) and resolves when the stream ends.
 * Aborting `signal` cancels the run; the sidecar then stops its provider process.
 */
export async function streamRichDeck(
  req: RichRequest,
  onEvent: (event: RichEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const body: Record<string, unknown> = {
    templateId: req.templateId,
    style: styleFor(req),
    guide: COMPONENT_GUIDE,
    extra: req.extra ?? "",
  };
  let upload: Blob | null = null;
  if (req.source.kind === "pptx") {
    // The PowerPoint travels as bytes after the JSON (see uploadBody).
    upload = req.source.file;
    // Kept slides (007): the server drops every slide not listed here before any AI call.
    if (req.rebuild) body.rebuild = req.rebuild;
    if (req.tiers?.length) body.tiers = req.tiers;
    if (req.pages?.length) body.pages = req.pages;
    if (req.artwork?.length) body.artwork = req.artwork;
  }
  else if (req.source.kind === "html") body.htmlSource = await req.source.file.text();
  else if (req.source.kind === "pdf") {
    // pdf.js loads only for a PDF import (it is large and needs the DOM).
    try {
      const read = req.source.read ?? await (await import("./pdfSource.ts")).readPdf(req.source.file, (message) => { if (!signal.aborted) onEvent({ type: "status", message }); });
      // Kept pages never leave the browser (FR-006): only the ticked ones are sent.
      const ticked = req.rebuild && read.mode === "slides" ? new Set(req.rebuild) : null;
      body.pdf = ticked ? { ...read, pages: read.pages.filter((p) => ticked.has(p.n)) } : read;
      // 009: a slide deck's tiers, aligned with the pages sent.
      if (read.mode === "slides" && req.tiers?.length) body.tiers = req.tiers;
    } catch (e) {
      // Not a sidecar problem: report it as is.
      if (!signal.aborted) onEvent({ type: "error", error: (e as Error).message });
      return;
    }
    if (signal.aborted) return;
  } else if (req.source.kind === "story") {
    body.story = req.source.story;
    body.slideCount = req.source.slideCount;
    // 012 US3: the reviewed outline (the server checks it against its template version).
    if (req.plan) {
      body.plan = {
        title: req.plan.title,
        ...(req.plan.templateVersion ? { templateVersion: req.plan.templateVersion } : {}),
        slides: req.plan.slides.map(({ title, chapter, brief, layout, layoutBy }) => ({ title, chapter, brief, layout, layoutBy })),
      };
    }
  }

  // The first slide is kept: the deck title comes from the file name, not from it (FR-006).
  if (req.keep?.some((k) => k.n === 1)) body.titleFromFile = true;

  const res = await apiFetch("/api/rich/generate", {
    method: "POST",
    headers: { "content-type": upload ? UPLOAD_TYPE : "application/json" },
    body: upload ? uploadBody(body, upload) : JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => ({}));
    throw new Error((detail as { error?: string }).error || `generation failed: ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) {
      let event: RichEvent;
      try {
        event = JSON.parse(line) as RichEvent;
      } catch {
        continue;
      }
      if (event.type === "done" || event.type === "error") finished = true;
      onEvent(event);
    }
  }
  if (!finished && !signal.aborted) onEvent({ type: "error", error: "the AI sidecar closed the connection early" });
}

/** One slide of a PowerPoint's outline (007), with its automatic tier (009). */
export interface OutlineSlide { n: number; label: number; title: string; tier?: Tier; tierReason?: string }

/** Why a PowerPoint's slides could not be drawn as pictures (POST /api/rich/pptx-outline). */
export type OutlineUnavailable = "no_renderer" | "failed" | "timeout" | "mismatch" | "too_many";

/**
 * The slide picker's data for a PowerPoint (007): `onOutline` gets the visible slides at
 * once; then `onPdf` the slides drawn as a PDF (one page per slide), or `onUnavailable`.
 */
export async function streamPptxOutline(
  file: File,
  handlers: {
    signal: AbortSignal;
    onOutline: (slides: OutlineSlide[]) => void;
    onPdf: (data: Uint8Array) => void;
    onUnavailable: (reason: OutlineUnavailable) => void;
    /** 009: the artwork copy (drawn on white and on black) and its boxes, after the PDF. */
    onArtwork?: (copy: ArtworkCopy) => void;
  },
): Promise<void> {
  const res = await apiFetch("/api/rich/pptx-outline", {
    method: "POST",
    headers: { "content-type": UPLOAD_TYPE },
    body: uploadBody({}, file),
    signal: handlers.signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => ({}));
    // The router's own 404: the API server runs older code than the app (restart `npm run api`).
    if (res.status === 404) throw new Error("the server is older than the app; restart the API server");
    throw new Error((detail as { error?: string }).error || `reading the slides failed: ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) {
      let event: { type: string; slides?: OutlineSlide[]; data?: string; reason?: OutlineUnavailable; light?: string; dark?: string; pages?: number; boxes?: ArtworkBox[] };
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "outline" && Array.isArray(event.slides)) handlers.onOutline(event.slides);
      else if (event.type === "pdf" && event.data) {
        ended = true;
        handlers.onPdf(base64Bytes(event.data));
      } else if (event.type === "artwork" && event.light && event.dark && Array.isArray(event.boxes)) {
        handlers.onArtwork?.({ light: base64Bytes(event.light), dark: base64Bytes(event.dark), pages: event.pages ?? 0, boxes: event.boxes });
      } else if (event.type === "unavailable") {
        ended = true;
        handlers.onUnavailable(event.reason ?? "failed");
      }
    }
  }
  if (!ended && !handlers.signal.aborted) handlers.onUnavailable("failed");
}

/** Bytes of a base64 string. */
function base64Bytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A slide's original pictures with their data, for Claude to see again (retry / AI edit). */
export function figurePayload(deck: RichDeck, slide: RichSlide) {
  return (slide.figures ?? []).flatMap((f) => {
    const m = /^data:([^;,]+);base64,(.*)$/.exec(deck.assets?.[f.id] ?? "");
    // spec: the traced structure (null = not a diagram); unknown ones are traced by the sidecar.
    const spec = deck.specs && f.id in deck.specs ? deck.specs[f.id] : undefined;
    return m ? [{ id: f.id, name: f.name, share: f.share, mediaType: m[1], data: m[2], ...(f.page ? { page: true } : {}), ...(f.artwork ? { artwork: true } : {}), ...(f.frame ? { frame: f.frame } : {}), ...(spec !== undefined ? { spec } : {}) }] : [];
  });
}

/** What a retry / AI edit reports back besides HTML. */
export interface SlideCheck {
  /** Things to double-check on the slide (empty = nothing to flag). */
  review: string[];
  /** Diagram structures the sidecar traced for this request, by asset id. */
  specs: Record<string, DiagramSpec | null>;
}

const slideCheck = (json: { review?: unknown; specs?: unknown }): SlideCheck => ({
  review: Array.isArray(json.review) ? json.review.filter((r): r is string => typeof r === "string") : [],
  specs: json.specs && typeof json.specs === "object" ? (json.specs as Record<string, DiagramSpec | null>) : {},
});

/** (Re)generate one slide of a deck, e.g. to retry a failed or interrupted one. */
export async function generateRichSlide(
  deck: RichDeck,
  slide: RichSlide,
  signal?: AbortSignal,
  /** 011: the original slide's own picture (sent with this request only, never kept). */
  page?: { id: string; name: string; share: number; page: true; mediaType: string; data: string },
  /** 010: one layout fix: the faults found on `previousHtml` (contracts/http-api.md). */
  fix?: { problems: string[]; previousHtml: string },
  /** 012 US4: Change layout: redraw `slide.html` in that layout (an id of the library or a generic name). */
  relayout?: { layoutId: string; from?: string },
): Promise<{ html: string } & SlideCheck> {
  const json = await postJson<{ html?: string; review?: unknown; specs?: unknown }>(
    "/api/rich/slide",
    {
      deckTitle: deck.title,
      // Kept original slides are invisible to the AI (007, FR-006).
      ...aiOutline(deck, slide.id),
      slide: { title: slide.title, chapter: slide.chapter, layout: slide.layout, brief: slide.brief },
      figures: [...(page ? [page] : []), ...figurePayload(deck, slide)],
      style: styleFor(deck),
      guide: COMPONENT_GUIDE,
      extra: deck.source?.extra ?? "",
      // For "pdf" the sidecar tells a deck page (it carries its page figure) from an outlined document.
      fromPptx: deck.source?.kind === "pptx" || deck.source?.kind === "html",
      source: deck.source?.kind,
      // 009: a regenerated slide keeps its tier (none: tier A for PowerPoint / PDF slide decks).
      ...(slide.tier ? { tier: slide.tier } : {}),
      // 012: a slide in a template layout is regenerated in it (the server holds the library).
      ...(slide.layoutId ? { layoutId: slide.layoutId } : {}),
      ...(fix && fix.problems.length ? { problems: fix.problems.slice(0, 20).map((p) => p.slice(0, 300)), previousHtml: fix.previousHtml } : {}),
      ...(relayout ? { relayout: { layoutId: relayout.layoutId, html: slide.html ?? "", ...(relayout.from ? { from: relayout.from } : {}) } } : {}),
    },
    signal,
  );
  if (!json.html) throw new Error("the AI did not return a slide");
  return { html: json.html, ...slideCheck(json) };
}

/**
 * Turn an exported deck (single-file HTML) into a .pptx: the sidecar screenshots
 * every slide in a headless browser, so the PowerPoint looks exactly like the deck.
 * `onProgress` is called as slides are captured (streamed NDJSON, like generation).
 */
/** The deck HTML a StoryMotion .pptx export carries, or null when it has none. */
export async function openPptxDeck(file: File): Promise<string | null> {
  const res = await apiFetch("/api/rich/open-pptx", { method: "POST", headers: { "content-type": UPLOAD_TYPE }, body: uploadBody({}, file) });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error((detail as { error?: string }).error || `request failed: ${res.status}`);
  }
  const { html } = (await res.json()) as { html: string | null };
  return typeof html === "string" ? html : null;
}

/** PowerPoint export modes (008-editable-pptx). */
export type ExportMode = "editable" | "pixel";

/** What an export could not keep exactly (specs/008-editable-pptx/data-model.md). */
export interface ExportReport {
  mode: ExportMode;
  bytes: number;
  fontsReplaced?: { role: "display" | "body" | "mono"; from: string; to: string }[];
  fontsNotInOffice?: string[];
  lineBreaksMayDiffer?: boolean;
  keptAsPicture?: { reason: "covered" | "effect" | "emoji" | "in-illustration" | "blur"; count: number; slides: number[] }[];
}

export async function exportPptx(
  html: string,
  title: string,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
  mode: ExportMode = "editable",
): Promise<{ file: Blob; report: ExportReport }> {
  const res = await apiFetch("/api/rich/export-pptx", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ html, title, mode }),
    signal,
  }).catch((e) => {
    if (signal?.aborted) throw e;
    throw new Error("could not reach the StoryMotion sidecar (is `npm run api` running and up to date?)");
  });
  if (!res.ok || !res.body) {
    const detail = await res.json().catch(() => ({}));
    throw new Error((detail as { error?: string }).error || `export failed: ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) {
      let event: { type: string; done?: number; total?: number; data?: string; error?: string; bytes?: number; report?: ExportReport };
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === "progress") onProgress(event.done ?? 0, event.total ?? 0);
      else if (event.type === "error") throw new Error(event.error || "export failed");
      else if (event.type === "file" && event.data) {
        const type = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
        // Not fetch(`data:...`): Chrome rejects data: URLs of 20 MB or more ("Failed to fetch").
        const binary = atob(event.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return { file: new Blob([bytes], { type }), report: event.report ?? { mode, bytes: bytes.length } };
      }
    }
  }
  throw new Error("the sidecar closed the connection before the PowerPoint was ready");
}

/**
 * Edit one slide by a natural-language instruction. Returns the updated slide
 * HTML first, followed by any NEW slides the instruction asked for.
 */
export async function editRichSlide(args: {
  deck: RichDeck;
  slide: RichSlide;
  instruction: string;
  /** Screenshots the user attached to explain the change. */
  attachments?: ChatImage[];
  /** Another slide already edited with the same instruction ("All slides"): repeated changes must match it. */
  reference?: { title: string; html: string };
  signal?: AbortSignal;
}): Promise<{ note: string; slides: string[]; title?: string; deckTitle?: string; topBar?: TopBarChange; assets?: Record<string, string> } & SlideCheck> {
  const json = await postJson<{ note?: string; slides?: unknown; review?: unknown; specs?: unknown; title?: unknown; deckTitle?: unknown; topBar?: unknown; assets?: unknown }>(
    "/api/rich/edit-slide",
    {
      deckTitle: args.deck.title,
      slideTitle: args.slide.title,
      slideChapter: args.slide.chapter ?? "",
      topBar: { showTitle: args.deck.brand?.showDeckTitle !== false, showLabel: args.deck.brand?.showSlideLabel !== false, showDots: args.deck.brand?.showSlideDots !== false },
      html: args.slide.html,
      instruction: args.instruction,
      figures: figurePayload(args.deck, args.slide),
      attachments: (args.attachments ?? []).map(({ mediaType, data, id }) => ({ mediaType, data, id })),
      // An imported slide's original layout: which picture sits by which text (a logo by its company).
      layout: args.slide.brief ?? "",
      ...(args.reference ? { reference: args.reference } : {}),
      style: styleFor(args.deck),
      guide: COMPONENT_GUIDE,
    },
    args.signal,
  );
  const slides = Array.isArray(json.slides) ? json.slides.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [];
  if (slides.length === 0) throw new Error("the AI did not return an updated slide");
  const bar = json.topBar && typeof json.topBar === "object" ? (json.topBar as Record<string, unknown>) : null;
  const topBar: TopBarChange = {};
  if (bar && typeof bar.showDeckTitle === "boolean") topBar.showDeckTitle = bar.showDeckTitle;
  if (bar && typeof bar.showSlideLabel === "boolean") topBar.showSlideLabel = bar.showSlideLabel;
  if (bar && typeof bar.showSlideDots === "boolean") topBar.showSlideDots = bar.showSlideDots;
  // Icons cut out of an original picture for a redrawn diagram: new deck assets.
  const assets = json.assets && typeof json.assets === "object"
    ? Object.fromEntries(Object.entries(json.assets as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].startsWith("data:image/")))
    : {};
  return {
    note: json.note || "Updated the slide.",
    slides,
    ...(Object.keys(assets).length ? { assets } : {}),
    ...(typeof json.title === "string" && json.title.trim() ? { title: json.title.trim() } : {}),
    ...(typeof json.deckTitle === "string" && json.deckTitle.trim() ? { deckTitle: json.deckTitle.trim() } : {}),
    ...(Object.keys(topBar).length ? { topBar } : {}),
    ...slideCheck(json),
  };
}

/** Top bar label / slide dots switches an AI edit can flip (Brand panel → Top bar). */
export interface TopBarChange {
  showDeckTitle?: boolean;
  showSlideLabel?: boolean;
  showSlideDots?: boolean;
}
