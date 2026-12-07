"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HomeView } from "./HomeView.tsx";
import { RichEditor } from "./RichEditor.tsx";
import { StoryMotionWizard } from "./wizard/StoryMotionWizard.tsx";
import { TemplateCard } from "./TemplateCard.tsx";
import { getTemplate, isUploadedTemplate, registerTemplateVersion } from "./templates.ts";
import { apiFetch } from "./auth/api.ts";
import { useTemplates } from "./templates/useTemplates.ts";
import { loadDeckAssets, loadRichDeck, saveDeckAssets, saveRichDeck } from "./persistence.ts";
import { useRichGeneration } from "./rich/useRichGeneration.ts";
import { ForeignHtmlError, parseDeckHtml } from "./rich/importHtml.ts";
import { parseForeignDeck } from "./rich/foreignDeck.ts";
import type { RichDeck } from "./rich/shell.ts";
import { openPptxDeck, streamPptxOutline, type RichRequest } from "./rich/client.ts";
import { SlidePicker } from "./rich/SlidePicker.tsx";
import { UNAVAILABLE_MESSAGES, loadPdfSlides, outlineSlides, requestParts, withPreviews, type SourceSlide } from "./rich/sourceSlides.ts";
import type { PdfSource } from "./rich/pdfSource.ts";
import type { ArtworkCopy } from "./rich/slidePictures.ts";
import type { Originals } from "./rich/originals.ts";
import type { KeptInput } from "./rich/deck.ts";
import { useDeckSync } from "./workspace/useDeckSync.ts";
import { decksApi, type DeckSummary } from "./workspace/api.ts";
import { MyPresentations } from "./workspace/MyPresentations.tsx";
import { DeckMenu, DeleteDialog, RenameDialog, Toast } from "./workspace/DeckActions.tsx";
import { RecentlyDeleted } from "./workspace/RecentlyDeleted.tsx";
import { Dashboard } from "./workspace/Dashboard.tsx";
import { OPEN_ADMIN_EVENT } from "./auth/UserMenu.tsx";
import { useUser } from "./auth/AuthGate.tsx";
import { AdminConsole } from "./admin/AdminConsole.tsx";
import { AdminTabs } from "./admin/AdminTabs.tsx";
import "./editor.css";

type Mode = "home" | "dashboard" | "wizard" | "editor" | "admin";

/**
 * StoryMotion app shell. Every deck is a rich (AI-designed HTML) deck:
 *   home → "Start from an idea" (wizard) or "Import a PowerPoint" (template first)
 *        → the rich editor, where slides stream in as they are generated.
 *   dashboard → the person's saved presentations: where they land after sign-in, and
 *               where the editor's logo returns.
 *   admin → the back-office (004-admin), opened from the user menu by admins only.
 * Every deck is saved to the person's account as they work (002-workspace): starting or
 * importing a deck creates a new one instead of replacing the open deck, and the browser
 * keeps a working copy until the server confirms each save.
 */
