"use client";
import { useEffect, useRef, useState } from "react";
import { getTemplate } from "./templates.ts";
import { brandPayload, buildDeckHtml, deckFileName, deckProgress, usesAsset, type RichDeck, type RichFigure, type SlideOrigin } from "./rich/shell.ts";
import { adoptChatImages, aiEditTargets, formatSlideSelection, insertSlidesAfter, moveSlide, parseSlideSelection, removeSlide, updateSlide } from "./rich/deck.ts";
import { editRichSlide, exportPptx, type ExportMode } from "./rich/client.ts";
import { exportSummary, formatBytes } from "./rich/exportSummary.ts";
import { connectionLines, parseConnections } from "./rich/diagram.ts";
import { MAX_CHAT_IMAGES, imageFiles, readChatImage, type ChatImage } from "./rich/attachments.ts";
import type { RichGeneration } from "./rich/useRichGeneration.ts";
import { BrandPanel } from "./editor/BrandPanel.tsx";
import { LogoMark, Wordmark } from "./Logo.tsx";
import { UserMenu } from "./auth/UserMenu.tsx";
import { SaveStatus, SyncBanner } from "./workspace/SaveStatus.tsx";
import { EditableTitle } from "./workspace/DeckActions.tsx";
import { HistoryPanel } from "./workspace/HistoryPanel.tsx";
import type { DeckSync } from "./workspace/useDeckSync.ts";
import { canRebuild, type Originals } from "./rich/originals.ts";
import { GENERIC_PICKER_LAYOUTS, LayoutPicker } from "./rich/LayoutPicker.tsx";

type ChatMsg =
  | { role: "user"; text: string; images?: string[] }
  | { role: "assistant"; text: string; undo?: (deck: RichDeck) => RichDeck }
  | { role: "error"; text: string };

type Scope = "slide" | "all";
type Panel = "chat" | "brand";

/** How many slide edits run at once for "All slides". */
const EDIT_CONCURRENCY = 3;

/** "Slide 3 of deck.pdf": where a kept slide came from (007). */
const originLabel = (o: SlideOrigin) => `Slide ${o.label} of ${o.fileName}`;

/** What to do with one original picture of an imported slide. */
type FigureAction = "redraw" | "keep" | "drop";

const FIGURE_LABELS: Record<FigureAction, string> = { redraw: "Redraw", keep: "Keep original", drop: "Drop" };
const FIGURE_HINTS: Record<FigureAction, string> = {
  redraw: "Rebuild this picture as an animated diagram, keeping its icons and colours",
  keep: "Show the original picture as-is",
  drop: "Remove this picture from the slide",
};
/** The AI edit each figure button sends (the picture itself is attached to the request). */
const FIGURE_INSTRUCTIONS: Record<FigureAction, (f: RichFigure) => string> = {
  redraw: (f) =>
    `Redraw the original picture ${f.name} (asset id "${f.id}") as an animated inline SVG diagram, keeping every label, number, arrow and icon exactly and the original's own colours (the template's fonts). Make it as large as the slide allows: use the full content width under a compact headline, as large as the original picture was on its slide. Remove <img data-ipx-asset="${f.id}"> if the slide shows it. Keep the headline and the rest of the slide.`,
  keep: (f) =>
    `Show the original picture ${f.name} as-is with <figure class="shot"><img data-ipx-asset="${f.id}" alt="…"></figure>, replacing any redrawn version of it. Keep the headline and the rest of the slide; add a short caption or callouts if useful.`,
  drop: (f) =>
    `Remove ${f.name} from this slide: neither the original picture (data-ipx-asset="${f.id}") nor any redrawn version of it. Rebalance the layout around the remaining content.`,
};

type StageWindow = Window & {
  ipx?: { serializeAll: () => Array<{ id: string; html: string | null }>; setEditing: (on: boolean) => void };
};

/**
 * RichEditor — the app's editor: an AI-designed rich deck, shown slide by slide.
 *
 *   left   — the screens rail (status, retry, reorder, delete),
 *   centre — the live stage: an isolated iframe running the rich-deck shell
 *            (rich/shell.ts). Slides stream in while generation continues; every
 *            change is pushed in with a postMessage "sync", so the slide being
 *            viewed never reloads,
 *   right  — AI chat (edit this slide / all slides) and Brand (palette, font, logo).
 *
 * Export assembles the full single-file HTML from the ready slides.
 */
