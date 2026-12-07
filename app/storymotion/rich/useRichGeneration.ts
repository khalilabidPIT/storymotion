import { useCallback, useEffect, useRef, useState } from "react";
import type { RichDeck, RichSlide, RichSourceMeta } from "./shell.ts";
import { applyRichEvent, emptyRichDeck, planPositions, updateSlide, withKeptSlides } from "./deck.ts";
import { generateRichSlide, streamRichDeck, type RichRequest } from "./client.ts";
import { getTemplate, lookSnapshot } from "../templates.ts";
import { pageFigure, withOriginalArtwork, type Originals } from "./originals.ts";
import { checkAndFix, checkedHtml, checkLayout, faultText, measureSlide } from "./layoutCheck.ts";
import { cutLayoutArtwork, withLayoutArtwork, type LayoutCut } from "./layoutArtwork.ts";

/** 010: slide checks running at once (research R3). */
const CHECK_CONCURRENCY = 2;
/** 010: the prefix of a slide's layout faults among its review notes. */
export const LAYOUT_NOTE = "Layout:";

/** 010: a developer switch for the timing comparison (quickstart §4): localStorage.ipxNoCheck = "1". */
function checksOff(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("ipxNoCheck") === "1";
  } catch {
    return false;
  }
}

/** 010: the slides an import left with layout faults, shown once when its checks are done. */
export interface LayoutReport {
  slides: Array<{ id: string; faults: string[] }>;
}

/**
 * Owns the rich deck and its generation runs: the deck as it fills in, progress
 * status, cancellation, "regenerate with the same input" and per-slide retry.
 * Lives in the app shell, so a run keeps going in the background while the user
 * moves between views.
 */