export function StoryMotionApp({ initialMode, initialDeck }: { initialMode?: Mode; initialDeck?: RichDeck | null }) {
  const gen = useRichGeneration(initialDeck !== undefined ? initialDeck : loadRichDeck());
  const [mode, setMode] = useState<Mode>(initialMode ?? "dashboard");
  const pptxInput = useRef<HTMLInputElement | null>(null);
  /**
   * Imports that rebuild a file ask for a template first: a PowerPoint (the file
   * picker opens once one is chosen, unless the file is already known: a .pptx
   * opened to continue editing that carries no StoryMotion data) or an HTML page
   * StoryMotion did not export.
   */
  const [picker, setPicker] = useState<null | { kind: "pptx"; file?: File } | { kind: "html"; file: File } | { kind: "pdf"; file: File }>(null);
  const [pptxTemplateId, setPptxTemplateId] = useState<string | null>(null);
  // The template grid in the import dialog. Hidden once the template was chosen before the
  // file (the dialog then shows the slides, with the template as one line and "Change").
  const [showTemplates, setShowTemplates] = useState(true);
  /**
   * The source slides of the file being rebuilt (007-keep-original-slides): which ones
   * the AI rebuilds and which stay as pictures of the original.
   */
  const [sourcePick, setSourcePick] = useState<null | {
    file: File;
    state: "loading" | "ready" | "none" | "error";
    message?: string;
    /** A PDF import, already read (reused by generation). */
    read?: PdfSource;
    /** A PowerPoint drawn as a PDF by the server (previews and kept pictures). */
    pdf?: Uint8Array;
    /** Previews still being prepared. */
    status?: string;
    /** Why no slide can be kept. */
    unavailable?: string;
    slides: SourceSlide[];
    /** 009: the artwork drawn with shapes (two drawings of it), when the server found some. */
    artwork?: ArtworkCopy;
    /** 009: the outline stream has ended (no more artwork can come). */
    outlineDone?: boolean;
  }>(null);
  /** The latest picker state, for code that waits on it (the artwork may still be on its way). */
  const sourcePickRef = useRef(sourcePick);
  sourcePickRef.current = sourcePick;
  /**
   * 011: the original slides of the PowerPoint being rebuilt, drawn by the server. The import
   * never waits for them: the drawing goes on after the picker closes, and the editor's
   * "Rebuild as original" uses it (this session only; nothing is kept).
   */
  const originalsRef = useRef<{ file: File; pdf?: Uint8Array; artwork?: ArtworkCopy; done?: boolean; abort?: () => void } | null>(null);
  const [originalsTick, setOriginalsTick] = useState(0);
  const originals = useMemo<Originals>(() => ({
    state: (deck) => {
      const o = originalsRef.current;
      if (!o || deck.source?.kind !== "pptx" || deck.source.fileName !== o.file.name) return "none";
      if (o.pdf && (o.artwork || o.done)) return "ready";
      return o.done ? "none" : "drawing";
    },
    get: async (n) => {
      const o = originalsRef.current;
      if (!o?.pdf) return { cuts: [] };
      const { drawSlidePages, cutArtwork } = await import("./rich/slidePictures.ts");
      const [pages, cuts] = await Promise.all([
        drawSlidePages(o.pdf, [n]).catch(() => []),
        o.artwork ? cutArtwork(o.artwork, [n]).catch(() => []) : Promise.resolve([]),
      ]);
      return { page: pages[0]?.data, cuts };
    },
  }), [originalsTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // 011: faithful slides built before the drawn logos were cut out get them laid over, at their
  // exact places, as soon as both are there (no AI call; "Rebuild as original" stays available).
  const overlaid = useRef(new Set<string>());
  useEffect(() => {
    const deck = gen.deck;
    const o = originalsRef.current;
    if (!deck || !o?.artwork || originals.state(deck) !== "ready") return;
    const todo = deck.slides.filter((s) => Number.isInteger(s.n) && s.status === "ready" && s.html && (s.tier ?? "A") === "A" && !s.original
      && !(s.figures ?? []).some((f) => f.artwork) && !overlaid.current.has(`${o.file.name}:${s.id}`)
      && o.artwork!.boxes.some((b) => b.n === s.n));
    if (!todo.length) return;
    for (const s of todo) overlaid.current.add(`${o.file.name}:${s.id}`);
    void (async () => {
      const { cutArtwork } = await import("./rich/slidePictures.ts");
      const { withArtworkOverlay, cutsClearOf } = await import("./rich/originals.ts");
      const { slidePictureBoxes } = await import("./rich/layoutCheck.ts");
      for (const s of todo) {
        const cuts = await cutArtwork(o.artwork!, [s.n!]).catch(() => []);
        if (!cuts.length) continue;
        // Never over a picture the slide already shows there (the slide's own picture wins); a
        // slide that cannot be drawn gets every cut-out, as before.
        const pictures = await slidePictureBoxes(deck, s.id, s.html!).catch(() => null);
        const clear = pictures ? cutsClearOf(cuts, pictures) : cuts;
        if (clear.length) gen.setDeck((d) => (d ? withArtworkOverlay(d, s.id, s.n!, clear) : d));
      }
    })();
  }, [gen.deck, originals]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The open picker's stream, and how to keep it going once its import starts. */
  const keepStreamRef = useRef<{ file: File; keep: () => void } | null>(null);
  const touchOriginals = (file: File, patch: { pdf?: Uint8Array; artwork?: ArtworkCopy; done?: boolean }) => {
    const o = originalsRef.current;
    if (!o || o.file !== file) return;
    originalsRef.current = { ...o, ...patch };
    setOriginalsTick((t) => t + 1);
  };
  const [preparing, setPreparing] = useState<string | null>(null);
  const { templates } = useTemplates();
  const sync = useDeckSync(gen);
  // A deck made with an uploaded template whose version this session does not know yet
  // (opened from the dashboard, a reload, an export): register it so its name shows. The
  // deck itself always renders from its own look snapshot (005-admin-templates, FR-009).
  const deckTemplateId = gen.deck?.templateId;
  const deckTemplateVersion = gen.deck?.templateVersion;
  useEffect(() => {
    if (!deckTemplateId || !isUploadedTemplate(deckTemplateId) || !deckTemplateVersion) return;
    if (getTemplate(deckTemplateId, deckTemplateVersion).version === deckTemplateVersion) return;
    let live = true;
    apiFetch(`/api/templates/${encodeURIComponent(deckTemplateId)}/versions/${deckTemplateVersion}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => live && body && body.template && registerTemplateVersion(body.template))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [deckTemplateId, deckTemplateVersion]);
  /** The person's presentations, refreshed whenever the dashboard shows (US2). */
  const [decks, setDecks] = useState<DeckSummary[] | null>(null);
  const [decksError, setDecksError] = useState<string | null>(null);
  const refreshDecks = useCallback(() => {
    decksApi
      .list()
      .then((list) => {
        setDecks(list);
        setDecksError(null);
      })
      .catch(() => setDecksError("Could not load your presentations. They are safe; try again in a moment."));
  }, []);
  useEffect(() => {
    if (mode === "dashboard") refreshDecks();
  }, [mode, refreshDecks]);
  // The back-office (004-admin): the user menu asks for it; only admins see that button.
  const role = useUser()?.user.role;
  const leaveEditor = useRef<() => void>(() => {});
  leaveEditor.current = mode === "editor" ? sync.leave : () => {};
  useEffect(() => {
    const open = () => {
      leaveEditor.current();
      setMode("admin");
    };
    window.addEventListener(OPEN_ADMIN_EVENT, open);
    return () => window.removeEventListener(OPEN_ADMIN_EVENT, open);
  }, []);
  // A deck carried over from this browser (US6) now exists in the account: show it.
  useEffect(() => {
    if (sync.carriedOver) refreshDecks();
  }, [sync.carriedOver, refreshDecks]);

  /** US4: rename / delete dialogs, Recently deleted, and a toast (with Undo after delete). */
  const [renaming, setRenaming] = useState<DeckSummary | null>(null);
  const [deleting, setDeleting] = useState<DeckSummary | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; action?: string; onAction?: () => void } | null>(null);
  const [trashDays, setTrashDays] = useState(30);
  const closeToast = useCallback(() => setToast(null), []);
  const isOpenDeck = (d: DeckSummary) => d.id === sync.deckId && gen.deck != null;

  const renameDeck = async (d: DeckSummary, title: string) => {
    if (isOpenDeck(d)) {
      // The open deck is renamed as an ordinary edit, so it never conflicts with itself.
      gen.setDeck((x) => (x ? { ...x, title } : x));
      await sync.flushNow();
    } else await decksApi.rename(d.id, title);
    refreshDecks();
  };
  const duplicateDeck = async (d: DeckSummary) => {
    try {
      if (isOpenDeck(d)) await sync.flushNow();
      const copy = await decksApi.duplicate(d.id, crypto.randomUUID());
      refreshDecks();
      setToast({ text: `Created “${copy.title}”.` });
    } catch {
      setToast({ text: `Could not duplicate “${d.title}”. Try again in a moment.` });
    }
  };
  const deleteDeck = async (d: DeckSummary) => {
    try {
      await decksApi.remove(d.id);
      setDecks((list) => list?.filter((x) => x.id !== d.id) ?? list);
      setToast({
        text: `Deleted “${d.title}”.`,
        action: "Undo",
        onAction: () => void decksApi.restore(d.id).then(refreshDecks, () => setToast({ text: "Could not undo. Find it in Recently deleted." })),
      });
    } catch {
      setToast({ text: `Could not delete “${d.title}”. Try again in a moment.` });
    }
  };
  useEffect(() => {
    if (mode !== "dashboard") return;
    decksApi.listDeleted().then((r) => setTrashDays(r.trashDays), () => {});
  }, [mode]);

  /** Where the wizard was opened from, so Cancel goes back there. */
  const wizardFrom = useRef<Mode>("home");
  const openWizard = () => {
    wizardFrom.current = mode;
    setMode("wizard");
  };
  const [opening, setOpening] = useState<string | null>(null);
  const openFromList = (d: DeckSummary) => {
    if (d.id === sync.deckId && gen.deck) return setMode("editor"); // already open: keep unsaved edits
    setOpening(d.id);
    sync
      .openDeck(d.id)
      .then(() => setMode("editor"))
      .catch(() => window.alert(`Could not open “${d.title}”. Try again in a moment.`))
      .finally(() => setOpening(null));
  };

  // Autosave every change (slides arriving, edits, brand).
  useEffect(() => {
    if (gen.deck) saveRichDeck(gen.deck);
  }, [gen.deck]);

  // Original pictures live in IndexedDB: restore them after a reload, save when they change.
  const assetsLoaded = useRef(false);
  useEffect(() => {
    loadDeckAssets().then((assets) => {
      assetsLoaded.current = true;
      if (!Object.keys(assets).length) return;
      gen.setDeck((d) => {
        if (!d || d.assets) return d;
        const next = { ...d, assets };
        sync.markQuiet(next); // restoring pictures is not an edit
        return next;
      });
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const assets = gen.deck?.assets;
  useEffect(() => {
    if (!assetsLoaded.current || !assets) return;
    // Pictures stream in one by one during an import: save once they settle.
    const t = setTimeout(() => saveDeckAssets(assets), 1000);
    return () => clearTimeout(t);
  }, [assets]);

  const openPptxImport = () => {
    setPptxTemplateId(null);
    setShowTemplates(true);
    setPicker({ kind: "pptx" });
  };

  // A PowerPoint is outlined as soon as it is chosen: titles first, pictures when the server
  // has drawn them (007, research R4).
  useEffect(() => {
    if (picker?.kind !== "pptx" || !picker.file) return;
    const file = picker.file;
    const ctrl = new AbortController();
    // A new file: the previous import's drawing is no longer needed.
    if (originalsRef.current && originalsRef.current.file !== file) {
      originalsRef.current.abort?.();
      originalsRef.current = null;
    }
    let kept = false;
    const update = (fn: (p: NonNullable<typeof sourcePick>) => NonNullable<typeof sourcePick>) =>
      setSourcePick((p) => (p && p.file === file && !ctrl.signal.aborted ? fn(p) : p));
    setSourcePick({ file, state: "loading", message: "Reading your PowerPoint…", slides: [] });
    streamPptxOutline(file, {
      signal: ctrl.signal,
      onOutline: (outline) => update((p) => ({ ...p, state: "ready", slides: outlineSlides(outline), status: "Preparing previews of the original slides…" })),
      onPdf: (pdf) => {
        touchOriginals(file, { pdf });
        import("./rich/pdfSource.ts")
          .then(({ drawPdfPages, THUMB_WIDTH }) => drawPdfPages(pdf, THUMB_WIDTH))
          .then((previews) => update((p) => ({ ...p, pdf, slides: withPreviews(p.slides, previews), status: undefined })))
          .catch(() => update((p) => ({ ...p, status: undefined, unavailable: UNAVAILABLE_MESSAGES.failed })));
      },
      onUnavailable: (reason) => update((p) => ({ ...p, status: undefined, unavailable: UNAVAILABLE_MESSAGES[reason] ?? UNAVAILABLE_MESSAGES.failed })),
      onArtwork: (artwork) => {
        touchOriginals(file, { artwork });
        update((p) => ({ ...p, artwork }));
      },
    }).then(() => {
      touchOriginals(file, { done: true });
      update((p) => ({ ...p, outlineDone: true }));
    }).catch((e: Error) => {
      touchOriginals(file, { done: true });
      // The picker is optional: the rebuild still works as before.
      update((p) => (p.state === "loading" ? { ...p, state: "error", message: `The slides could not be listed (${e.message}). The whole file will be rebuilt.` } : { ...p, status: undefined }));
    });
    // An import started from this picker keeps the drawing going (011): it stops with the next file.
    const keep = () => {
      kept = true;
      const p = sourcePickRef.current?.file === file ? sourcePickRef.current : null;
      originalsRef.current = { file, pdf: p?.pdf, artwork: p?.artwork, done: p?.outlineDone, abort: () => ctrl.abort() };
      setOriginalsTick((t) => t + 1);
    };
    keepStreamRef.current = { file, keep };
    return () => {
      if (keepStreamRef.current?.file === file) keepStreamRef.current = null;
      if (!kept) ctrl.abort();
    };
  }, [picker]);

  // A PDF is read as soon as it is chosen, so the dialog can list its pages (007, research R5).
  useEffect(() => {
    if (picker?.kind !== "pdf") {
      if (picker?.kind !== "pptx" || !picker.file) setSourcePick(null);
      return;
    }
    const file = picker.file;
    let live = true;
    setSourcePick({ file, state: "loading", message: "Reading your PDF…", slides: [] });
    loadPdfSlides(file, (message) => {
      if (live) setSourcePick((p) => (p && p.file === file && p.state === "loading" ? { ...p, message } : p));
    })
      .then((r) => {
        if (live) setSourcePick(r ? { file, state: "ready", read: r.read, slides: r.slides } : { file, state: "none", slides: [] });
      })
      .catch((e: Error) => {
        if (live) setSourcePick({ file, state: "error", message: e.message, slides: [] });
      });
    return () => {
      live = false;
    };
  }, [picker]);

  /** Start a rebuild with the picker's choices: kept slides are drawn first, then the AI runs. */
  const startWithPicks = async (file: File, kind: "pdf" | "pptx") => {
    if (!pptxTemplateId) return;
    const pick = sourcePick && sourcePick.file === file && sourcePick.state === "ready" ? sourcePick : null;
    // 011: never wait for the drawing of the original slides; it goes on for "Rebuild as original".
    if (kind === "pptx" && keepStreamRef.current?.file === file) keepStreamRef.current.keep();
    const title = file.name.replace(/\.(pptx|pdf)$/i, "");
    const req: RichRequest = { source: kind === "pdf" ? { kind, file, ...(pick?.read ? { read: pick.read } : {}) } : { kind, file }, templateId: pptxTemplateId };
    const parts = pick ? requestParts(pick.slides) : null;
    if (parts && parts.keepNs.length) {
      setPreparing(`Preparing ${parts.keepNs.length} original slide${parts.keepNs.length === 1 ? "" : "s"}…`);
      try {
        const { keptPictures } = await import("./rich/pdfSource.ts");
        // PDF: its own pages. PowerPoint: the PDF the server drew (page k = visible slide k).
        const source = kind === "pdf" ? await file.arrayBuffer() : pick!.pdf;
        if (!source) throw new Error("the slide pictures are not ready yet");
        const pictures = await keptPictures(source, parts.keepNs);
        const keep: KeptInput[] = pick!.slides
          .filter((s) => parts.keepNs.includes(s.n) && pictures.has(s.n))
          .map((s) => ({ fileName: file.name, n: s.n, label: s.label, title: s.title, picture: pictures.get(s.n)! }));
        // A page that could not be drawn is rebuilt instead (FR-010).
        const kept = new Set(keep.map((k) => k.n));
        req.keep = keep;
        req.rebuild = pick!.slides.filter((s) => !kept.has(s.n)).map((s) => s.n);
      } catch (e) {
        setPreparing(null);
        window.alert(`Could not prepare the original slides.\n\n${(e as Error).message}`);
        return;
      }
      setPreparing(null);
    }
    // 009: the original slides' pictures (what the AI sees) and the artwork cut out of them.
    if (kind === "pptx" && pick?.pdf) {
      const ns = req.rebuild ?? [...pick.slides].sort((a, b) => a.n - b.n).map((s) => s.n);
      setPreparing("Preparing the original slides' pictures…");
      try {
        // The artwork comes after the slides' PDF: used when it is there, never waited for (011).
        const { drawSlidePages, cutArtwork, fitPictures } = await import("./rich/slidePictures.ts");
        const pages = await drawSlidePages(pick.pdf, ns).catch(() => []);
        const art = sourcePickRef.current?.file === file ? sourcePickRef.current.artwork : undefined;
        const cuts = art ? await cutArtwork(art, ns).catch(() => []) : [];
        const fit = fitPictures(pages, cuts);
        req.pages = fit.pages;
        req.artwork = fit.cuts;
      } finally {
        setPreparing(null);
      }
    }
    // 009: each rebuilt slide's tier (the person's choice, else the automatic one), aligned with
    // what is rebuilt: `rebuild` when set, else every slide of the picker.
    if (pick) {
      const tierOf = new Map(pick.slides.map((s) => [s.n, s.tier ?? s.autoTier ?? "A"] as const));
      const ns = req.rebuild ?? [...pick.slides].sort((a, b) => a.n - b.n).map((s) => s.n);
      req.tiers = ns.map((n) => tierOf.get(n) ?? "A");
    }
    setPicker(null);
    sync.beginNew("imported");
    gen.start(req, title);
    setMode("editor");
  };

  const confirmPicker = () => {
    const p = picker;
    if (p?.kind === "pdf" || (p?.kind === "pptx" && p.file)) {
      void startWithPicks(p.file!, p.kind);
      return;
    }
    setPicker(null);
    if (p?.kind === "pptx" && !p.file) pptxInput.current?.click();
    else if (p?.kind === "html" && pptxTemplateId) {
      sync.beginNew("imported");
      gen.start({ source: { kind: "html", file: p.file }, templateId: pptxTemplateId }, p.file.name.replace(/\.html?$/i, ""));
      setMode("editor");
    }
  };

  /**
   * A .pptx (or a .pdf) chosen for a rebuild: the dialog opens again with the file's
   * slides listed, to choose which ones to keep as originals (007). The template stays chosen.
   */
  const importPptx = (file: File) => {
    if (!pptxTemplateId) return;
    setShowTemplates(false);
    setPicker(/\.pdf$/i.test(file.name) ? { kind: "pdf", file } : { kind: "pptx", file });
  };

  const pptxPicker = picker ? (
    <div className="sl-rich-overlay" role="dialog" aria-modal="true" aria-labelledby="sl-pptx-picker-title">
      <div className={`sl-rich-overlay-card sl-rich-form sl-pptx-picker${sourcePick && sourcePick.state !== "none" ? " has-slides" : ""}${!showTemplates && pptxTemplateId ? " template-chosen" : ""}`}>
        {picker.kind === "pptx" && !picker.file ? (
          <>
            <h3 id="sl-pptx-picker-title">📥 Import a PowerPoint or PDF</h3>
            <p>
              Your slides keep their text and layout; the template you choose adds its motion and polish. A deck saved as
              PDF is rebuilt page by page; a PDF document (portrait pages) is turned into a presentation of its key messages.
            </p>
          </>
        ) : picker.kind === "pdf" ? (
          <>
            <h3 id="sl-pptx-picker-title">📥 Rebuild a PDF</h3>
            <p>
              The AI rebuilds <strong>{picker.file.name}</strong> as editable animated slides. A deck saved as PDF keeps its
              text and layout, page by page; a document (portrait pages) is turned into a presentation of its key messages.
              Choose the template to rebuild it in. This takes a few minutes.
            </p>
          </>
        ) : picker.kind === "pptx" && picker.file ? (
          <>
            <h3 id="sl-pptx-picker-title">📥 Rebuild a PowerPoint</h3>
            <p>
              <strong>{picker.file.name}</strong> has no StoryMotion editing data (it was made elsewhere or exported by an older
              version of StoryMotion), so it cannot be re-opened as it is. The AI can rebuild it slide by slide instead:
              its text, layout and colours stay, and the template you choose adds its motion and polish. This takes a few minutes.
            </p>
          </>
        ) : (
          <>
            <h3 id="sl-pptx-picker-title">✎ Rebuild an HTML presentation</h3>
            <p>
              <strong>{picker.file?.name}</strong> was not made with StoryMotion, so the AI will rebuild it: same content,
              layout and motion ideas, as editable animated slides. Choose the template to rebuild it in. This takes a few minutes.
            </p>
          </>
        )}
        {!showTemplates && pptxTemplateId ? (
          <div className="sl-pptx-chosen">
            <span className="sl-pptx-chosen-label">Template</span>
            <strong>{getTemplate(pptxTemplateId).name}</strong>
            <button type="button" onClick={() => setShowTemplates(true)} disabled={!!preparing}>Change</button>
          </div>
        ) : (
          <div className="sl-template-grid sl-pptx-picker-grid">
            {templates.map((t) => (
              <TemplateCard key={t.id} template={t} active={t.id === pptxTemplateId} onChoose={setPptxTemplateId} />
            ))}
          </div>
        )}
        {sourcePick?.state === "loading" ? <p className="sl-pptx-status" role="status">{sourcePick.message}</p> : null}
        {sourcePick?.state === "error" ? <p className="sl-pptx-status sl-pptx-error" role="alert">{sourcePick.message}</p> : null}
        {sourcePick?.state === "ready" ? (
          <SlidePicker
            slides={sourcePick.slides}
            onChange={(slides) => setSourcePick((p) => (p ? { ...p, slides } : p))}
            status={sourcePick.status}
            unavailable={sourcePick.unavailable}
            largePreview={async (n) => {
              const pdf = sourcePick.pdf;
              if (!pdf) return sourcePick.slides.find((s) => s.n === n)?.preview;
              const { drawPdfPages, PREVIEW_WIDTH } = await import("./rich/pdfSource.ts");
              return (await drawPdfPages(pdf, PREVIEW_WIDTH, [n])).get(n);
            }}
          />
        ) : null}
        {preparing ? <p className="sl-pptx-status" role="status">{preparing}</p> : null}
        <div className="sl-rich-form-actions">
          <button onClick={() => setPicker(null)} disabled={!!preparing}>Cancel</button>
          <button className="sl-primary" onClick={confirmPicker} disabled={!pptxTemplateId || !!preparing}>
            {!pptxTemplateId
              ? "Pick a template"
              : picker.kind === "pptx" && !picker.file
                ? `Choose .pptx or .pdf for ${getTemplate(pptxTemplateId).name} →`
                : sourcePick?.state === "ready" && requestParts(sourcePick.slides).rebuild.length === 0
                  ? "Build with the original slides only"
                  : `Rebuild in ${getTemplate(pptxTemplateId).name} ✨`}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  /**
   * Re-open an exported deck (.html, or a .pptx that carries its editing data) to
   * finish or edit it; any other file is offered an AI rebuild.
   */
  const htmlInput = useRef<HTMLInputElement | null>(null);
  const importHtml = async (file: File) => {
    let next: RichDeck;
    if (/\.pdf$/i.test(file.name)) {
      // A PDF carries no editing data: offer the rebuild.
      setPptxTemplateId(null);
      setShowTemplates(true);
      setPicker({ kind: "pdf", file });
      return;
    }
    if (/.pptx$/i.test(file.name)) {
      let html: string | null;
      try {
        html = await openPptxDeck(file);
      } catch (e) {
        window.alert(`Could not open “${file.name}”.

${(e as Error).message}`);
        return;
      }
      if (!html) {
        setPptxTemplateId(null);
        setShowTemplates(true);
        setPicker({ kind: "pptx", file });
        return;
      }
      try {
        next = parseDeckHtml(html);
      } catch (e) {
        window.alert(`Could not open “${file.name}”.

${(e as Error).message}`);
        return;
      }
      sync.beginNew("imported");
      gen.load(next);
      setMode("editor");
      return;
    }
    const text = await file.text();
    try {
      next = parseDeckHtml(text);
    } catch (e) {
      // An HTML slide deck made elsewhere opens as it is; a page without slides is rebuilt by the AI.
      const foreign = e instanceof ForeignHtmlError ? parseForeignDeck(text, file.name) : null;
      if (foreign) {
        sync.beginNew("imported");
        gen.load(foreign);
        setMode("editor");
        return;
      }
      if (e instanceof ForeignHtmlError) {
        setPptxTemplateId(null);
        setShowTemplates(true);
        setPicker({ kind: "html", file });
        return;
      }
      window.alert(`Could not import “${file.name}”.\n\n${(e as Error).message}`);
      return;
    }
    sync.beginNew("imported");
    gen.load(next);
    setMode("editor");
  };

  const htmlFileInput = (
    <input
      ref={htmlInput}
      type="file"
      accept=".html,.htm,.pptx,.pdf,text/html,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) importHtml(f);
      }}
    />
  );

  const pptxFileInput = (
    <input
      ref={pptxInput}
      type="file"
      accept=".pptx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) importPptx(f);
      }}
    />
  );

  if (mode === "admin" && role === "admin") {
    return <AdminConsole onExit={() => setMode("dashboard")} renderTab={(tab, ctx) => <AdminTabs tab={tab} {...ctx} />} />;
  }

  if (mode === "wizard") {
    return (
      <StoryMotionWizard
        onCancel={() => setMode(wizardFrom.current === "editor" && !gen.deck ? "home" : wizardFrom.current)}
        onRich={(req, title) => {
          sync.beginNew("created");
          gen.start(req, title);
          setMode("editor");
        }}
      />
    );
  }

  if (mode === "editor" && gen.deck) {
    return (
      <>
        <RichEditor
          key={gen.session}
          gen={gen}
          originals={originals}
          sync={{
            ...sync,
            onRestore: () => {
              if (!sync.deckId) return;
              void decksApi.restore(sync.deckId).then(sync.resumeAfterRestore, () => window.alert("Could not restore the deck. Try again in a moment."));
            },
          }}
          onHome={() => {
            sync.leave();
            setMode("dashboard");
          }}
          onNewStory={openWizard}
          onImportPptx={openPptxImport}
          onImportHtml={() => htmlInput.current?.click()}
        />
        {pptxFileInput}
        {htmlFileInput}
        {pptxPicker}
      </>
    );
  }

  const carriedNotice = sync.carriedOver ? (
    <p className="sm-carry" role="status">
      <span>✓ Your deck “{sync.carriedOver}” from this browser was added to your presentations.</span>
      {mode === "home" ? <button onClick={() => setMode("dashboard")}>View it</button> : null}
      <button onClick={sync.dismissCarriedOver}>OK</button>
    </p>
  ) : null;

  if (mode === "dashboard") {
    return (
      <>
        <Dashboard
          decks={decks}
          onHome={() => setMode("home")}
          onNewStory={openWizard}
          onImportPptx={openPptxImport}
          onImportHtml={() => htmlInput.current?.click()}
          notice={carriedNotice}
        >
          <div aria-busy={opening != null}>
            <MyPresentations
              decks={decks}
              error={decksError}
              openDeckId={gen.deck ? sync.deckId : null}
              onOpen={openFromList}
              onNewStory={openWizard}
              onImport={openPptxImport}
              onOpenTrash={() => setTrashOpen(true)}
              actions={(d) => <DeckMenu deck={d} onRename={setRenaming} onDuplicate={(x) => void duplicateDeck(x)} onDelete={setDeleting} />}
            />
          </div>
        </Dashboard>
        {pptxFileInput}
        {htmlFileInput}
        {pptxPicker}
        {renaming ? <RenameDialog deck={renaming} onSave={(title) => renameDeck(renaming, title)} onClose={() => setRenaming(null)} /> : null}
        {deleting ? <DeleteDialog deck={deleting} trashDays={trashDays} onConfirm={() => deleteDeck(deleting)} onClose={() => setDeleting(null)} /> : null}
        {trashOpen ? (
          <RecentlyDeleted
            onClose={() => setTrashOpen(false)}
            onRestored={(d) => {
              refreshDecks();
              setToast({ text: `Restored “${d.title}”.` });
            }}
          />
        ) : null}
        {toast ? <Toast key={toast.text} {...toast} onDone={closeToast} /> : null}
      </>
    );
  }

  return (
    <>
      <HomeView
        hasSavedDeck={gen.deck != null && !sync.deckId}
        savedTitle={gen.deck?.title}
        onNewStory={openWizard}
        onImportPptx={openPptxImport}
        onContinue={() => setMode("editor")}
        onDashboard={() => setMode("dashboard")}
        notice={carriedNotice}
        onImportHtml={() => htmlInput.current?.click()}
      />
      {pptxFileInput}
      {htmlFileInput}
      {pptxPicker}
    </>
  );
}
