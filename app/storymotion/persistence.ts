import type { RichDeck } from "./rich/shell.ts";

/**
 * Browser working copy (002-workspace, research R4). The server is the source of truth for
 * saved presentations; the browser keeps the open deck (localStorage), its pictures
 * (IndexedDB, since localStorage holds only ~5MB), the last brief, and the save bookkeeping
 * (`WORKING_KEY`: which server deck, base revision, unsaved changes) so a reload or outage
 * never loses an edit. A deck here with no bookkeeping predates 002 and is carried into the
 * account once (workspace/carryOver.ts).
 *
 * Per person (FR-028/029): once the sign-in gate calls setPersistenceOwner(userId),
 * every key is suffixed with ":<userId>". Work saved before sign-in existed (unscoped
 * storymotion.* keys, or pre-rename storyline.* keys) is adopted by the first person who
 * signs in on this browser, then removed. This separates people; it does not hide one
 * person's work from another with developer tools (the server copy is private per owner).
 */
export const DECK_KEY = "storymotion.richdeck.v1";
export const BRIEF_KEY = "storymotion.brief.v1";

/** Keys used before the StoryMotion rename; their values move to the new keys on first read. */
export const LEGACY_KEYS: Record<string, string> = {
  [DECK_KEY]: "storyline.richdeck.v1",
  [BRIEF_KEY]: "storyline.brief.v1",
};

let owner: string | null = null;

/** The storage key for `key` under the current owner (unscoped when nobody is signed in). */
const scoped = (key: string) => (owner ? `${key}:${owner}` : key);

/**
 * Set whose work is read and written. Called by the sign-in gate before the app mounts.
 * The first owner on this browser adopts any unscoped / legacy work (never overwriting).
 */
export function setPersistenceOwner(userId: string | null): void {
  owner = userId;
  if (!userId) return;
  for (const key of [DECK_KEY, BRIEF_KEY]) {
    try {
      const target = scoped(key);
      const legacyKey = LEGACY_KEYS[key];
      const stray = localStorage.getItem(key) ?? localStorage.getItem(legacyKey);
      if (stray === null) continue;
      if (localStorage.getItem(target) === null) localStorage.setItem(target, stray);
      localStorage.removeItem(key);
      localStorage.removeItem(legacyKey);
    } catch {
      /* storage unavailable or full: leave the stray copy for a later attempt */
    }
  }
}

/** Read `key`, first moving a pre-rename value across so saved work is never lost. */
function readKey(key: string): string | null {
  const value = localStorage.getItem(scoped(key));
  if (value !== null || owner) return value; // with an owner, adoption already ran
  const legacyKey = LEGACY_KEYS[key];
  const legacy = legacyKey ? localStorage.getItem(legacyKey) : null;
  if (legacy === null) return null;
  try {
    localStorage.setItem(key, legacy);
    localStorage.removeItem(legacyKey);
  } catch {
    /* new key not writable: keep the legacy copy, still return it */
  }
  return legacy;
}

/** Write (or clear) `key`; the legacy copy is dropped so it can never come back. */
function writeKey(key: string, value: string | null): void {
  if (value === null) localStorage.removeItem(scoped(key));
  else localStorage.setItem(scoped(key), value);
  const legacyKey = LEGACY_KEYS[key];
  if (legacyKey) localStorage.removeItem(legacyKey);
}

export function saveRichDeck(deck: RichDeck | null): void {
  try {
    writeKey(DECK_KEY, deck ? JSON.stringify({ ...deck, assets: undefined }) : null);
  } catch {
    /* storage full / unavailable — non-fatal for the POC */
  }
}

/**
 * Load the saved rich deck. Slides that were still generating when the page
 * closed can never arrive, so they come back as "Interrupted" (retryable).
 */
export function loadRichDeck(): RichDeck | null {
  try {
    const raw = readKey(DECK_KEY);
    if (!raw) return null;
    const deck = JSON.parse(raw) as RichDeck;
    if (!deck || typeof deck.templateId !== "string" || !Array.isArray(deck.slides)) return null;
    return {
      ...deck,
      slides: deck.slides
        .filter((s) => s && typeof s.id === "string")
        .map((s) => (s.status === "pending" ? { ...s, status: "error", error: "Interrupted" } : s)),
    };
  } catch {
    return null;
  }
}

/**
 * Working-copy bookkeeping (002-workspace, research R4): which server deck the browser copy
 * belongs to, the revision it is based on, and whether it holds changes the server has not
 * confirmed yet. A working copy with no meta is a deck from before 002 (carried over once).
 */
export const WORKING_KEY = "storymotion.workingcopy.v1";

export interface WorkingCopyMeta {
  /** Server deck id; absent until the create request is confirmed. */
  deckId?: string;
  /** Idempotency key for creating the deck (persisted before the request, research R5). */
  clientRef?: string;
  /** How the deck should be recorded when created. */
  cause?: "created" | "imported";
  baseRevision?: number;
  dirty: boolean;
  savedAt?: number;
  /** A pre-002 browser deck being carried into the account (US6); cleared once confirmed. */
  carryOver?: boolean;
}

