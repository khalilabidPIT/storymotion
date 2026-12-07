import { useCallback, useEffect, useRef, useState } from "react";
import { buildDeckHtml, type RichDeck } from "../rich/shell.ts";
import type { RichGeneration } from "../rich/useRichGeneration.ts";
import { saveWorkingCopyMeta, type WorkingCopyMeta } from "../persistence.ts";
import { DeckApiError, decksApi, type DeckContent } from "./api.ts";
import { fromWire, toWire, type Picture } from "./assets.ts";
import { createSyncer, type Checkpoint, type SyncState, type Syncer } from "./sync.ts";
import { planStart } from "./carryOver.ts";

/**
 * Keeps the open deck saved in the person's account (002-workspace US1, research R3–R5).
 *
 * Each open deck is a *session*: its latest content, which server deck it is (or the
 * clientRef to create it with), and an autosave scheduler (sync.ts). The active session
 * also mirrors its bookkeeping in browser storage (the working copy, R4) so a reload or an
 * outage never loses an edit. When the person switches deck, the previous session keeps
 * retrying in the background until the server has its last state.
 */
interface Session {
  deck: RichDeck | null;
  open: { deckId?: string; clientRef?: string; cause?: "created" | "imported"; revision?: number; carryOver?: boolean };
  syncer: Syncer;
  active: boolean;
  /** Last thumbnail source sent (first slide + look) and when (research R11). */
  thumb?: { key: string; at: number };
}

const THUMB_EVERY_MS = 60000;

/** Post the first ready slide as the deck's thumbnail source when it changed (≤ once a minute). */
function maybeSendThumbnail(s: Session, deck: RichDeck) {
  const first = deck.slides.find((x) => x.status === "ready" && x.html);
  if (!first || !s.open.deckId) return;
  const key = JSON.stringify([first.html, deck.templateId, deck.brand ?? null]);
  if (s.thumb?.key === key || (s.thumb && Date.now() - s.thumb.at < THUMB_EVERY_MS)) return;
  s.thumb = { key, at: Date.now() };
  try {
    const html = buildDeckHtml({ ...deck, slides: [first] }, { index: 0 });
    if (html.length > 30 * 1024 * 1024) return;
    void decksApi.setThumbnail(s.open.deckId, html).catch(() => {
      s.thumb = undefined; // try again after the next save
    });
  } catch {
    /* a thumbnail is optional */
  }
}

export interface DeckSync {
  state: SyncState;
  deckId: string | null;
  /** Title of a browser deck just carried into the account (one-time notice, US6). */
  carriedOver: string | null;
  dismissCarriedOver(): void;
  /** Before generating / importing a new deck: the next deck content becomes a new server deck. */
  beginNew(cause: "created" | "imported"): void;
  /** Open a deck from the account (pictures included). */
  openDeck(id: string): Promise<void>;
  /** Leaving the deck (home, another deck): save now with an "edits" checkpoint. */
  leave(): void;
  /** Conflict: replace the open deck with the server's latest. */
  reloadLatest(): Promise<void>;
  /** Conflict: keep this content as a new deck. */
  keepMineAsCopy(): void;
  /** A deck object that is not a change by the person (e.g. pictures restored from the browser). */
  markQuiet(deck: RichDeck | null): void;
  /** Save pending changes now (e.g. before duplicating the open deck). */
  flushNow(): Promise<void>;
  /** The open deck was restored from Recently deleted: start saving again. */
  resumeAfterRestore(): void;
  /** Before a regeneration replaces the open deck: save, then keep the current state as a version (R6). */
  beforeReplace(): Promise<void>;
  /** Make an earlier version current and load it in the editor (US5). */
  restoreVersion(versionId: string): Promise<void>;
}

const newRef = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ref-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const IDLE: SyncState = { status: "idle", dirty: false, savedAt: null, warning: null };

/** Open a stored deck as an editor deck (pictures downloaded once each). */
export async function loadServerDeck(id: string): Promise<{ deck: RichDeck; revision: number }> {
  const { deck: summary, content } = await decksApi.get(id);
  const deck = await fromWire(content, (sha) => decksApi.downloadPicture(id, sha));
  return { deck, revision: summary.revision };
}

/** Upload the listed pictures; returns the hashes refused as too large. */
async function uploadMissing(deckId: string, missing: string[], pictures: Map<string, Picture>): Promise<Set<string>> {
  const tooLarge = new Set<string>();
  for (const sha of missing) {
    const p = pictures.get(sha);
    if (!p) continue;
    try {
      await decksApi.uploadPicture(deckId, sha, p.bytes, p.mediaType);
    } catch (e) {
      if (e instanceof DeckApiError && (e.status === 413 || e.status === 415)) tooLarge.add(sha);
      else throw e;
    }
  }
  return tooLarge;
}

