/**
 * Typed client for the saved-presentations API (002-workspace, contracts/http-api.md).
 * Every call goes through apiFetch (session cookie, CSRF header, 401 → sign-in overlay).
 */
import { apiFetch } from "../auth/api.ts";
import type { RichDeck } from "../rich/shell.ts";

export interface DeckSummary {
  id: string;
  title: string;
  slideCount: number;
  templateId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  thumbnail: boolean;
}

export interface AssetRef {
  sha256: string;
  mediaType: string;
  size: number;
}

/** A deck as stored: the editor's RichDeck with pictures replaced by references. */
export type DeckContent = Omit<RichDeck, "assets"> & { assetRefs?: Record<string, AssetRef> };

export type VersionCause = "created" | "imported" | "generated" | "edits" | "before_restore" | "restored";

export interface VersionSummary {
  id: string;
  createdAt: string;
  cause: VersionCause;
  revision: number;
  slideCount: number;
  title: string;
  current: boolean;
  detail?: { fromVersionId?: string } | null;
}

/** An API refusal: `code` is the contract's error code (conflict, missing_assets, …). */
export class DeckApiError extends Error {
  // Plain fields (no constructor parameter properties): node --test strips types only.
  code: string;
  status: number;
  revision?: number;
  missing?: string[];
  what?: string;
  constructor(code: string, status: number, extra: { message?: string; revision?: number; missing?: string[]; what?: string } = {}) {
    super(extra.message || code);
    this.name = "DeckApiError";
    this.code = code;
    this.status = status;
    this.revision = extra.revision;
    this.missing = extra.missing;
    this.what = extra.what;
  }
}

/** True when the request never reached the server or the server failed (retry later). */
export function isTransient(e: unknown): boolean {
  return !(e instanceof DeckApiError) || e.status >= 500 || e.status === 0;
}

async function call<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      ...init,
    });
  } catch (e) {
    throw new DeckApiError("network", 0, { message: (e as Error).message });
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string; revision?: number; missing?: string[]; what?: string };
    throw new DeckApiError(j.error || `http_${res.status}`, res.status, j);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const enc = encodeURIComponent;

export const decksApi = {
  list: (opts: { q?: string; deleted?: boolean } = {}) =>
    call<{ decks: DeckSummary[] }>("GET", `/api/decks?q=${enc(opts.q || "")}&deleted=${opts.deleted ? 1 : 0}`).then((r) => r.decks),
  listDeleted: () => call<{ decks: DeckSummary[]; trashDays: number }>("GET", "/api/decks?deleted=1"),
  create: (body: { clientRef: string; title: string; content: DeckContent; cause: "created" | "imported" }) =>
    call<{ deck: DeckSummary; missing: string[] }>("POST", "/api/decks", body),
  get: (id: string) => call<{ deck: DeckSummary; content: DeckContent }>("GET", `/api/decks/${enc(id)}`),
  save: (id: string, body: { baseRevision: number; content: DeckContent; checkpoint?: "generated" | "edits" }, init?: RequestInit) =>
    call<{ deck: DeckSummary }>("PUT", `/api/decks/${enc(id)}`, body, init).then((r) => r.deck),
  rename: (id: string, title: string) => call<{ deck: DeckSummary }>("PATCH", `/api/decks/${enc(id)}`, { title }).then((r) => r.deck),
  duplicate: (id: string, clientRef: string) => call<{ deck: DeckSummary }>("POST", `/api/decks/${enc(id)}/duplicate`, { clientRef }).then((r) => r.deck),
  remove: (id: string) => call<{ deck: DeckSummary }>("DELETE", `/api/decks/${enc(id)}`).then((r) => r.deck),
  restore: (id: string) => call<{ deck: DeckSummary }>("POST", `/api/decks/${enc(id)}/restore`).then((r) => r.deck),
  checkpoint: (id: string) => call<{ version: VersionSummary | null }>("POST", `/api/decks/${enc(id)}/checkpoint`, { cause: "edits" }),
  versions: (id: string) => call<{ versions: VersionSummary[] }>("GET", `/api/decks/${enc(id)}/versions`).then((r) => r.versions),
  version: (id: string, versionId: string) =>
    call<{ version: VersionSummary; content: DeckContent }>("GET", `/api/decks/${enc(id)}/versions/${enc(versionId)}`),
  restoreVersion: (id: string, versionId: string, baseRevision: number) =>
    call<{ deck: DeckSummary; content: DeckContent }>("POST", `/api/decks/${enc(id)}/versions/${enc(versionId)}/restore`, { baseRevision }),
  async uploadPicture(id: string, sha256: string, bytes: Uint8Array, mediaType: string): Promise<void> {
    let res: Response;
    try {
      res = await apiFetch(`/api/decks/${enc(id)}/assets/${sha256}`, { method: "PUT", body: bytes as BodyInit, headers: { "content-type": mediaType } });
    } catch (e) {
      throw new DeckApiError("network", 0, { message: (e as Error).message });
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string; what?: string };
      throw new DeckApiError(j.error || `http_${res.status}`, res.status, j);
    }
  },
  async downloadPicture(id: string, sha256: string): Promise<{ bytes: Uint8Array; mediaType: string }> {
    const res = await apiFetch(`/api/decks/${enc(id)}/assets/${sha256}`);
    if (!res.ok) throw new DeckApiError("not_found", res.status);
    return { bytes: new Uint8Array(await res.arrayBuffer()), mediaType: res.headers.get("content-type") || "application/octet-stream" };
  },
  thumbnailUrl: (id: string, updatedAt: string) => `/api/decks/${enc(id)}/thumbnail?v=${enc(updatedAt)}`,
  setThumbnail: (id: string, html: string) => call<unknown>("PUT", `/api/decks/${enc(id)}/thumbnail`, { html }),
};
