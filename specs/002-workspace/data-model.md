# Data Model: Saved Presentations Workspace (002-workspace)

Storage: the same SQLite file as 001 (`data/storymotion.db`) behind `server/store/`, plus a
blob store (`data/blobs/`) behind `server/store/blobs.cjs`. Migration **2** adds the tables
below plus `usage_events` (Constitution V: tested, never edits migration 1). Times are ISO-8601 UTC; ids are
random UUIDs.

## decks (Presentation)

| Field | Type | Rules |
|-------|------|-------|
| id | TEXT PK | UUID |
| owner_id | TEXT FK → users.id | required; every query filters by it (R10) |
| client_ref | TEXT | UUID from the client; UNIQUE (`owner_id`, `client_ref`) → idempotent create (R5) |
| title | TEXT | 1–200 chars after trim; never empty (FR-011) |
| content | BLOB | gzip of deck JSON with `assetRefs` (R2); ≤ 20 MB uncompressed |
| content_size | INTEGER | uncompressed bytes |
| slide_count | INTEGER | for the list and versions |
| template_id | TEXT | for the placeholder thumbnail colour |
| revision | INTEGER | starts at 1, +1 per accepted save/restore (R3) |
| versioned_revision | INTEGER NULL | revision last captured as a version (R6) |
| thumbnail_sha | TEXT NULL | blob of the 480×270 PNG (R11) |
| thumbnail_source_sha | TEXT NULL | hash of the HTML it was rendered from (skip re-render) |
| created_at | TEXT | |
| updated_at | TEXT | last accepted content change or rename ("last edited", FR-008) |
| deleted_at | TEXT NULL | set = in Recently deleted (R8) |

Indexes: (`owner_id`, `deleted_at`, `updated_at` DESC); UNIQUE (`owner_id`, `client_ref`).

**State transitions**: `active` (deleted_at NULL) → `deleted` (DELETE) → `active` (restore)
or → **purged** (deleted_at older than 30 days: row, versions, deck_assets removed, then
unreferenced blobs). Saving a deleted deck → `410 deleted`.

**Validation**: title trimmed, 1–200 chars; content JSON must have `templateId` (string),
`slides` (array, ≤ 200), `title`; every `assetRefs[*].sha256` must be linked to the deck
(otherwise `400 missing_assets`); content_size + Σ linked picture sizes ≤ 200 MB.

## deck_assets (Asset link)

| Field | Type | Rules |
|-------|------|-------|
| deck_id | TEXT FK → decks.id | ON DELETE CASCADE |
| sha256 | TEXT | 64 hex; the blob's name |
| media_type | TEXT | `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/svg+xml` |
| size | INTEGER | bytes, ≤ 25 MB |
| created_at | TEXT | |

PK (`deck_id`, `sha256`). A row is added when the owner uploads a picture to that deck (or
when a deck is duplicated: rows copied). Rows are **not** removed when the current content
stops using a picture, because older versions may still use it; they are removed when the
deck is purged, or by version pruning when no remaining version nor the current content
uses that hash.

## blobs (content-addressed files, not a table)

`<dataDir>/blobs/<first 2 hex>/<sha256>` — immutable. Written to a temp file and renamed
(atomic); the hash is verified on upload. Deleted by garbage collection when no
`deck_assets` row and no `decks.thumbnail_sha` references it.

## deck_versions (Version)

| Field | Type | Rules |
|-------|------|-------|
| id | TEXT PK | UUID |
| deck_id | TEXT FK → decks.id | ON DELETE CASCADE |
| created_at | TEXT | |
| cause | TEXT | CHECK in `created`, `imported`, `generated`, `edits`, `before_restore`, `restored` |
| revision | INTEGER | the deck revision captured |
| slide_count | INTEGER | |
| title | TEXT | title at that time |
| content | BLOB | gzip snapshot (same format as decks.content) |
| detail | TEXT NULL | small JSON, e.g. `{ "fromVersionId": "…" }` for `restored` |

Index (`deck_id`, `created_at` DESC). **Pruning** after each insert: delete versions of
that deck that are both beyond the newest 50 and older than 30 days (FR-018).

## usage_events (append-only, silent — R12)

| Field | Type | Rules |
|-------|------|-------|
| id | INTEGER PK AUTOINCREMENT | ordering |
| at | TEXT | |
| type | TEXT | CHECK in `deck_created`, `deck_imported`, `deck_generated`, `deck_duplicated`, `deck_deleted`, `deck_restored`, `version_restored`, `deck_purged` |
| user_id | TEXT NULL | person (NULL for the system purge) |
| deck_id | TEXT NULL | deck concerned (kept as plain text: the deck may be purged later) |
| detail | TEXT NULL | small JSON: `slideCount`, `bytes`, `pictures`, `cause`, `count`; never content |

No foreign keys (history outlives decks and must not block a purge). Update/delete refused
by triggers, like `access_events`. Index (`at`), (`type`, `at`). Written best-effort: a
failure is logged as a warning and never fails the person's action (FR-027). No route or UI
reads it in this feature.

## Relationships

```text
users 1 ── * decks 1 ── * deck_versions
                 1 ── * deck_assets * ── 1 blob (by sha256)
```

## Browser working copy (client, per person; extends 001)

| Key | Value |
|-----|-------|
| `storymotion.richdeck.v1:<userId>` (localStorage) | the open deck's content (as today) |
| `storymotion.workingcopy.v1:<userId>` (localStorage) | `{ deckId?, clientRef, baseRevision?, dirty, savedAt? }` |
| `current:<userId>` in IndexedDB `storymotion`/`assets` | the open deck's pictures (as today) |

A working copy without `deckId` (every person's existing deck after upgrading) is created
on the server once (R5) and then gets its `deckId`. `dirty` is cleared only by a confirmed
save of the same state.
