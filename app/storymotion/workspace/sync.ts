/**
 * Autosave scheduler for the open deck (002-workspace, research R3/R4). Pure: the clock,
 * timers and the actual save are injected, so the rules are tested without a browser.
 *
 * - A change is saved 1.5 s after the last change, and at the latest 5 s after the first
 *   unsaved change (FR-002). One save runs at a time; changes during a save trigger another.
 * - Network / server failures retry with backoff (2 s → 30 s) and stay "dirty" (FR-004).
 * - A refused save stops until the person acts: conflict (409, FR-006), deleted (410),
 *   unavailable (404: the deck is not this person's, e.g. someone else signed in).
 * - A checkpoint ("generated" / "edits") is sent with the next save (research R6).
 */
export type SyncStatus = "idle" | "saving" | "saved" | "retrying" | "conflict" | "deleted" | "unavailable";
export type Checkpoint = "generated" | "edits";

export interface SyncState {
  status: SyncStatus;
  dirty: boolean;
  savedAt: number | null;
  /** Non-blocking problem to show, e.g. a picture too large to store. */
  warning: string | null;
  /** Server revision when status is "conflict". */
  conflictRevision?: number;
}

export interface PersistResult {
  /** Shown as a warning; the rest of the deck was saved. */
  warning?: string | null;
}

export interface SyncDeps {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Save the current deck; throws an error with `status` (HTTP) and `code` on failure. */
  persist(checkpoint: Checkpoint | undefined): Promise<PersistResult | void>;
  onChange(state: SyncState): void;
}

export const DEBOUNCE_MS = 1500;
export const MAX_WAIT_MS = 5000;
const BACKOFF_MS = [2000, 4000, 8000, 16000, 30000];

const BLOCKING: Record<number, SyncStatus> = { 409: "conflict", 410: "deleted", 404: "unavailable" };

export function createSyncer(deps: SyncDeps) {
  let state: SyncState = { status: "idle", dirty: false, savedAt: null, warning: null };
  let timer: unknown = null;
  let firstDirtyAt: number | null = null;
  let changeSeq = 0;
  let inFlight = false;
  let again = false;
  let checkpoint: Checkpoint | undefined;
  let failures = 0;
  let stopped = false;

  const set = (patch: Partial<SyncState>) => {
    state = { ...state, ...patch };
    deps.onChange(state);
  };
  const clear = () => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };
  const blocked = () => state.status === "conflict" || state.status === "deleted" || state.status === "unavailable";

  function schedule(ms: number) {
    clear();
    timer = deps.setTimer(() => {
      timer = null;
      void run();
    }, Math.max(0, ms));
  }

  function scheduleForChange() {
    const now = deps.now();
    if (firstDirtyAt === null) firstDirtyAt = now;
    schedule(Math.min(now + DEBOUNCE_MS, firstDirtyAt + MAX_WAIT_MS) - now);
  }

  async function run(): Promise<void> {
    if (stopped || blocked()) return;
    if (inFlight) {
      again = true;
      return;
    }
    if (!state.dirty && !checkpoint) return;
    clear();
    inFlight = true;
    const seq = changeSeq;
    const cp = checkpoint;
    checkpoint = undefined;
    set({ status: "saving" });
    try {
      const result = await deps.persist(cp);
      failures = 0;
      inFlight = false;
      if (stopped) return;
      const warning = result && "warning" in result ? result.warning ?? null : state.warning;
      if (changeSeq === seq) {
        firstDirtyAt = null;
        set({ status: "saved", dirty: false, savedAt: deps.now(), warning });
      } else set({ warning });
      if (again || changeSeq !== seq || checkpoint) {
        again = false;
        if (changeSeq !== seq) scheduleForChange();
        else void run();
      }
    } catch (e) {
      inFlight = false;
      again = false;
      if (stopped) return;
      if (cp && !checkpoint) checkpoint = cp; // keep the checkpoint for the retry
      const status = (e as { status?: number }).status ?? 0;
      const blocking = BLOCKING[status];
      if (blocking) {
        clear();
        set({ status: blocking, conflictRevision: status === 409 ? (e as { revision?: number }).revision : undefined });
        return;
      }
      const wait = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)];
      failures++;
      set({ status: "retrying" });
      schedule(wait);
    }
  }

  return {
    get state() {
      return state;
    },
    /** The deck changed (an edit, a slide arriving). */
    change() {
      if (stopped) return;
      changeSeq++;
      if (!state.dirty) set({ dirty: true });
      if (blocked()) return;
      if (inFlight) again = true;
      if (state.status === "retrying") return; // the backoff timer will save the latest state
      scheduleForChange();
    },
    /** Save now (optionally with a checkpoint), e.g. when a generation ends or the person leaves. */
    flush(cp?: Checkpoint): Promise<void> {
      if (cp && cp !== checkpoint) checkpoint = checkpoint === "generated" ? "generated" : cp;
      return run();
    },
    /** Start dirty (a working copy restored after a reload that was never confirmed). */
    markDirty() {
      changeSeq++;
      set({ dirty: true });
      if (!blocked()) scheduleForChange();
    },
    /** Leave conflict / deleted after the person chose what to do. */
    resume(opts: { dirty?: boolean } = {}) {
      failures = 0;
      set({ status: "idle", conflictRevision: undefined, dirty: opts.dirty ?? state.dirty });
      if (state.dirty) scheduleForChange();
    },
    dispose() {
      stopped = true;
      clear();
    },
  };
}

export type Syncer = ReturnType<typeof createSyncer>;
