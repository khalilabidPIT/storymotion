# Contract: Presentations HTTP API (002-workspace)

All routes have access level `user` (001-auth route table): signed-out → `401
not_signed_in`; state-changing requests need the `X-StoryMotion-Request: 1` header and an
allowed origin (`403 csrf`). Ownership (R10): a deck id that does not exist **or** belongs to
someone else → `404 not_found`, for every role. Ids in paths: `[A-Za-z0-9_-]{1,64}`.
No access-log events are recorded by these routes; significant actions append a silent usage event (R12).

Errors are `{ "error": "<code>", ... }`.

## Types

```ts
type DeckSummary = {
  id: string; title: string; slideCount: number; templateId: string;
  createdAt: string; updatedAt: string; deletedAt: string | null;
  revision: number; thumbnail: boolean;
};
type AssetRef = { sha256: string; mediaType: string; size: number };
type DeckContent = Omit<RichDeck, "assets"> & { assetRefs?: Record<string, AssetRef> };
type VersionSummary = {
  id: string; createdAt: string; cause: "created" | "imported" | "generated" | "edits" | "before_restore" | "restored";
  revision: number; slideCount: number; title: string; current: boolean;
};
```

## Decks

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/decks?q=&deleted=0\|1` | — | `200 { decks: DeckSummary[] }` newest `updatedAt` first; `q` = case-insensitive title contains; `deleted=1` lists Recently deleted | — |
| `POST /api/decks` | `{ clientRef, title, content: DeckContent, cause: "created"\|"imported" }` | `201 { deck: DeckSummary, missing: sha256[] }`; same `clientRef` again → `200` with the existing deck. Pictures cannot be uploaded before the deck exists, so create accepts content whose pictures are not uploaded yet and lists them in `missing`; the client uploads them and then saves (saves are strict) | `400 invalid` (title/content), `413 too_large { what }` |
| `GET /api/decks/:id` | — | `200 { deck: DeckSummary, content: DeckContent }` (also when deleted, for restore preview) | `404` |
| `PUT /api/decks/:id` | `{ baseRevision, content: DeckContent, title?, checkpoint?: "generated"\|"edits" }` | `200 { deck: DeckSummary }` (revision + 1) | `409 conflict { revision }`, `410 deleted`, `400 missing_assets { missing }`, `400 invalid`, `413 too_large { what }` |
| `PATCH /api/decks/:id` | `{ title }` | `200 { deck }` (rename; no revision change) | `400 invalid`, `410 deleted` |
| `POST /api/decks/:id/duplicate` | `{ clientRef }` | `201 { deck }` — title "`<title>` (copy)", own history starting with `created` | `410 deleted` |
| `DELETE /api/decks/:id` | — | `200 { deck }` (moved to Recently deleted; idempotent) | — |
| `POST /api/decks/:id/restore` | — | `200 { deck }` (back from Recently deleted; idempotent) | `404` if already purged |
| `POST /api/decks/:id/checkpoint` | `{ cause: "edits" }` | `200 { version: VersionSummary \| null }` — snapshots the stored content if not already a version (call before a regeneration replaces content) | `410 deleted` |

Body limits: deck create/save 24 MB (content ≤ 20 MB uncompressed + JSON overhead).

## Pictures

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `PUT /api/decks/:id/assets/:sha256` | raw bytes; `Content-Type: image/*` | `201` stored, or `200` already linked | `400 hash_mismatch`, `415 unsupported_type`, `413 too_large`, `410 deleted` |
| `GET /api/decks/:id/assets/:sha256` | — | `200` bytes, `Content-Type` = stored type, `Cache-Control: private, max-age=31536000, immutable` | `404` (not owned, or hash not linked to this deck) |

Body limit for upload: 25 MB (configurable). SVG is served with
`Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.

## Versions

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/decks/:id/versions` | — | `200 { versions: VersionSummary[] }` newest first | — |
| `GET /api/decks/:id/versions/:versionId` | — | `200 { version: VersionSummary, content: DeckContent }` (preview) | `404` |
| `POST /api/decks/:id/versions/:versionId/restore` | `{ baseRevision }` | `200 { deck, content }` — current content replaced, `before_restore` (if needed) and `restored` versions added | `409 conflict { revision }`, `410 deleted`, `404` |

## Thumbnail

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `PUT /api/decks/:id/thumbnail` | `{ html }` single-slide static page (≤ 30 MB) | `202` queued (or `200` unchanged source) | `410 deleted` |
| `GET /api/decks/:id/thumbnail` | — | `200 image/png` | `404` (not owned or none yet → client shows placeholder) |

## Status codes summary

`200/201/202` ok · `400 invalid | missing_assets | hash_mismatch` · `401 not_signed_in |
session_expired | disabled` (001) · `403 csrf` (001) · `404 not_found` · `409 conflict` ·
`410 deleted` · `413 too_large` · `415 unsupported_type`.
