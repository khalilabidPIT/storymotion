import { BRAND_FONTS, type DiagramSpec, type RichDeck, type RichFigure, type RichSlide, type DeckLayout } from "./shell.ts";
import { isPalette, type DeckBrand, type Palette } from "../brand.ts";

/** An imported PowerPoint's own look (theme palette and font names). */
export interface SourceLook {
  palette?: Palette;
  fonts?: { display?: string; body?: string };
}

/** Events streamed by the sidecar's /api/rich/generate (one JSON object per line). */
export type RichEvent =
  | { type: "status"; message: string }
  | { type: "plan"; title: string; look?: SourceLook; slides: PlanSlide[]; /** 012 */ layouts?: DeckLayout[] }
  | { type: "asset"; id: string; mediaType: string; data: string }
  | { type: "slide"; id: string; html: string; review?: string[]; /** a name for a slide that had none (picture-only imports) */ title?: string; /** 009: set when a redesign fell back to a faithful conversion */ tier?: "A" | "B" }
  | { type: "figure-spec"; id: string; spec: DiagramSpec | null }
  | { type: "slide-error"; id: string; error: string }
  | { type: "done" }
  | { type: "error"; error: string }
  | { type: "ping" };

/** One slide of the plan event. `n`: its source slide / page number (imports only). */
export interface PlanSlide {
  id: string; title: string; chapter?: string; layout?: string; brief?: string; figures?: RichFigure[]; n?: number;
  /** 009: the slide's tier (imports of PowerPoint and PDF slide decks). */
  tier?: "A" | "B";
  /** 009: the original's texts, for the slide check (not kept with the deck). */
  texts?: string[];
  /** 012: the template layout the plan gave this slide, and who chose it. */
  layoutId?: string;
  layoutBy?: "ai" | "person";
}

export function emptyRichDeck(title: string, templateId: string): RichDeck {
  return { title, templateId, slides: [] };
}

/**
 * The deck brand once an imported PowerPoint's look is known: its palette and
 * (when we can load it) its font. What the user already set in the Brand panel wins.
 */
export function withSourceLook(brand: DeckBrand | undefined, look: SourceLook | undefined): DeckBrand | undefined {
  if (!look) return brand;
  const next: DeckBrand = { ...brand };
  if (!next.palette && isPalette(look.palette)) next.palette = look.palette;
  if (!next.font) {
    const names = [look.fonts?.body, look.fonts?.display].filter((n): n is string => !!n).map((n) => n.toLowerCase());
    const font = BRAND_FONTS.find((f) => names.includes(f.name.toLowerCase()));
    if (font) next.font = font.name;
  }
  return Object.keys(next).length ? next : brand;
}

/** Fold one stream event into the deck. Unknown slide ids are ignored. */
export function applyRichEvent(deck: RichDeck, event: RichEvent): RichDeck {
  switch (event.type) {
    case "plan":
      return {
        ...deck,
        title: event.title || deck.title,
        brand: withSourceLook(deck.brand, event.look),
        slides: event.slides.map((s) => ({ id: s.id, title: s.title, chapter: s.chapter, layout: s.layout, brief: s.brief, figures: s.figures, status: "pending", ...(s.tier ? { tier: s.tier } : {}), ...(Number.isInteger(s.n) ? { n: s.n } : {}), ...(s.layoutId ? { layoutId: s.layoutId, layoutBy: s.layoutBy ?? "ai" } : {}) })),
        ...(event.layouts && event.layouts.length ? { layouts: event.layouts } : {}),
        assets: {},
        specs: {},
      };
    case "figure-spec":
      return { ...deck, specs: { ...deck.specs, [event.id]: event.spec } };
    case "asset":
      return { ...deck, assets: { ...deck.assets, [event.id]: `data:${event.mediaType};base64,${event.data}` } };
    case "slide":
      return updateSlide(deck, event.id, { status: "ready", html: event.html, error: undefined, review: event.review, ...(event.title ? { title: event.title } : {}), ...(event.tier ? { tier: event.tier } : {}) });
    case "slide-error":
      return updateSlide(deck, event.id, { status: "error", error: event.error });
    default:
      return deck;
  }
}