/** Content without the pictures the server refused (the rest of the deck still saves, FR-007). */
function withoutPictures(content: DeckContent, shas: Set<string>): DeckContent {
  if (!shas.size || !content.assetRefs) return content;
  const assetRefs = Object.fromEntries(Object.entries(content.assetRefs).filter(([, r]) => !shas.has(r.sha256)));
  return { ...content, assetRefs };
}

const TOO_LARGE_WARNING = "A picture is too large to keep in your account (max 25 MB). It stays in this browser only.";

export function useDeckSync(gen: RichGeneration): DeckSync {
  const [state, setState] = useState<SyncState>(IDLE);
  const [deckId, setDeckId] = useState<string | null>(null);
  const [carriedOver, setCarriedOver] = useState<string | null>(null);
  const session = useRef<Session | null>(null);
  const quiet = useRef<RichDeck | null>(null);
  const genRef = useRef(gen);
  genRef.current = gen;

  const writeMeta = (s: Session, patch: Partial<WorkingCopyMeta> = {}) => {
    if (!s.active) return;
    const meta: WorkingCopyMeta = {
      ...(s.open.deckId ? { deckId: s.open.deckId } : {}),
      ...(s.open.clientRef ? { clientRef: s.open.clientRef } : {}),
      ...(s.open.cause ? { cause: s.open.cause } : {}),
      ...(s.open.revision !== undefined ? { baseRevision: s.open.revision } : {}),
      ...(s.open.carryOver ? { carryOver: true } : {}),
      dirty: s.syncer.state.dirty,
      ...patch,
    };
    saveWorkingCopyMeta(meta);
  };

  const persist = async (s: Session, checkpoint: Checkpoint | undefined) => {
    const deck = s.deck;
    if (!deck) return {};
    const wire = await toWire(deck);
    let content = wire.content;
    let warning: string | null = null;
    const drop = (shas: Set<string>) => {
      if (!shas.size) return;
      content = withoutPictures(content, shas);
      warning = TOO_LARGE_WARNING;
    };
    if (!s.open.deckId) {
      const created = await decksApi.create({ clientRef: s.open.clientRef!, title: deck.title, content, cause: s.open.cause ?? "created" });
      const wasCarryOver = s.open.carryOver;
      s.open = { ...s.open, deckId: created.deck.id, revision: created.deck.revision, carryOver: undefined };
      if (s.active) setDeckId(created.deck.id);
      writeMeta(s);
      if (wasCarryOver && s.active) setCarriedOver(created.deck.title);
      drop(await uploadMissing(created.deck.id, created.missing, wire.pictures));
    }
    for (let attempt = 0; ; attempt++) {
      try {
        const saved = await decksApi.save(s.open.deckId!, { baseRevision: s.open.revision!, content, ...(checkpoint ? { checkpoint } : {}) });
        s.open = { ...s.open, revision: saved.revision };
        writeMeta(s);
        maybeSendThumbnail(s, deck);
        return { warning };
      } catch (e) {
        if (e instanceof DeckApiError && e.code === "missing_assets" && attempt < 2) {
          drop(await uploadMissing(s.open.deckId!, e.missing ?? [], wire.pictures));
          continue;
        }
        if (e instanceof DeckApiError && e.code === "too_large") {
          warning = "This deck is too large to keep in your account. It stays in this browser only.";
        }
        throw e;
      }
    }
  };

  const startSession = useCallback((deck: RichDeck | null, open: Session["open"]): Session => {
    const previous = session.current;
    if (previous) {
      previous.active = false;
      if (previous.syncer.state.dirty) {
        // Keep retrying the previous deck's last state until the server has it.
        const stop = previous.syncer;
        void stop.flush("edits");
        const poll = setInterval(() => {
          if (!stop.state.dirty || stop.state.status === "conflict" || stop.state.status === "deleted" || stop.state.status === "unavailable") {
            clearInterval(poll);
            stop.dispose();
          }
        }, 1000);
      } else {
        previous.syncer.dispose();
        if (previous.open.deckId) void decksApi.checkpoint(previous.open.deckId).catch(() => {});
      }
    }
    const s: Session = { deck, open, active: true, syncer: null as unknown as Syncer };
    s.syncer = createSyncer({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      persist: (cp) => persist(s, cp),
      onChange: (st) => {
        if (!s.active) return;
        setState(st);
        writeMeta(s, { dirty: st.dirty });
      },
    });
    session.current = s;
    setDeckId(open.deckId ?? null);
    setState(IDLE);
    return s;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Resume the working copy kept in this browser (US1-AS4/AS5), or carry a pre-002 deck
  // into the account once (US6).
  useEffect(() => {
    const plan = planStart(gen.deck != null, newRef);
    if (plan.kind === "none") return;
    const meta = plan.meta;
    const s = startSession(gen.deck, {
      deckId: meta.deckId,
      clientRef: meta.clientRef,
      cause: meta.cause,
      revision: meta.baseRevision,
      carryOver: meta.carryOver,
    });
    quiet.current = gen.deck;
    if (meta.dirty && gen.deck) s.syncer.markDirty();
    return () => s.syncer.dispose();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Every change of the open deck is saved.
  useEffect(() => {
    const s = session.current;
    if (!s || !gen.deck) return;
    s.deck = gen.deck;
    if (gen.deck === quiet.current) return;
    s.syncer.change();
  }, [gen.deck]);

  // A generation run that ends records an "AI generation" version (research R6).
  const wasRunning = useRef(gen.running);
  useEffect(() => {
    const s = session.current;
    if (wasRunning.current && !gen.running && s && gen.deck?.slides.some((x) => x.status === "ready")) void s.syncer.flush("generated");
    wasRunning.current = gen.running;
  }, [gen.running]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the page: save small decks with keepalive; the working copy covers the rest.
  useEffect(() => {
    const onHide = () => {
      const s = session.current;
      if (!s?.deck || !s.syncer.state.dirty || !s.open.deckId || s.open.revision === undefined) return;
      void toWire(s.deck).then(({ content }) => {
        const body = { baseRevision: s.open.revision!, content, checkpoint: "edits" as const };
        if (JSON.stringify(body).length < 60000) void decksApi.save(s.open.deckId!, body, { keepalive: true }).catch(() => {});
      });
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  const beginNew = useCallback(
    (cause: "created" | "imported") => {
      const s = startSession(null, { clientRef: newRef(), cause });
      quiet.current = null;
      writeMeta(s, { dirty: true });
    },
    [startSession], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const openDeck = useCallback(
    async (id: string) => {
      const { deck, revision } = await loadServerDeck(id);
      const s = startSession(deck, { deckId: id, revision });
      quiet.current = deck;
      writeMeta(s, { dirty: false });
      genRef.current.load(deck);
    },
    [startSession], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const leave = useCallback(() => {
    const s = session.current;
    if (!s) return;
    if (s.syncer.state.dirty) void s.syncer.flush("edits");
    else if (s.open.deckId) void decksApi.checkpoint(s.open.deckId).catch(() => {});
  }, []);

  const reloadLatest = useCallback(async () => {
    const s = session.current;
    if (!s?.open.deckId) return;
    s.syncer.dispose();
    s.active = false;
    session.current = null;
    await openDeck(s.open.deckId);
  }, [openDeck]);

  const keepMineAsCopy = useCallback(() => {
    const s = session.current;
    const deck = s?.deck;
    if (!s || !deck) return;
    s.syncer.dispose();
    s.active = false;
    session.current = null;
    beginNew("created");
    genRef.current.load({ ...deck, title: `${deck.title} (my copy)` });
  }, [beginNew]);

  const markQuiet = useCallback((deck: RichDeck | null) => {
    quiet.current = deck;
  }, []);

  const dismissCarriedOver = useCallback(() => setCarriedOver(null), []);
  const flushNow = useCallback(async () => {
    await session.current?.syncer.flush();
  }, []);
  const resumeAfterRestore = useCallback(() => session.current?.syncer.resume({ dirty: true }), []);

  const beforeReplace = useCallback(async () => {
    const s = session.current;
    if (!s?.open.deckId) return;
    await s.syncer.flush();
    await decksApi.checkpoint(s.open.deckId).catch(() => {}); // best effort: never block the regeneration
  }, []);

  const restoreVersion = useCallback(
    async (versionId: string) => {
      const s = session.current;
      if (!s?.open.deckId) return;
      await s.syncer.flush();
      if (s.syncer.state.dirty) throw new Error("Your latest edits are not saved yet. Try again in a moment.");
      const id = s.open.deckId;
      const r = await decksApi.restoreVersion(id, versionId, s.open.revision!);
      const deck = await fromWire(r.content, (sha) => decksApi.downloadPicture(id, sha));
      const next = startSession(deck, { deckId: id, revision: r.deck.revision });
      quiet.current = deck;
      writeMeta(next, { dirty: false });
      genRef.current.load(deck);
    },
    [startSession], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return { state, deckId, carriedOver, dismissCarriedOver, beginNew, openDeck, leave, reloadLatest, keepMineAsCopy, markQuiet, flushNow, resumeAfterRestore, beforeReplace, restoreVersion };
}