export function RichEditor({
  gen,
  onHome,
  onNewStory,
  onImportPptx,
  onImportHtml,
  sync,
  originals,
}: {
  gen: RichGeneration;
  /** 011: the original slides of the PowerPoint imported in this session (for "Rebuild as original"). */
  originals?: Originals;
  /** Saving to the person's account (002-workspace); absent in static renders. */
  sync?: Pick<DeckSync, "state" | "reloadLatest" | "keepMineAsCopy"> &
    Partial<Pick<DeckSync, "deckId" | "restoreVersion" | "beforeReplace">> & { onRestore?: () => void };
  onHome: () => void;
  onNewStory: () => void;
  onImportPptx: () => void;
  onImportHtml: () => void;
}) {
  const deck = gen.deck!;
  const template = getTemplate(deck.templateId);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [frameReady, setFrameReady] = useState(false);
  const [active, setActive] = useState<{ index: number; id?: string }>({ index: 0 });
  const [panel, setPanel] = useState<Panel>("chat");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  /** The PowerPoint export in flight (or its result), shown in a floating card. */
  const [pptxJob, setPptxJob] = useState<
    { status: "running"; done: number; total: number } | { status: "done"; total: number; bytes: number; summary: string[] } | { status: "error"; error: string } | null
  >(null);
  const pptxRun = useRef<AbortController | null>(null);
  /** The "which slides?" dialog shown before a PowerPoint export; the selection is kept between exports. */
  const [pptxOpen, setPptxOpen] = useState(false);
  const [pptxRange, setPptxRange] = useState("");
  /** Export mode (008-editable-pptx): Editable is chosen every time the dialog opens. */
  const [pptxMode, setPptxMode] = useState<ExportMode>("editable");
  const [editMode, setEditMode] = useState(false);
  const [scope, setScope] = useState<Scope>("slide");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  /** The picture whose connections are being edited, with the draft text and any parse error. */
  const [connEdit, setConnEdit] = useState<{ id: string; text: string; error?: string } | null>(null);
  /** Screenshots attached to the chat message being written. */
  const [images, setImages] = useState<ChatImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const imageInput = useRef<HTMLInputElement | null>(null);
  /** The edit in flight, so the user can cancel it (the sidecar then stops its provider process). */
  const editRun = useRef<AbortController | null>(null);

  const cancelEdit = () => {
    if (!editRun.current) return;
    editRun.current.abort();
    editRun.current = null;
    setBusy(null);
  };
  // Leaving the editor cancels an edit in flight.
  useEffect(() => () => editRun.current?.abort(), []);
  // Esc cancels an edit in flight (the chat box is disabled meanwhile, so listen on the window).
  useEffect(() => {
    if (!busy) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelEdit(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenExtra, setRegenExtra] = useState("");
  const [now, setNow] = useState(Date.now());
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const deckRef = useRef(deck);
  deckRef.current = deck;

  const change = (update: (d: RichDeck) => RichDeck) => gen.setDeck((d) => (d ? update(d) : d));

  // The document is built once; slides, edits and brand changes arrive via postMessage.
  const [srcDoc] = useState(() => buildDeckHtml(deck, { live: true }));
  // Kept originals (007) are ready from the start: generation progress counts rebuilt slides only.
  const progress = { ...deckProgress(deck), kept: deck.slides.filter((s) => !!s.original).length };
  const activeSlide = deck.slides.find((s) => s.id === active.id) ?? deck.slides[active.index];
  const activeKept = !!activeSlide?.original;
  // 011: an imported PowerPoint slide can be rebuilt the other way (faithful ⇄ redesign).
  const rebuildable = canRebuild(deck, activeSlide);
  // 012 US4: Change layout (the deck's own layouts snapshot, or the ten generic ones).
  const [picking, setPicking] = useState<string | null>(null);
  const [layoutError, setLayoutError] = useState<{ id: string; message: string } | null>(null);
  const layoutChoices = deck.layouts?.length ? deck.layouts : GENERIC_PICKER_LAYOUTS;
  const currentLayout = activeSlide ? (activeSlide.layoutId ?? activeSlide.layout ?? null) : null;
  const currentLayoutName = currentLayout ? layoutChoices.find((l) => l.id === currentLayout)?.name ?? activeSlide?.layout ?? currentLayout : null;
  const relaying = !!activeSlide && picking === null && gen.retrying.has(activeSlide.id);
  const changeLayout = async (id: string, layoutId: string) => {
    setPicking(null);
    setLayoutError(null);
    try {
      await gen.changeLayout(id, layoutId);
    } catch (e) {
      setLayoutError({ id, message: (e as Error).message || "The slide could not be redrawn." });
    }
  };
  const originalsState = rebuildable && originals ? originals.state(deck) : "none";
  const activeIndex = activeSlide ? deck.slides.indexOf(activeSlide) : 0;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow) return;
      const d = e.data as { source?: string; type?: string; index?: number; id?: string };
      if (d?.source !== "ipx-deck") return;
      if (d.type === "ready") setFrameReady(true);
      else if (d.type === "active") setActive({ index: d.index ?? 0, id: d.id });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Push every deck change (new slide, edit, reorder, brand) into the running stage.
  // Original pictures are large, so each one is sent only once.
  const sentAssets = useRef<Set<string>>(new Set(Object.keys(deck.assets ?? {})));
  useEffect(() => {
    if (!frameReady) return;
    const fresh = Object.entries(deck.assets ?? {}).filter(([id]) => !sentAssets.current.has(id));
    fresh.forEach(([id]) => sentAssets.current.add(id));
    frameRef.current?.contentWindow?.postMessage(
      {
        source: "ipx-host",
        type: "sync",
        deck: { title: deck.title, slides: deck.slides, brand: brandPayload(deck), ...(fresh.length ? { assets: Object.fromEntries(fresh) } : {}) },
      },
      "*",
    );
  }, [deck, frameReady]);

  useEffect(() => {
    if (!gen.running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [gen.running]);

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  const stage = () => (frameRef.current?.contentWindow as StageWindow | null)?.ipx;
  const goto = (index: number) => frameRef.current?.contentWindow?.postMessage({ source: "ipx-host", type: "goto", index }, "*");

  const setFrameEditing = (on: boolean) => {
    stage()?.setEditing(on);
    setEditMode(on);
  };

  /** Pull inline text edits out of the stage and into the deck. */
  const captureInlineEdits = (): RichDeck => {
    const api = stage();
    let next = deckRef.current;
    if (api) {
      for (const { id, html } of api.serializeAll()) {
        const slide = next.slides.find((s) => s.id === id);
        // Kept slides (007, FR-017) keep their stored html whatever the page reports.
        if (html && slide?.status === "ready" && !slide.original && slide.html !== html) next = updateSlide(next, id, { html });
      }
    }
    return next;
  };

  const saveInline = () => {
    const next = captureInlineEdits();
    setFrameEditing(false);
    change(() => next);
  };

  /** The deck to export (with unsaved inline edits), or null if the user backs out. */
  const deckToExport = (): RichDeck | null => {
    const current = editMode ? captureInlineEdits() : deck;
    const p = deckProgress(current);
    if (p.ready === 0) return null;
    if (p.ready < p.total) {
      const missing = p.total - p.ready;
      const ok = window.confirm(
        `${missing} slide${missing === 1 ? " is" : "s are"} not ready yet${gen.running ? " (still generating)" : ""}.\n\nExport the ${p.ready} ready slide${p.ready === 1 ? "" : "s"} now?`,
      );
      if (!ok) return null;
    }
    return current;
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportHtml = () => {
    const current = deckToExport();
    if (!current) return;
    download(new Blob([buildDeckHtml(current)], { type: "text/html;charset=utf-8" }), deckFileName(current.title));
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2500);
  };

  /** Export the slides picked in the PowerPoint dialog (all ready slides when left empty). */
  const startPowerPoint = () => {
    const current = editMode ? captureInlineEdits() : deck;
    const sel = parseSlideSelection(pptxRange, current.slides.length);
    if ("error" in sel) return;
    const slides = sel.indices.map((i) => current.slides[i]).filter((s) => s.status === "ready" && s.html);
    if (slides.length === 0) return;
    const partial = pptxRange.trim() !== "";
    setPptxOpen(false);
    exportPowerPoint({ ...current, slides }, partial ? `${current.title} slides ${formatSlideSelection(sel.indices)}` : current.title, pptxMode);
  };

  /**
   * Runs in the background: the deck is snapshotted when the export starts, so the
   * user can keep editing while the progress card counts captured slides.
   */
  const exportPowerPoint = async (current: RichDeck, fileTitle: string, mode: ExportMode) => {
    const run = new AbortController();
    pptxRun.current = run;
    const total = deckProgress(current).ready;
    setPptxJob({ status: "running", done: 0, total });
    try {
      const { file, report } = await exportPptx(
        buildDeckHtml(current),
        current.title,
        (done, n) => { if (pptxRun.current === run) setPptxJob({ status: "running", done, total: n }); },
        run.signal,
        mode,
      );
      if (pptxRun.current !== run) return;
      download(file, deckFileName(fileTitle, "pptx"));
      // FR-025: what could not be kept exactly stays on screen until closed; otherwise the card goes after 4 s.
      const summary = exportSummary(report);
      setPptxJob({ status: "done", total, bytes: file.size, summary });
      if (!summary.length) setTimeout(() => setPptxJob((j) => (j?.status === "done" && !j.summary.length ? null : j)), 4000);
    } catch (e) {
      if (run.signal.aborted || pptxRun.current !== run) return;
      setPptxJob({ status: "error", error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (pptxRun.current === run) pptxRun.current = null;
    }
  };

  const cancelPowerPoint = () => {
    pptxRun.current?.abort();
    pptxRun.current = null;
    setPptxJob(null);
  };

  const present = () => frameRef.current?.requestFullscreen?.();

  const deleteSlide = (index: number) => {
    const slide = deck.slides[index];
    if (!slide) return;
    if (slide.status === "ready" && !window.confirm(`Delete slide ${index + 1} “${slide.title}”?`)) return;
    change((d) => removeSlide(d, slide.id));
  };

  /** Regenerate the whole deck, after keeping the current state as a version (002-workspace R6). */
  const regenerate = (extra?: string) => {
    void (sync?.beforeReplace?.() ?? Promise.resolve()).finally(() => gen.regenerate(extra));
  };

  const openRegenerate = () => {
    setRegenExtra(deck.source?.extra ?? "");
    setRegenOpen(true);
  };

  /** Add pasted / dropped / picked screenshots to the message being written. */
  const addImages = async (files: File[]) => {
    if (!files.length) return;
    const room = MAX_CHAT_IMAGES - images.length;
    if (room <= 0) {
      setMessages((m) => [...m, { role: "error", text: `At most ${MAX_CHAT_IMAGES} images per message.` }]);
      return;
    }
    try {
      const read = await Promise.all(files.slice(0, room).map(readChatImage));
      setImages((cur) => [...cur, ...read].slice(0, MAX_CHAT_IMAGES));
    } catch (e) {
      setMessages((m) => [...m, { role: "error", text: (e as Error).message }]);
    }
  };

  /** Send what the user typed (and the screenshots they attached) in the chat. */
  const sendEdit = () => {
    const typed = input.trim();
    if ((!typed && images.length === 0) || busy) return;
    const instruction = typed || `Apply the changes shown in the attached screenshot${images.length > 1 ? "s" : ""}.`;
    const attached = images;
    setInput("");
    setImages([]);
    runEdit(instruction, scope, instruction, undefined, attached);
  };

  /** One original picture of the current slide: redraw it, show it as-is, or drop it (an AI edit, undoable). */
  const figureAction = (figure: RichFigure, action: FigureAction) => {
    if (busy) return;
    runEdit(FIGURE_INSTRUCTIONS[action](figure), "slide", `${FIGURE_LABELS[action]}: ${figure.name}`);
  };

  /** Save edited connections for a picture and redraw it from them. */
  const saveConnections = (figure: RichFigure) => {
    const spec = deck.specs?.[figure.id];
    if (!connEdit || !spec) return;
    const parsed = parseConnections(connEdit.text, spec);
    if ("error" in parsed) {
      setConnEdit({ ...connEdit, error: parsed.error });
      return;
    }
    setConnEdit(null);
    const update = (d: RichDeck): RichDeck => ({ ...d, specs: { ...d.specs, [figure.id]: parsed.spec } });
    change(update);
    runEdit(FIGURE_INSTRUCTIONS.redraw(figure), "slide", `Redraw with corrected connections: ${figure.name}`, update(deckRef.current));
  };

  /**
   * Undo for an edit: restores only the slides it touched (and drops slides it
   * added), so slides that finished generating in the meantime are kept.
   */
  const undoFor = (base: RichDeck, touched: RichDeck["slides"]) => {
    const before = new Map(touched.map((t) => [t.id, { html: t.html, review: t.review, title: t.title }]));
    const existing = new Set(base.slides.map((t) => t.id));
    return (d: RichDeck): RichDeck => ({
      ...d,
      // Top bar changes an edit made (deck title, label switches) are undone with it.
      title: base.title,
      brand: { ...d.brand, showDeckTitle: base.brand?.showDeckTitle, showSlideLabel: base.brand?.showSlideLabel, showSlideDots: base.brand?.showSlideDots },
      slides: d.slides.filter((t) => existing.has(t.id)).map((t) => (before.has(t.id) ? { ...t, ...before.get(t.id) } : t)),
    });
  };

  /** Apply a natural-language edit to the current slide (or every ready slide). */
  const runEdit = async (instruction: string, scope: Scope, label = instruction, from?: RichDeck, attachments: ChatImage[] = []) => {
    const base = editMode ? captureInlineEdits() : from ?? deckRef.current;
    if (editMode) {
      setFrameEditing(false);
      change(() => base);
    }
    // Kept slides are never sent to the AI (007, FR-016).
    const { targets, refused } = aiEditTargets(base, scope, base.slides.findIndex((s) => s.id === activeSlide?.id));
    if (targets.length === 0) {
      setMessages((m) => [...m, { role: "error", text: refused ?? "This slide is not ready yet — wait for it (or retry it), or pick “All slides”." }]);
      return;
    }
    setMessages((m) => [...m, { role: "user", text: scope === "all" ? `All slides: ${label}` : label, ...(attachments.length ? { images: attachments.map((a) => a.url) } : {}) }]);
    setBusy(scope === "all" ? `Editing ${targets.length} slides…` : "Editing this slide…");
    const ctrl = new AbortController();
    editRun.current = ctrl;
    const notes: string[] = [];
    const failures: string[] = [];
    const edited = new Set<string>();
    let done = 0;
    // "All slides": one slide first (a content slide, not the cover, when there are enough), then the
    // rest in parallel with its result as the model, so what the instruction adds or moves on every
    // slide (logos, a footer, a badge) ends up identical everywhere.
    const lead = targets.length > 1 ? targets[targets.length > 2 ? 1 : 0] : undefined;
    /** The first slide edited in an "All slides" run: the model the others copy (same logos, same places). */
    let reference: { title: string; html: string } | undefined;
    const editOne = async (slide: RichDeck["slides"][number]) => {
      try {
        const result = await editRichSlide({ deck: base, slide, instruction, attachments, reference, signal: ctrl.signal });
        if (ctrl.signal.aborted) return; // cancelled while the reply was on its way: drop it
        if (scope === "all" && !reference && slide === lead) reference = { title: result.title ?? slide.title, html: result.slides[0] };
        edited.add(slide.id);
        change((d) => {
          const next = adoptChatImages(
            insertSlidesAfter(updateSlide(d, slide.id, { html: result.slides[0], review: result.review, ...(result.title ? { title: result.title } : {}) }), slide.id, result.slides.slice(1)),
            slide.id,
            result.slides,
            attachments,
          );
          return {
            ...next,
            ...(result.assets ? { assets: { ...next.assets, ...result.assets } } : {}),
            specs: { ...d.specs, ...result.specs },
            ...(result.deckTitle ? { title: result.deckTitle } : {}),
            ...(result.topBar ? { brand: { ...d.brand, ...result.topBar } } : {}),
          };
        });
        notes.push(result.note);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        failures.push(`${slide.title}: ${(err as Error).message}`);
      }
      done++;
      if (scope === "all" && !ctrl.signal.aborted) setBusy(`Editing slides… ${done}/${targets.length}`);
    };
    if (lead) await editOne(lead);
    const rest = targets.filter((t) => t !== lead);
    let next = 0;
    const work = async () => {
      while (next < rest.length && !ctrl.signal.aborted) await editOne(rest[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(EDIT_CONCURRENCY, rest.length) }, work));
    const cancelled = ctrl.signal.aborted;
    if (editRun.current === ctrl) {
      editRun.current = null;
      setBusy(null);
    }
    if (cancelled) {
      setMessages((m) => [...m, notes.length
        ? { role: "assistant", text: `Stopped. ${notes.length} of ${targets.length} slides were already updated; the rest are unchanged.`, undo: undoFor(base, targets.filter((t) => edited.has(t.id))) }
        : { role: "assistant", text: "Cancelled — nothing was changed." }]);
      return;
    }
    if (notes.length) {
      const text = scope === "all" ? `Updated ${notes.length} slide${notes.length === 1 ? "" : "s"}. ${notes[0]}` : notes[0];
      setMessages((m) => [...m, { role: "assistant", text, undo: undoFor(base, targets) }]);
    }
    if (failures.length) setMessages((m) => [...m, { role: "error", text: failures.join("\n") }]);
  };

  const elapsed = gen.startedAt ? Math.max(0, Math.floor((now - gen.startedAt) / 1000)) : 0;
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div className="sl-app">
      <header className="sl-topbar">
        <div className="sl-brand-mark sl-brand-clickable" onClick={onHome} title="Back to my dashboard" role="button" tabIndex={0}>
          <LogoMark size={24} />
          <Wordmark />
        </div>
        <div className="sm-editor-title">
          <EditableTitle title={deck.title} onChange={(title) => gen.setDeck((d) => (d ? { ...d, title } : d))} />
          {sync ? <SaveStatus state={sync.state} /> : null}
        </div>
        <div className="sl-rich-progress" role="status" aria-live="polite">
          {gen.running ? (
            <>
              <span className="sl-rich-dots"><i /><i /><i /></span>
              <span>
                {gen.status ?? (progress.total - progress.kept ? `${progress.ready - progress.kept} of ${progress.total - progress.kept} slides ready${progress.kept ? ` · ${progress.kept} kept as originals` : ""}` : "Starting…")} · {clock}
              </span>
              {progress.total ? (
                <span className="sl-rich-progress-bar"><i style={{ width: `${((progress.ready - progress.kept) / Math.max(1, progress.total - progress.kept)) * 100}%` }} /></span>
              ) : null}
            </>
          ) : progress.total ? (
            <span>
              {progress.ready} of {progress.total} slides · {template.name}
              {progress.failed ? ` · ${progress.failed} to retry` : ""}
            </span>
          ) : null}
        </div>
        <div className="sl-topbar-actions">
          <button onClick={onNewStory}>✨ New from story</button>
          <button onClick={onImportPptx} title="Upload a .pptx or .pdf and rebuild it as a rich animated deck">📥 Import PowerPoint / PDF</button>
          <button onClick={onImportHtml} title="Open a StoryMotion .html or .pptx export to finish or edit it (other files can be rebuilt)">📂 Open deck</button>
          {sync?.deckId && sync.restoreVersion ? (
            <button onClick={() => setHistoryOpen(true)} title="See earlier versions of this deck and restore one">🕘 History</button>
          ) : null}
          {gen.running ? (
            <button onClick={gen.cancel} title="Stop generating; slides already finished are kept">■ Stop</button>
          ) : (
            <button
              onClick={openRegenerate}
              disabled={!gen.canRegenerate}
              title={gen.canRegenerate ? "Generate a fresh deck from the same input" : "Import the PowerPoint again to regenerate it"}
            >
              ↻ Regenerate
            </button>
          )}
          {editMode ? (
            <button className="sl-primary" onClick={saveInline}>✓ Save text edits</button>
          ) : (
            <button
              onClick={() => setFrameEditing(true)}
              disabled={activeSlide?.status !== "ready" || activeKept}
              title={activeKept ? "This is an original slide: its text cannot be edited" : "Click any text on the current slide and type to edit it"}
            >
              ✎ Edit text
            </button>
          )}
          <button onClick={exportHtml} disabled={progress.ready === 0} title="Download the deck as a single HTML file">
            {downloaded ? "✓ Downloaded" : "⬇ Export HTML"}
          </button>
          <button
            onClick={() => { setPptxMode("editable"); setPptxOpen(true); }}
            disabled={progress.ready === 0 || pptxJob?.status === "running"}
            aria-busy={pptxJob?.status === "running"}
            title="Download the deck as PowerPoint, with text you can edit (or pixel-exact pictures) and its entrance animations"
          >
            {pptxJob?.status === "running" ? "Exporting…" : "⬇ Export PPTX"}
          </button>
          <button className="sl-primary" onClick={present}>▶ Present</button>
          <UserMenu />
        </div>
      </header>

      {sync ? (
        <SyncBanner
          state={sync.state}
          onReloadLatest={() => void sync.reloadLatest()}
          onKeepMine={sync.keepMineAsCopy}
          onRestore={sync.onRestore}
        />
      ) : null}
      {gen.error ? (
        <div className="sl-banner" role="alert">
          <span>⚠ {gen.error}</span>
          {!gen.running && gen.canRegenerate ? <button onClick={() => regenerate()}>Try again</button> : null}
        </div>
      ) : null}

      <div className="sl-workspace">
        <aside className="sl-rail">
          <div className="sl-rail-head">
            <span>Screens</span>
            <span className="sl-rail-count">{progress.total ? `${progress.ready}/${progress.total}` : ""}</span>
          </div>
          <ol className="sl-rail-list">
            {deck.slides.length === 0 ? <li className="sl-rail-empty">{gen.status ?? "Outlining…"}</li> : null}
            {deck.slides.map((s, i) => (
              <li
                key={s.id}
                className={i === activeIndex ? "sl-rail-item sl-current" : "sl-rail-item"}
                onClick={() => goto(i)}
                onDoubleClick={() => {
                  const next = window.prompt("Slide title (also shown in the top bar when the slide has no chapter):", s.title);
                  if (next && next.trim() && next.trim() !== s.title) change((d) => updateSlide(d, s.id, { title: next.trim() }));
                }}
                title={s.error ? `${s.title} — ${s.error}` : `${s.title} (double-click to rename)`}
              >
                <span className="sl-rail-num">{i + 1}</span>
                <span className="sl-rail-label">{s.title}</span>
                {s.original ? (
                  <span className="sl-rail-original" title={originLabel(s.original)}>Original</span>
                ) : null}
                <span className={`sl-rail-status sl-rail-status-${s.status}`} aria-label={s.status}>
                  {s.status === "pending" ? <i className="sl-rail-spin" /> : s.status === "error" ? "!" : null}
                </span>
                {s.status === "ready" && s.review?.length ? (
                  <span className="sl-rail-review" title={`Check this slide:\n${s.review.join("\n")}`} aria-label="needs a check">⚠</span>
                ) : null}
                <span className="sl-rail-tools" onClick={(e) => e.stopPropagation()}>
                  {s.status === "error" && !s.original ? (
                    <button title="Generate this slide again" onClick={() => gen.retrySlide(s.id)}>↻</button>
                  ) : null}
                  <button title="Move up" onClick={() => change((d) => moveSlide(d, i, i - 1))}>↑</button>
                  <button title="Move down" onClick={() => change((d) => moveSlide(d, i, i + 1))}>↓</button>
                  <button title="Delete" onClick={() => deleteSlide(i)}>✕</button>
                </span>
              </li>
            ))}
          </ol>
        </aside>

        <main className="sl-canvas">
          <iframe ref={frameRef} className="sl-stage-frame" srcDoc={srcDoc} title={deck.title} allow="fullscreen" allowFullScreen />
          {editMode ? <p className="sl-canvas-hint">✎ Click any text on this slide and type. Hit “Save text edits” when done.</p> : null}
        </main>

        <aside className="sl-inspector">
          <div className="sl-inspector-tabs">
            <button className={panel === "chat" ? "sl-active-tab" : ""} onClick={() => setPanel("chat")}>✦ AI chat</button>
            <button className={panel === "brand" ? "sl-active-tab" : ""} onClick={() => setPanel("brand")}>Brand</button>
          </div>

          {panel === "brand" ? (
            <BrandPanel deck={deck} onChange={(brand) => change((d) => ({ ...d, brand }))} onTitle={(title) => change((d) => ({ ...d, title }))} />
          ) : (
            <div className="sl-rich-chat">
              <div className="sl-rich-scope" role="radiogroup" aria-label="Apply edits to">
                <button role="radio" aria-checked={scope === "slide"} className={scope === "slide" ? "sl-toggle-on" : ""} onClick={() => setScope("slide")}>
                  This slide{activeSlide ? ` (${String(activeIndex + 1).padStart(2, "0")})` : ""}
                </button>
                <button role="radio" aria-checked={scope === "all"} className={scope === "all" ? "sl-toggle-on" : ""} onClick={() => setScope("all")}>
                  All slides
                </button>
              </div>
              {activeKept && activeSlide?.original ? (
                <p className="sl-rich-original-note" role="note">
                  <span className="sl-rail-original">Original</span> {originLabel(activeSlide.original)}. AI changes and text edits are off for this slide; you can still move or delete it.
                </p>
              ) : null}
              {rebuildable && activeSlide ? (
                <div className="sl-rich-rebuild">
                  <span>
                    Rebuilt as <b>{(activeSlide.tier ?? "A") === "A" ? "Faithful" : "Redesign"}</b>
                  </span>
                  {(activeSlide.tier ?? "A") === "B" ? (
                    <button
                      disabled={gen.running || gen.retrying.has(activeSlide.id) || originalsState === "drawing"}
                      title={
                        originalsState === "drawing"
                          ? "The original slides are still being drawn (logos and the slide's picture): a moment…"
                          : originalsState === "ready"
                            ? "Rebuild this slide like the original: its layout, colours, charts and logos"
                            : "Rebuild this slide like the original. Its picture and drawn logos are only available right after importing the PowerPoint in this session."
                      }
                      onClick={() => void gen.rebuildSlide(activeSlide.id, "A", originals)}
                    >
                      {originalsState === "drawing" ? "Preparing the original…" : "Rebuild as original"}
                    </button>
                  ) : (
                    <button
                      disabled={gen.running || gen.retrying.has(activeSlide.id)}
                      title="Redesign this slide in the template's style (every word and picture kept)"
                      onClick={() => void gen.rebuildSlide(activeSlide.id, "B", originals)}
                    >
                      Redesign
                    </button>
                  )}
                </div>
              ) : null}
              {activeSlide && !activeKept && (activeSlide.status === "ready" || gen.retrying.has(activeSlide.id)) ? (
                <div className="sl-rich-layout">
                  <div className="sl-rich-layout-head">
                    <span>
                      Layout: <b>{currentLayoutName ?? "—"}</b>
                      {activeSlide.layoutBy === "person" ? <em> · your choice</em> : null}
                    </span>
                    <button
                      disabled={gen.running || gen.retrying.has(activeSlide.id) || !!busy || !activeSlide.html}
                      aria-expanded={picking === activeSlide.id}
                      title="Redraw this slide in another layout, with the same content"
                      onClick={() => setPicking(picking === activeSlide.id ? null : activeSlide.id)}
                    >
                      Change layout
                    </button>
                  </div>
                  {relaying ? <p className="sl-rich-layout-status" role="status">Redrawing…</p> : null}
                  {layoutError?.id === activeSlide.id ? <p className="sl-rich-layout-error" role="alert">{layoutError.message} The slide is unchanged.</p> : null}
                  {gen.layoutChanged.has(activeSlide.id) && !gen.retrying.has(activeSlide.id) ? (
                    <p className="sl-rich-layout-note" role="status">
                      Layout changed · <button onClick={() => gen.undoLayout(activeSlide.id)}>Undo</button>
                    </p>
                  ) : null}
                  {!activeSlide.figures?.length && activeSlide.status === "ready" && activeSlide.review?.length ? (
                    <div className="sl-rich-review" role="note">
                      <b>⚠ Check this slide</b>
                      <ul>{activeSlide.review.map((r, i) => <li key={i}>{r}</li>)}</ul>
                    </div>
                  ) : null}
                  {picking === activeSlide.id ? (
                    <LayoutPicker
                      layouts={layoutChoices.filter((l) => l.id !== currentLayout)}
                      value={null}
                      onChange={(id) => id && void changeLayout(activeSlide.id, id)}
                      palette={getTemplate(deck.templateId, deck.templateVersion).theme.palette}
                      label={`Layout for slide ${activeIndex + 1}`}
                    />
                  ) : null}
                </div>
              ) : null}
              {activeSlide?.figures?.length && !activeKept ? (
                <div className="sl-rich-figures">
                  {activeSlide.figures.some((f) => !f.page) ? <p className="sl-rich-figures-head">Original pictures on this slide</p> : null}
                  {activeSlide.status === "ready" && activeSlide.review?.length ? (
                    <div className="sl-rich-review" role="note">
                      <b>⚠ Check this slide</b>
                      <ul>{activeSlide.review.map((r, i) => <li key={i}>{r}</li>)}</ul>
                    </div>
                  ) : null}
                  {/* A PDF page render is the AI's reference, not a picture of the slide. */}
                  {activeSlide.figures.filter((f) => !f.page).map((f) => {
                    const shown = !!activeSlide.html && usesAsset(activeSlide.html, f.id);
                    const url = deck.assets?.[f.id];
                    return (
                      <div key={f.id} className="sl-rich-figure">
                        {url ? <img src={url} alt="" /> : <span className="sl-rich-figure-missing" title="Picture not available in this browser">?</span>}
                        <div className="sl-rich-figure-body">
                          <span className="sl-rich-figure-name" title={f.name}>{f.name}</span>
                          <span className="sl-rich-figure-state">{shown ? "Shown as original" : "Redrawn or not shown"}</span>
                          <div className="sl-rich-figure-actions">
                            {(["redraw", "keep", "drop"] as const).map((a) => (
                              <button
                                key={a}
                                className={a === "keep" && shown ? "sl-toggle-on" : ""}
                                onClick={() => figureAction(f, a)}
                                disabled={!!busy || activeSlide.status !== "ready" || (a !== "drop" && !url)}
                                title={FIGURE_HINTS[a]}
                              >
                                {FIGURE_LABELS[a]}
                              </button>
                            ))}
                          </div>
                          {(() => {
                            const spec = deck.specs?.[f.id];
                            if (!spec) return null;
                            if (connEdit?.id === f.id) {
                              return (
                                <div className="sl-rich-conn-edit">
                                  <textarea
                                    value={connEdit.text}
                                    onChange={(e) => setConnEdit({ id: f.id, text: e.target.value })}
                                    rows={Math.min(10, spec.edges.length + 2)}
                                    spellCheck={false}
                                    aria-label="Connections, one per line"
                                  />
                                  <p className="sl-rich-conn-help">One per line: Box → Box. Also ←, ↔, —; add [dashed] or "label".</p>
                                  {connEdit.error ? <p className="sl-rich-conn-error">{connEdit.error}</p> : null}
                                  <div className="sl-rich-figure-actions">
                                    <button onClick={() => setConnEdit(null)}>Cancel</button>
                                    <button className="sl-primary" onClick={() => saveConnections(f)} disabled={!!busy || activeSlide.status !== "ready" || !url}>Save &amp; redraw</button>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <details className="sl-rich-conns">
                                <summary>Connections ({spec.edges.length}){spec.unclear.length ? " · ⚠ unclear" : ""}</summary>
                                <pre>{connectionLines(spec)}</pre>
                                {spec.unclear.length ? <p className="sl-rich-conn-help">Unclear in the original: {spec.unclear.join(" · ")}</p> : null}
                                <button onClick={() => setConnEdit({ id: f.id, text: connectionLines(spec) })} disabled={!!busy}>Edit connections</button>
                              </details>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div className="sl-rich-chat-transcript" ref={transcriptRef}>
                {messages.length === 0 ? (
                  <div className="sl-rich-chat-empty">
                    <p>Describe a change and your configured AI provider applies it to {scope === "all" ? "every slide" : "the slide you are viewing"}.</p>
                    <div className="sl-rich-chat-suggest">
                      {["Make the headline punchier", "Turn the points into three cards", "Add a diagram on the right", "Add a slide after this one about pricing"].map((s) => (
                        <button key={s} onClick={() => setInput(s)}>{s}</button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m, i) => (
                    <div key={i} className={`sl-rich-msg sl-rich-msg-${m.role}`}>
                      {m.role === "user" && m.images?.length ? (
                        <span className="sl-rich-msg-images">{m.images.map((u, k) => <img key={k} src={u} alt={`Attached screenshot ${k + 1}`} />)}</span>
                      ) : null}
                      <span>{m.text}</span>
                      {m.role === "assistant" && m.undo ? (
                        <button className="sl-rich-undo" onClick={() => change(m.undo!)}>Undo</button>
                      ) : null}
                    </div>
                  ))
                )}
                {busy ? (
                  <div className="sl-rich-msg sl-rich-msg-status">
                    <span className="sl-rich-dots"><i /><i /><i /></span>
                    <span className="sl-rich-busy-text">{busy}</span>
                    <button className="sl-rich-cancel" onClick={cancelEdit} title="Stop this edit (Esc)">Cancel</button>
                  </div>
                ) : null}
              </div>
              <div
                className={dragging ? "sl-rich-chat-input sl-rich-chat-drop" : "sl-rich-chat-input"}
                onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes("Files")) { e.preventDefault(); setDragging(true); } }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); if (!busy) addImages(imageFiles(e.dataTransfer)); }}
              >
                {images.length ? (
                  <div className="sl-rich-attachments">
                    {images.map((img, k) => (
                      <span key={k} className="sl-rich-attachment">
                        <img src={img.url} alt={`Screenshot ${k + 1}`} />
                        <button title="Remove screenshot" aria-label={`Remove screenshot ${k + 1}`} onClick={() => setImages((cur) => cur.filter((_, j) => j !== k))}>✕</button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <textarea
                  className="sl-rich-chat-text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendEdit(); } }}
                  onPaste={(e) => {
                    const files = imageFiles(e.clipboardData);
                    if (files.length) { e.preventDefault(); addImages(files); }
                  }}
                  placeholder={images.length ? "Describe the change shown (optional)…" : scope === "all" ? "e.g. make every headline shorter…" : "e.g. change the title of this slide…"}
                  rows={3}
                  disabled={!!busy}
                />
                <div className="sl-rich-chat-actions">
                  <button
                    className="sl-rich-attach"
                    title="Attach images — a screenshot that shows what to change, or a photo to add — or paste (Ctrl+V) or drop them here"
                    aria-label="Attach images"
                    onClick={() => imageInput.current?.click()}
                    disabled={!!busy || images.length >= MAX_CHAT_IMAGES}
                  >
                    📎 Screenshot{images.length ? ` (${images.length}/${MAX_CHAT_IMAGES})` : ""}
                  </button>
                  {busy ? (
                    <button className="sl-rich-send sl-rich-stop" onClick={cancelEdit} title="Stop this edit (Esc)">■ Cancel</button>
                  ) : (
                    <button className="sl-primary sl-rich-send" onClick={sendEdit} disabled={!input.trim() && images.length === 0}>
                      Send ↵
                    </button>
                  )}
                </div>
                <input
                  ref={imageInput}
                  type="file"
                  accept="image/*,.svg"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    addImages(files);
                  }}
                />
              </div>
              <p className="sl-rich-chat-hint">Enter to send · Shift+Enter for a new line · paste or drop images · ~30–90 s per edit</p>
            </div>
          )}
        </aside>
      </div>

      {regenOpen ? (
        <div className="sl-rich-overlay" role="dialog" aria-modal="true" aria-labelledby="sl-regen-title">
          <div className="sl-rich-overlay-card sl-rich-form">
            <h3 id="sl-regen-title">↻ Regenerate deck</h3>
            <p>
              Builds a fresh {template.name} deck from{" "}
              {deck.source?.kind === "pptx" ? <>your PowerPoint <strong>{deck.source.fileName}</strong></> : deck.source?.kind === "html" ? <>your HTML presentation <strong>{deck.source.fileName}</strong></> : deck.source?.kind === "pdf" ? <>your PDF <strong>{deck.source.fileName}</strong></> : "your story"}. The current slides are replaced;
              your brand settings are kept. Add any extra design or content instructions (optional).
            </p>
            <textarea
              className="sl-rich-extra"
              placeholder={"e.g. Keep it minimal. Put the metrics slide first. Emphasise cost savings for the CFO."}
              value={regenExtra}
              onChange={(e) => setRegenExtra(e.target.value)}
              rows={5}
              autoFocus
            />
            <div className="sl-rich-form-actions">
              <button onClick={() => setRegenOpen(false)}>Cancel</button>
              <button className="sl-primary" onClick={() => { setRegenOpen(false); regenerate(regenExtra); }}>Regenerate ✨</button>
            </div>
            <p className="sl-rich-hint">Slides appear one by one as they are ready.</p>
          </div>
        </div>
      ) : null}

      {pptxOpen ? (() => {
        const sel = parseSlideSelection(pptxRange, deck.slides.length);
        const chosen = "indices" in sel ? sel.indices : [];
        const ready = chosen.filter((i) => deck.slides[i].status === "ready" && deck.slides[i].html);
        const skipped = chosen.filter((i) => !ready.includes(i));
        return (
          <div className="sl-rich-overlay" role="dialog" aria-modal="true" aria-labelledby="sl-pptx-title" onClick={(e) => { if (e.target === e.currentTarget) setPptxOpen(false); }}>
            <div className="sl-rich-overlay-card sl-rich-form">
              <h3 id="sl-pptx-title">⬇ Export PowerPoint</h3>
              <fieldset className="sl-pptx-mode">
                <legend>Format</legend>
                <label className={pptxMode === "editable" ? "on" : ""}>
                  <input className="sl-pptx-radio" type="radio" name="sl-pptx-mode" value="editable" checked={pptxMode === "editable"} onChange={() => setPptxMode("editable")} />
                  <span><strong>Editable</strong> Text and shapes you can change in PowerPoint, in the template's fonts. Smaller file.</span>
                </label>
                <label className={pptxMode === "pixel" ? "on" : ""}>
                  <input className="sl-pptx-radio" type="radio" name="sl-pptx-mode" value="pixel" checked={pptxMode === "pixel"} onChange={() => setPptxMode("pixel")} />
                  <span><strong>Pixel-exact</strong> Looks exactly like the deck. Slides are pictures; text is in the speaker notes.</span>
                </label>
              </fieldset>
              <p>Choose the slides to export, using the numbers in the Screens list. Leave empty for the whole deck.</p>
              <input
                className="sl-rich-extra"
                value={pptxRange}
                onChange={(e) => setPptxRange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") startPowerPoint();
                  else if (e.key === "Escape") setPptxOpen(false);
                }}
                placeholder={`All ${deck.slides.length} slides — or e.g. 2-5 or 2,3,6`}
                aria-label="Slides to export"
                aria-invalid={"error" in sel}
                autoFocus
              />
              <div className="sl-pptx-quick">
                <button onClick={() => setPptxRange("")}>All slides</button>
                <button onClick={() => setPptxRange(String(active.index + 1))}>Current slide ({active.index + 1})</button>
              </div>
              {"error" in sel ? (
                <p className="sl-pptx-status sl-pptx-error" role="alert">{sel.error}</p>
              ) : (
                <p className="sl-pptx-status">
                  {ready.length === 0
                    ? "None of these slides are ready yet."
                    : pptxRange.trim()
                      ? `${ready.length} slide${ready.length === 1 ? "" : "s"}: ${formatSlideSelection(ready)}`
                      : `All ${ready.length} ready slide${ready.length === 1 ? "" : "s"}`}
                  {skipped.length && ready.length ? ` · ${formatSlideSelection(skipped)} not ready yet, skipped` : ""}
                </p>
              )}
              <div className="sl-rich-form-actions">
                <button onClick={() => setPptxOpen(false)}>Cancel</button>
                <button className="sl-primary" onClick={startPowerPoint} disabled={"error" in sel || ready.length === 0}>
                  {ready.length ? `Export ${ready.length} slide${ready.length === 1 ? "" : "s"}` : "Export"}
                </button>
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* 010: the slides an import (or a rebuild) left with layout faults, once its checks are done. */}
      {gen.layoutReport && !pptxJob ? (
        <div className="sl-export-card sl-export-done sl-layout-report" role="status" aria-live="polite">
          <div className="sl-export-head">
            <strong>⚠ Check {gen.layoutReport.slides.length === 1 ? "this slide" : `these ${gen.layoutReport.slides.length} slides`}</strong>
            <span>layout</span>
          </div>
          <p className="sl-export-note">Still faulty after one automatic fix. The slides stay as generated.</p>
          <ul className="sl-export-summary">
            {gen.layoutReport.slides.map((r) => {
              const index = deck.slides.findIndex((s) => s.id === r.id);
              const s = deck.slides[index];
              if (!s) return null;
              return (
                <li key={r.id}>
                  <button type="button" className="sl-layout-report-slide" onClick={() => { goto(index); setActive({ index, id: r.id }); }}>
                    {String(index + 1).padStart(2, "0")} · {s.title}
                  </button>
                  <ul>{r.faults.map((f) => <li key={f}>{f.replace(/^Layout:\s*/, "")}</li>)}</ul>
                </li>
              );
            })}
          </ul>
          <div className="sl-export-foot">
            <span>Each slide also shows ⚠ in the list.</span>
            <span><button onClick={gen.dismissLayoutReport} aria-label="Close the layout check">Close</button></span>
          </div>
        </div>
      ) : null}

      {pptxJob ? (
        <div className={`sl-export-card sl-export-${pptxJob.status}`} role="status" aria-live="polite">
          {pptxJob.status === "running" ? (
            <>
              <div className="sl-export-head">
                <strong>Exporting PowerPoint</strong>
                <span>{pptxJob.done} / {pptxJob.total}</span>
              </div>
              <div className="sl-rich-progress-bar sl-export-bar">
                <i style={{ width: `${pptxJob.total ? (pptxJob.done / pptxJob.total) * 100 : 0}%` }} />
              </div>
              <div className="sl-export-foot">
                <span>{pptxJob.done === 0 ? "Opening the deck…" : pptxJob.done < pptxJob.total ? "Capturing slides… keep editing meanwhile" : "Building the .pptx…"}</span>
                <button onClick={cancelPowerPoint}>Cancel</button>
              </div>
            </>
          ) : pptxJob.status === "done" ? (
            <>
              <div className="sl-export-head">
                <strong>✓ PowerPoint downloaded</strong>
                <span>{pptxJob.total} slides · {formatBytes(pptxJob.bytes)}</span>
              </div>
              {pptxJob.summary.length ? (
                <>
                  <p className="sl-export-note">Not kept exactly:</p>
                  <ul className="sl-export-summary">
                    {pptxJob.summary.map((line) => <li key={line}>{line}</li>)}
                  </ul>
                  <div className="sl-export-foot">
                    <span>Choose Pixel-exact for slides that must match exactly.</span>
                    <span><button onClick={() => setPptxJob(null)} aria-label="Close the export summary">Close</button></span>
                  </div>
                </>
              ) : null}
            </>
          ) : (
            <>
              <div className="sl-export-head"><strong>⚠ PowerPoint export failed</strong></div>
              <p className="sl-export-message">{pptxJob.error}</p>
              <div className="sl-export-foot">
                <span />
                <span>
                  <button onClick={() => { setPptxJob(null); setPptxMode("editable"); setPptxOpen(true); }}>Try again</button>
                  <button onClick={() => setPptxJob(null)}>Dismiss</button>
                </span>
              </div>
            </>
          )}
        </div>
      ) : null}
      {historyOpen && sync?.deckId && sync.restoreVersion ? (
        <HistoryPanel deckId={sync.deckId} onRestore={sync.restoreVersion} onClose={() => setHistoryOpen(false)} />
      ) : null}
    </div>
  );
}