export function updateSlide(deck: RichDeck, id: string, patch: Partial<RichSlide>): RichDeck {
  if (!deck.slides.some((s) => s.id === id)) return deck;
  return { ...deck, slides: deck.slides.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

/** Move a slide from one position to another (no-op when out of range). */
export function moveSlide(deck: RichDeck, from: number, to: number): RichDeck {
  if (from === to || from < 0 || to < 0 || from >= deck.slides.length || to >= deck.slides.length) return deck;
  const slides = [...deck.slides];
  const [moved] = slides.splice(from, 1);
  slides.splice(to, 0, moved);
  return { ...deck, slides };
}

export function removeSlide(deck: RichDeck, id: string): RichDeck {
  return { ...deck, slides: deck.slides.filter((s) => s.id !== id) };
}

/** Insert ready slides right after `afterId` (used when an AI edit adds slides). */
export function insertSlidesAfter(deck: RichDeck, afterId: string, htmls: string[]): RichDeck {
  if (htmls.length === 0) return deck;
  const at = deck.slides.findIndex((s) => s.id === afterId);
  const base = deck.slides[at];
  const added: RichSlide[] = htmls.map((html, i) => ({
    id: uniqueSlideId(deck, i),
    title: `New slide ${i + 1}`,
    chapter: base?.chapter,
    status: "ready",
    html,
  }));
  const slides = [...deck.slides];
  slides.splice(at < 0 ? slides.length : at + 1, 0, ...added);
  return { ...deck, slides };
}

function uniqueSlideId(deck: RichDeck, salt: number): string {
  const taken = new Set(deck.slides.map((s) => s.id));
  let id = "";
  do id = `n${Date.now().toString(36)}${salt}${Math.random().toString(36).slice(2, 5)}`;
  while (taken.has(id));
  return id;
}

/**
 * Parse a slide selection typed by the user, with 1-based slide numbers:
 * "2-5" (a range), "2,3,6" (a list), mixed ("1-3, 7"), open ranges ("5-" to the
 * end, "-3" from the start). Empty means every slide. Returns 0-based indices
 * in deck order without duplicates, or an error to show.
 */
export function parseSlideSelection(text: string, total: number): { indices: number[] } | { error: string } {
  const all = Array.from({ length: total }, (_, i) => i);
  const input = text.trim().replace(/\s*([-–])\s*/g, "$1"); // "2 - 5" → "2-5"
  if (!input) return { indices: all };
  const picked = new Set<number>();
  const slideNo = (s: string, part: string): number | { error: string } => {
    if (!/^\d+$/.test(s)) return { error: `“${part}” is not a slide number or range (try 2-5 or 2,3,6)` };
    const n = Number(s);
    if (n < 1 || n > total) return { error: `There is no slide ${n} (the deck has ${total} slide${total === 1 ? "" : "s"})` };
    return n;
  };
  for (const part of input.split(/[,;\s]+/).filter(Boolean)) {
    const range = part.match(/^(\d*)[-–](\d*)$/);
    if (range && (range[1] || range[2])) {
      const from = range[1] ? slideNo(range[1], part) : 1;
      const to = range[2] ? slideNo(range[2], part) : total;
      if (typeof from !== "number") return from;
      if (typeof to !== "number") return to;
      if (from > to) return { error: `The range ${part} runs backwards (did you mean ${to}-${from}?)` };
      for (let n = from; n <= to; n++) picked.add(n - 1);
    } else {
      const n = slideNo(part, part);
      if (typeof n !== "number") return n;
      picked.add(n - 1);
    }
  }
  return { indices: all.filter((i) => picked.has(i)) };
}

/** 0-based indices as compact 1-based text: [1,2,3,4,7] → "2–5, 8". */
export function formatSlideSelection(indices: number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < indices.length; i++) {
    let j = i;
    while (j + 1 < indices.length && indices[j + 1] === indices[j] + 1) j++;
    runs.push(j > i ? `${indices[i] + 1}–${indices[j] + 1}` : `${indices[i] + 1}`);
    i = j;
  }
  return runs.join(", ");
}

/** Parse an NDJSON chunk stream: returns complete lines and the trailing partial line. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.map((l) => l.trim()).filter(Boolean), rest };
}

/**
 * Keep the chat pictures an AI edit placed on the slide (<img data-ipx-asset="chat-…">):
 * their data joins the deck's assets (shown, saved, exported) and the edited slide
 * lists them among its original pictures, so later edits and retries see them.
 * Pictures the edit did not use (screenshots that explained the change) are not kept.
 */
export function adoptChatImages(deck: RichDeck, slideId: string, htmls: string[], images: Array<{ id: string; url: string; mediaType: string }>): RichDeck {
  const used = images.filter((img) => htmls.some((h) => h.includes(`data-ipx-asset="${img.id}"`)));
  if (used.length === 0) return deck;
  const assets = { ...deck.assets };
  for (const img of used) assets[img.id] = img.url;
  const onSlide = used.filter((img) => htmls[0]?.includes(`data-ipx-asset="${img.id}"`));
  const slides = deck.slides.map((s) => {
    if (s.id !== slideId || onSlide.length === 0) return s;
    const figures = [...(s.figures ?? [])];
    for (const img of onSlide) {
      if (figures.some((f) => f.id === img.id)) continue;
      const n = figures.filter((f) => f.id.startsWith("chat-")).length + 1;
      figures.push({ id: img.id, name: `added-picture-${n}.${img.mediaType === "image/png" ? "png" : "jpg"}`, share: 0 });
    }
    return { ...s, figures };
  });
  return { ...deck, assets, slides };
}

// ---------------------------------------------------------------------------
// Kept slides (007-keep-original-slides, data-model.md)
// ---------------------------------------------------------------------------

/** A source slide the person chose to keep: its picture and where it came from. */
export interface KeptInput {
  fileName: string;
  n: number;
  label: number;
  title: string;
  /** The original slide as a picture (data: URL). */
  picture: string;
}

/** Whether a slide is a kept original (never sent to the AI, no AI actions). */
export function isKept(slide: RichSlide): boolean {
  return !!slide.original;
}

const escAttr = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

function randomHex(): string {
  const b = new Uint8Array(4);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The deck slide and asset for one kept source slide. */
export function keptSlide(k: KeptInput): { slide: RichSlide; assetId: string; dataUrl: string } {
  const key = randomHex();
  const assetId = `orig-${key}-${k.n}`;
  return {
    assetId,
    dataUrl: k.picture,
    slide: {
      id: `o-${key}-${k.n}`,
      title: k.title.trim() || `Slide ${k.label}`,
      status: "ready",
      html: `<img class="ipx-original-img" data-ipx-asset="${assetId}" alt="${escAttr(`Original slide ${k.label} of ${k.fileName}`)}">`,
      original: { fileName: k.fileName, n: k.n, label: k.label },
    },
  };
}

/**
 * The source position of each plan slide: its own `n` when the server sent one, else
 * the i-th entry of `rebuild` (the ticked positions, ascending).
 */
export function planPositions(planSlides: PlanSlide[], rebuild: number[]): number[] {
  return planSlides.map((s, i) => (typeof s.n === "number" && s.n >= 1 ? s.n : rebuild[i] ?? Number.MAX_SAFE_INTEGER - planSlides.length + i));
}

/**
 * Put the kept slides among the rebuilt ones, by source position. `positions[i]` is
 * where the deck's i-th non-kept slide came from (see planPositions). Kept slides already
 * in the deck are replaced, so a second plan event (regenerate) never duplicates them.
 */
export function withKeptSlides(deck: RichDeck, positions: number[], keep: KeptInput[]): RichDeck {
  const rebuilt = deck.slides.filter((s) => !isKept(s));
  const assets = { ...deck.assets };
  for (const s of deck.slides) if (isKept(s)) for (const m of (s.html ?? "").matchAll(/data-ipx-asset="([^"]+)"/g)) delete assets[m[1]];
  const placed: Array<{ at: number; rank: number; slide: RichSlide }> = rebuilt.map((slide, i) => ({ at: positions[i] ?? Number.MAX_SAFE_INTEGER, rank: i, slide }));
  keep.forEach((k, i) => {
    const { slide, assetId, dataUrl } = keptSlide(k);
    assets[assetId] = dataUrl;
    placed.push({ at: k.n, rank: rebuilt.length + i, slide });
  });
  placed.sort((a, b) => a.at - b.at || a.rank - b.rank);
  return { ...deck, assets, slides: placed.map((p) => p.slide) };
}

/** The deck outline the AI may see (kept slides left out), and a slide's index in it. */
export function aiOutline(deck: RichDeck, slideId?: string): { outline: string[]; index: number } {
  const visible = deck.slides.filter((s) => !isKept(s));
  return { outline: visible.map((s) => s.title), index: slideId ? visible.findIndex((s) => s.id === slideId) : -1 };
}

/**
 * The slides an AI edit may change (FR-016): "All slides" skips kept slides; "This slide"
 * on a kept slide is refused. `targets` is empty with no `refused` when the slide is not ready.
 */
export function aiEditTargets(deck: RichDeck, scope: "slide" | "all", currentIndex: number): { targets: RichSlide[]; refused?: string } {
  const editable = (s: RichSlide) => s.status === "ready" && !!s.html;
  if (scope === "all") {
    const targets = deck.slides.filter((s) => editable(s) && !isKept(s));
    const refused = targets.length === 0 && deck.slides.some(isKept) ? "Every slide is an original slide; AI changes are off for them." : undefined;
    return refused ? { targets, refused } : { targets };
  }
  const current = deck.slides[currentIndex];
  if (current && isKept(current)) return { targets: [], refused: "This is an original slide; AI changes are off for it." };
  return { targets: current && editable(current) ? [current] : [] };
}