export function loadWorkingCopyMeta(): WorkingCopyMeta | null {
  try {
    const raw = localStorage.getItem(scoped(WORKING_KEY));
    if (!raw) return null;
    const m = JSON.parse(raw);
    return m && typeof m === "object" && typeof m.dirty === "boolean" ? (m as WorkingCopyMeta) : null;
  } catch {
    return null;
  }
}

export function saveWorkingCopyMeta(meta: WorkingCopyMeta | null): void {
  try {
    if (meta) localStorage.setItem(scoped(WORKING_KEY), JSON.stringify(meta));
    else localStorage.removeItem(scoped(WORKING_KEY));
  } catch {
    /* storage full / unavailable: the server copy is still the source of truth */
  }
}

/** Patch the meta (no-op when there is none). */
export function updateWorkingCopyMeta(patch: Partial<WorkingCopyMeta>): WorkingCopyMeta | null {
  const current = loadWorkingCopyMeta();
  if (!current) return null;
  const next = { ...current, ...patch };
  saveWorkingCopyMeta(next);
  return next;
}

const ASSET_DB = "storymotion";
/** Pre-rename database; its pictures are copied into ASSET_DB once, then it is deleted. */
const LEGACY_ASSET_DB = "storyline";
const ASSET_STORE = "assets";
const ASSET_KEY = "current";

function openAssetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(ASSET_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(ASSET_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Open the legacy database only if it already exists (aborting the upgrade avoids creating it). */
function openLegacyAssetDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    const req = indexedDB.open(LEGACY_ASSET_DB, 1);
    req.onupgradeneeded = () => req.transaction?.abort();
    req.onsuccess = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(ASSET_STORE)) resolve(db);
      else (db.close(), resolve(null));
    };
    req.onerror = () => resolve(null);
  });
}

function readAssets(db: IDBDatabase, key = scoped(ASSET_KEY)): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(ASSET_STORE, "readonly").objectStore(ASSET_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function writeAssets(db: IDBDatabase, assets: Record<string, string>, key = scoped(ASSET_KEY)): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ASSET_STORE, "readwrite");
    tx.objectStore(ASSET_STORE).put(assets, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function deleteAssets(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ASSET_STORE, "readwrite");
    tx.objectStore(ASSET_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** With an owner: adopt pictures saved before sign-in (unscoped key), then remove them. */
async function adoptUnscopedAssets(db: IDBDatabase): Promise<unknown> {
  if (!owner) return undefined;
  const stray = await readAssets(db, ASSET_KEY);
  if (stray === undefined) return undefined;
  await writeAssets(db, stray as Record<string, string>);
  await deleteAssets(db, ASSET_KEY);
  return stray;
}

/**
 * Copy pictures saved before the rename into the new database. The legacy database is
 * deleted only after the copy is written, so a failure leaves the original intact.
 */
async function migrateLegacyAssets(db: IDBDatabase): Promise<Record<string, string> | null> {
  const legacy = await openLegacyAssetDb();
  if (!legacy) return null;
  let value: unknown;
  try {
    value = await readAssets(legacy, ASSET_KEY);
  } finally {
    legacy.close();
  }
  const assets = value && typeof value === "object" ? (value as Record<string, string>) : null;
  if (assets) await writeAssets(db, assets);
  indexedDB.deleteDatabase(LEGACY_ASSET_DB);
  return assets;
}

/** Store the working deck's pictures (replaces the previous deck's). Failures are non-fatal. */
export async function saveDeckAssets(assets: Record<string, string>): Promise<void> {
  try {
    const db = await openAssetDb();
    await writeAssets(db, assets);
    db.close();
  } catch {
    /* IndexedDB unavailable (private mode, quota): pictures last for this session only */
  }
}

/** The working deck's pictures, or {} when there are none / storage is unavailable. */
export async function loadDeckAssets(): Promise<Record<string, string>> {
  try {
    const db = await openAssetDb();
    let value = await readAssets(db);
    if (value === undefined) {
      try {
        value = await adoptUnscopedAssets(db);
      } catch {
        /* keep the unscoped copy for a later attempt */
      }
    }
    if (value === undefined) {
      try {
        value = (await migrateLegacyAssets(db)) ?? undefined;
      } catch {
        /* legacy pictures unreadable: keep the old database for a later attempt */
      }
    }
    db.close();
    return value && typeof value === "object" ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * The last brief used to generate a deck (context + idea + assembled story), so
 * "Generate rich deck" can reuse the same idea without retyping.
 */
export interface SavedBrief {
  context: string;
  idea: string;
  story: string;
  templateId?: string;
}

export function saveBrief(brief: SavedBrief): void {
  try {
    writeKey(BRIEF_KEY, JSON.stringify(brief));
  } catch {
    /* ignore */
  }
}

export function loadSavedBrief(): SavedBrief | null {
  try {
    const raw = readKey(BRIEF_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw);
    if (b && typeof b.story === "string" && typeof b.context === "string") return b as SavedBrief;
    return null;
  } catch {
    return null;
  }
}