export function useRichGeneration(initialDeck: RichDeck | null = null) {
  const [deck, setDeck] = useState<RichDeck | null>(initialDeck);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [retrying, setRetrying] = useState<Set<string>>(() => new Set());
  /** Bumped when a different deck is opened (Import HTML), so the editor starts fresh. */
  const [session, setSession] = useState(0);
  const controller = useRef<AbortController | null>(null);
  /** The last request in this session (keeps the uploaded File for pptx regenerate). */
  const lastRequest = useRef<RichRequest | null>(null);
  // 010: the slide check. The latest deck for async work; the original texts of each slide
  // (session only, never saved); the check queue and its own stop signal.
  const deckRef = useRef<RichDeck | null>(deck);
  deckRef.current = deck;
  const textsRef = useRef(new Map<string, string[]>());
  const checkCtrl = useRef<AbortController>(new AbortController());
  const queue = useRef<Array<() => Promise<void>>>([]);
  const active = useRef(0);
  const [checking, setChecking] = useState(0);
  const reportPending = useRef(false);
  const [layoutReport, setLayoutReport] = useState<LayoutReport | null>(null);

  /** Run queued checks, at most CHECK_CONCURRENCY at a time; report when the last one ends. */
  const pump = useCallback(() => {
    while (active.current < CHECK_CONCURRENCY && queue.current.length) {
      const job = queue.current.shift()!;
      active.current++;
      job()
        .catch(() => {})
        .finally(() => {
          active.current--;
          setChecking((n) => Math.max(0, n - 1));
          if (!active.current && !queue.current.length && reportPending.current && !controller.current) {
            reportPending.current = false;
            const d = deckRef.current;
            const slides = (d?.slides ?? [])
              .map((sl) => ({ id: sl.id, faults: (sl.review ?? []).filter((r) => r.startsWith(LAYOUT_NOTE)) }))
              .filter((x) => x.faults.length);
            if (slides.length) setLayoutReport({ slides });
          }
          pump();
        });
    }
  }, []);

  /** 012 review fix C: each layout's cut-outs, cut once per session. */
  const layoutCuts = useRef(new Map<string, Promise<LayoutCut[]>>());
  const layArtwork = useCallback((id: string) => {
    const d = deckRef.current;
    const slide = d?.slides.find((s) => s.id === id);
    const layout = slide?.layoutId ? d?.layouts?.find((l) => l.id === slide.layoutId) : undefined;
    if (!layout || !layout.preview) return;
    let cuts = layoutCuts.current.get(layout.id);
    if (!cuts) {
      cuts = cutLayoutArtwork(layout).catch(() => []);
      layoutCuts.current.set(layout.id, cuts);
    }
    void cuts.then((list) => {
      if (!list.length) return;
      setDeck((cur) => {
        // The slide may have moved to another layout meanwhile.
        if (!cur || cur.slides.find((s) => s.id === id)?.layoutId !== layout.id) return cur;
        const out = withLayoutArtwork(cur, id, layout.id, list);
        deckRef.current = out;
        return out;
      });
    });
  }, []);

  /**
   * Check one generated slide of an imported deck and give it one fix when faulty (research R3).
   * `html` is the version to check; nothing is applied if the slide changed in the meantime.
   */
  const queueCheck = useCallback(
    (id: string, html: string, opts: { page?: ReturnType<typeof pageFigure>; force?: boolean; texts?: string[] } = {}) => {
      if (checksOff()) return;
      const kind = deckRef.current?.source?.kind;
      // 012 (research R8): slides generated in a template layout are checked too, and every
      // Change layout (`force`, with the previous version's texts).
      const imported = kind === "pptx" || kind === "pdf";
      if (!imported && !opts.force && !deckRef.current?.layouts?.length) return;
      const signal = checkCtrl.current.signal;
      setChecking((n) => n + 1);
      queue.current.push(async () => {
        // The deck may not show `html` yet (React applies it on its next render): the check
        // measures `html` itself; only the result waits for the slide to hold it (below).
        await new Promise((r) => setTimeout(r, 0));
        const first = deckRef.current;
        const slide = first?.slides.find((x) => x.id === id);
        if (signal.aborted || !first || !slide || slide.original) return;
        if (!imported && !opts.force && !slide.layoutId) return;
        // A PDF deck has no list of the original texts: no "missing" check (spec, assumptions).
        const texts = opts.texts ?? (kind === "pptx" ? textsRef.current.get(id) : undefined);
        let fixedReview: string[] | undefined;
        let fixedSpecs: RichDeck["specs"] | undefined;
        let page = opts.page;
        if (!page && Number.isInteger(slide.n)) {
          const got = lastRequest.current?.pages?.find((q) => q.n === slide.n);
          if (got) page = pageFigure(slide.n!, got.data);
        }
        const result = await checkAndFix({
          html,
          signal,
          check: async (h) => {
            const m = await measureSlide(deckRef.current ?? first, id, h);
            return m ? checkLayout(m, texts) : null;
          },
          fix: async (problems, previousHtml) => {
            const cur = deckRef.current ?? first;
            const target = cur.slides.find((x) => x.id === id) ?? slide;
            const r = await generateRichSlide(cur, target, signal, page, { problems, previousHtml });
            fixedReview = r.review;
            fixedSpecs = r.specs as RichDeck["specs"];
            return r.html;
          },
        });
        if (signal.aborted || !result.checked) return;
        setDeck((d) => {
          const now = d?.slides.find((x) => x.id === id);
          // The drawn-artwork layer (011) may have been laid over the slide meanwhile: kept.
          const nextHtml = d && now && now.html ? checkedHtml(now.html, html, result) : null;
          if (!d || !now || nextHtml === null) return d;
          const base = (result.fixed ? fixedReview : now.review) ?? [];
          const review = [...base.filter((r) => !r.startsWith(LAYOUT_NOTE)), ...result.faults.map(faultText)];
          const next = updateSlide(d, id, { html: nextHtml, review: review.length ? review : undefined });
          const out = result.fixed && fixedSpecs ? { ...next, specs: { ...next.specs, ...fixedSpecs } } : next;
          deckRef.current = out;
          return out;
        });
      });
      pump();
    },
    [pump],
  );

  /** Stop the checks (Stop, a new run, another deck). */
  const stopChecks = useCallback(() => {
    checkCtrl.current.abort();
    checkCtrl.current = new AbortController();
    const dropped = queue.current.length;
    queue.current = [];
    if (dropped) setChecking((n) => Math.max(0, n - dropped));
    reportPending.current = false;
  }, []);

  const start = useCallback((input: RichRequest, title = "Your presentation") => {
    // An uploaded template: the deck keeps the look of this version for good (FR-009).
    const look = input.look ?? lookSnapshot(getTemplate(input.templateId));
    const req: RichRequest = look ? { ...input, look, templateVersion: input.templateVersion ?? look.version } : input;
    controller.current?.abort();
    stopChecks();
    textsRef.current = new Map();
    setLayoutReport(null);
    const ctrl = new AbortController();
    controller.current = ctrl;
    lastRequest.current = req;
    reportPending.current = req.source.kind === "pptx" || req.source.kind === "pdf";
    const source: RichSourceMeta =
      req.source.kind === "story"
        ? { kind: "story", story: req.source.story, slideCount: req.source.slideCount, extra: req.extra }
        : { kind: req.source.kind, fileName: req.source.file.name, extra: req.extra };
    const fresh: RichDeck = { ...emptyRichDeck(title, req.templateId), brand: req.brand, source, ...(req.look ? { look: req.look, templateVersion: req.templateVersion } : {}) };
    const keep = req.keep ?? [];
    const rebuild = req.rebuild;
    setError(null);
    // Every slide kept (007, FR-012): the deck is the originals alone, with no AI request.
    if (rebuild && rebuild.length === 0) {
      controller.current = null;
      setDeck(withKeptSlides(fresh, [], keep));
      setRunning(false);
      setStatus(null);
      setStartedAt(null);
      return;
    }
    // Kept slides show at once, in their places; rebuilt ones join them with the plan.
    setDeck(keep.length ? withKeptSlides(fresh, [], keep) : fresh);
    setRunning(true);
    setStartedAt(Date.now());
    setStatus(
      req.source.kind === "pptx" ? "Reading your PowerPoint…"
        : req.source.kind === "html" ? "Reading your HTML presentation…"
        : req.source.kind === "pdf" ? "Reading your PDF…"
        : "Starting…",
    );

    streamRichDeck(
      req,
      (event) => {
        if (ctrl.signal.aborted) return;
        if (event.type === "status") setStatus(event.message);
        else if (event.type === "plan") {
          setStatus(null);
          for (const sl of event.slides) if (Array.isArray(sl.texts)) textsRef.current.set(sl.id, sl.texts);
          // 012: a deck made in a template's layouts gets the end report too.
          if (event.layouts?.length) reportPending.current = true;
        } else if (event.type === "error") setError(event.error);
        setDeck((d) => {
          if (!d) return d;
          const next = applyRichEvent(d, event);
          // The plan replaces the slide list: put the kept slides back among the rebuilt ones.
          const out = event.type === "plan" && keep.length ? withKeptSlides(next, planPositions(event.slides, rebuild ?? []), keep) : next;
          deckRef.current = out;
          return out;
        });
        // 010: each generated slide is checked (and fixed once) while the others generate.
        if (event.type === "slide") {
          queueCheck(event.id, event.html);
          layArtwork(event.id);
        }
      },
      ctrl.signal,
    )
      .catch((e: Error) => {
        if (!ctrl.signal.aborted) setError(`${e.message}. Is the AI sidecar running (npm run api)?`);
      })
      .finally(() => {
        if (controller.current !== ctrl) return;
        controller.current = null;
        if (ctrl.signal.aborted) stopChecks();
        else if (!active.current && !queue.current.length) {
          // 010: every check ended before the stream did: an empty job sends the report.
          setChecking((n) => n + 1);
          queue.current.push(async () => {});
          pump();
        }
        setRunning(false);
        setStatus(null);
        // Anything still pending will never arrive.
        setDeck((d) =>
          d && d.slides.some((s) => s.status === "pending")
            ? { ...d, slides: d.slides.map((s) => (s.status === "pending" ? { ...s, status: "error", error: ctrl.signal.aborted ? "Stopped" : "Not generated" } : s)) }
            : d,
        );
      });
  }, []);

  const cancel = useCallback(() => {
    controller.current?.abort();
    stopChecks();
  }, [stopChecks]);

  /** Open a finished deck (e.g. an imported HTML export): stops any run and forgets its input. */
  const load = useCallback((next: RichDeck) => {
    controller.current?.abort();
    controller.current = null;
    stopChecks();
    textsRef.current = new Map();
    setLayoutReport(null);
    lastRequest.current = null;
    setDeck(next);
    setRunning(false);
    setStatus(null);
    setError(null);
    setStartedAt(null);
    setSession((n) => n + 1);
  }, []);

  /**
   * Regenerate the whole deck from its source. Works for a story after a reload;
   * a PowerPoint needs its file, which only lives for the current session.
   */
  const regenerateRequest = useCallback(
    (extra?: string): RichRequest | null => {
      if (!deck) return null;
      const base: RichRequest | null =
        lastRequest.current ??
        (deck.source?.kind === "story"
          ? { source: { kind: "story", story: deck.source.story, slideCount: deck.source.slideCount }, templateId: deck.templateId, extra: deck.source.extra }
          : null);
      if (!base) return null;
      return { ...base, templateId: deck.templateId, brand: deck.brand, look: deck.look, templateVersion: deck.templateVersion, extra: extra ?? base.extra };
    },
    [deck],
  );

  const regenerate = useCallback(
    (extra?: string) => {
      const req = regenerateRequest(extra);
      if (req) start(req, deck?.title);
    },
    [regenerateRequest, start, deck?.title],
  );

  /** Generate one failed / interrupted slide again. */
  const retrySlide = useCallback(
    async (id: string) => {
      const slide = deck?.slides.find((s) => s.id === id);
      if (!deck || !slide) return;
      setRetrying((r) => new Set(r).add(id));
      setDeck((d) => (d ? updateSlide(d, id, { status: "pending", error: undefined }) : d));
      try {
        const { html, review, specs } = await generateRichSlide(deck, slide);
        setDeck((d) => {
          const out = d ? { ...updateSlide(d, id, { status: "ready", html, error: undefined, review }), specs: { ...d.specs, ...specs } } : d;
          deckRef.current = out;
          return out;
        });
        queueCheck(id, html);
        layArtwork(id);
      } catch (e) {
        setDeck((d) => (d ? updateSlide(d, id, { status: "error", error: (e as Error).message }) : d));
      } finally {
        setRetrying((r) => {
          const next = new Set(r);
          next.delete(id);
          return next;
        });
      }
    },
    [deck, queueCheck, layArtwork],
  );

  /**
   * 011: rebuild one imported slide as a faithful conversion (A) or a redesign (B), with the
   * original slide's picture and logo cut-outs when this session has them.
   */
  const rebuildSlide = useCallback(
    async (id: string, tier: "A" | "B", originals?: Originals) => {
      const slide = deck?.slides.find((s) => s.id === id);
      if (!deck || !slide) return;
      setRetrying((r) => new Set(r).add(id));
      setDeck((d) => (d ? updateSlide(d, id, { status: "pending", error: undefined }) : d));
      try {
        const n = slide.n;
        const got = originals && Number.isInteger(n) && originals.state(deck) === "ready" ? await originals.get(n!).catch(() => null) : null;
        let next = got ? withOriginalArtwork(deck, id, n!, got.cuts) : deck;
        next = updateSlide(next, id, { tier });
        if (next.assets !== deck.assets) setDeck((d) => (d ? { ...d, assets: { ...d.assets, ...next.assets }, slides: d.slides.map((s) => (s.id === id ? { ...s, figures: next.slides.find((x) => x.id === id)!.figures } : s)) } : d));
        const target = next.slides.find((s) => s.id === id)!;
        const page = got?.page ? pageFigure(n!, got.page) : undefined;
        const { html, review, specs } = await generateRichSlide(next, target, undefined, page);
        setDeck((d) => {
          const out = d ? { ...updateSlide(d, id, { status: "ready", html, error: undefined, review, tier }), specs: { ...d.specs, ...specs } } : d;
          deckRef.current = out;
          return out;
        });
        // 010: a rebuilt slide is checked the same way (spec US2, scenario 5).
        queueCheck(id, html, { page });
      } catch (e) {
        setDeck((d) => (d ? updateSlide(d, id, { status: "error", error: (e as Error).message }) : d));
      } finally {
        setRetrying((r) => {
          const next = new Set(r);
          next.delete(id);
          return next;
        });
      }
    },
    [deck, queueCheck],
  );

  /** 012 US4: the slide as it was before its last Change layout (for Undo), by slide id. */
  const beforeLayout = useRef(new Map<string, RichSlide>());
  const [layoutChanged, setLayoutChanged] = useState<Set<string>>(() => new Set());

  /**
   * 012 US4: redraw one slide in another layout with the same content. The slide stays as it was
   * when this fails (the error is thrown to the caller); on success Undo brings it back exactly.
   */
  const changeLayout = useCallback(
    async (id: string, layoutId: string) => {
      const current = deckRef.current ?? deck;
      const slide = current?.slides.find((s) => s.id === id);
      if (!current || !slide || slide.status !== "ready" || !slide.html) return;
      setRetrying((r) => new Set(r).add(id));
      try {
        const library = current.layouts?.length ? current.layouts : null;
        const { html, review, specs } = await generateRichSlide(current, slide, undefined, undefined, undefined, { layoutId, ...(slide.layoutId || slide.layout ? { from: slide.layoutId ?? slide.layout } : {}) });
        const name = library ? library.find((l) => l.id === layoutId)?.name ?? layoutId : layoutId;
        beforeLayout.current.set(id, slide);
        setDeck((d) => {
          if (!d) return d;
          const patch: Partial<RichSlide> = { status: "ready", html, error: undefined, review, layout: name, layoutBy: "person", ...(library ? { layoutId } : { layoutId: undefined }) };
          const out = { ...updateSlide(d, id, patch), specs: { ...d.specs, ...specs } };
          deckRef.current = out;
          return out;
        });
        setLayoutChanged((s) => new Set(s).add(id));
        // 010: the new version is checked like a generated one; no text of the previous may be lost.
        queueCheck(id, html, { force: true, texts: slideTexts(slide.html) });
        layArtwork(id);
      } finally {
        setRetrying((r) => {
          const next = new Set(r);
          next.delete(id);
          return next;
        });
      }
    },
    [deck, queueCheck, layArtwork],
  );

  /** 012 US4: put the slide back exactly as it was before its last Change layout. */
  const undoLayout = useCallback((id: string) => {
    const before = beforeLayout.current.get(id);
    if (!before) return;
    beforeLayout.current.delete(id);
    setDeck((d) => {
      if (!d) return d;
      const out = { ...d, slides: d.slides.map((s) => (s.id === id ? before : s)) };
      deckRef.current = out;
      return out;
    });
    setLayoutChanged((s) => {
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => () => {
    controller.current?.abort();
    checkCtrl.current.abort();
  }, []);

  return {
    deck,
    setDeck,
    // 010: an import is done when its slides are generated and checked.
    running: running || checking > 0,
    checking: checking > 0,
    layoutReport,
    dismissLayoutReport: () => setLayoutReport(null),
    status,
    error,
    startedAt,
    retrying,
    start,
    cancel,
    load,
    session,
    regenerate,
    canRegenerate: regenerateRequest() != null,
    retrySlide,
    rebuildSlide,
    changeLayout,
    undoLayout,
    layoutChanged,
  };
}

/** 012 US4: the texts of a slide (its leaf elements' words), for the "missing text" check. */
function slideTexts(html: string): string[] {
  if (typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  doc.querySelectorAll("style, script, svg title").forEach((e) => e.remove());
  const out: string[] = [];
  doc.body.querySelectorAll("*").forEach((el) => {
    if (el.children.length) return;
    const t = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (t.length >= 3 && /[\p{L}\p{N}]/u.test(t)) out.push(t);
  });
  return [...new Set(out)].slice(0, 80);
}

export type RichGeneration = ReturnType<typeof useRichGeneration>;
