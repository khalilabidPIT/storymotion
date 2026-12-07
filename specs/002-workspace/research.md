# Research: Saved Presentations Workspace (002-workspace)

Decisions for the plan. Each: **Decision**, **Rationale**, **Alternatives considered**.

## R1 — Where pictures live: content-addressed blob store

**Decision**: Pictures are stored once per content hash (SHA-256 of the decoded bytes) in a
new **blob store** boundary (`server/store/blobs.cjs`): files under
`<dataDir>/blobs/<aa>/<sha256>` now, Azure Blob Storage later. A `deck_assets` table links a
deck to the hashes it may use (its own pictures and those of its versions). A blob is deleted
when no `deck_assets` row references it any more.

**Rationale**: decks embed pictures as `data:` URLs (`RichDeck.assets`), up to 25 MB each;
keeping them inside the deck JSON would make every autosave and every version re-send and
re-store all pictures. Hashing gives free de-duplication across saves, versions and
duplicates, and makes uploads idempotent. Duplicates and versions share immutable blobs, yet
stay logically independent (FR-012): a blob never changes, and each deck has its own
`deck_assets` rows.

**Alternatives**: pictures inside the deck row (rejected: size, write amplification);
pictures as SQLite BLOBs (rejected: bloats the DB, does not map to Azure Blob); per-deck copies
of each picture (rejected: duplicates and versions would copy megabytes for nothing).

## R2 — Deck content format on the server

**Decision**: The stored content is the existing `RichDeck` JSON with `assets` replaced by
`assetRefs: { [assetId]: { sha256, mediaType, size } }`. The client converts between the
two (data URLs in memory, references on the wire). Content is gzip-compressed (`node:zlib`)
when stored in `decks.content` and `deck_versions.content`. Content limit 20 MB
(uncompressed JSON); total deck size (content + referenced pictures) 200 MB; picture 25 MB
(configurable: `STORYMOTION_DECK_MAX_MB`, `STORYMOTION_ASSET_MAX_MB`).

**Rationale**: no change to the editor's in-memory model or the exports; slide HTML
compresses ~5–10×, which keeps 50 versions affordable.

**Alternatives**: a normalised slide table (rejected: the editor always loads and saves the
whole deck; per-slide rows add complexity without a use yet).

## R3 — Saving: debounced full save with optimistic concurrency

**Decision**: The client saves the whole content with `PUT /api/decks/:id` carrying
`baseRevision`. The server accepts only if `baseRevision` equals the stored `revision`, then
increments it; otherwise `409 conflict` with the current revision (FR-006). The client saves
1.5 s after the last change and at the latest 5 s after the first unsaved change (FR-002),
one save in flight at a time, and on `pagehide` with `fetch(..., { keepalive: true })` when
the body is under the 64 KB keepalive limit (otherwise the local working copy covers it,
R4). Before saving, the client uploads pictures the server does not have yet; a save that
references an unknown hash is refused with `400 missing_assets` listing them, and the client
uploads and retries.

**Rationale**: decks are edited by one person at a time; optimistic concurrency is enough to
avoid silent overwrites (spec Edge Cases) without real-time machinery. Full-content saves keep
the server simple; with pictures out of band a save is typically 50 KB–2 MB.

**Alternatives**: patches / CRDT (rejected: no co-editing requirement); saving on every
change (rejected: generation streams dozens of events per second).

## R4 — No lost work: the browser keeps a working copy until the server confirms

**Decision**: Keep today's per-person browser storage (001-auth) as the **working copy** of
the open deck, extended with `{ deckId, clientRef, baseRevision, dirty }`. Every change is
written there first (as today); `dirty` is cleared only when the server confirms a save of
that exact state. On start (after sign-in) a dirty working copy is saved before anything
else; on conflict it is offered as "keep mine as a copy". Pictures stay in IndexedDB under
the same key as today.

**Rationale**: reuses tested code (adoption, per-person scoping, legacy migration) and gives
FR-004 (survives reload/outage) and the session-expiry edge case for free.

**Alternatives**: a separate outbox queue (rejected: duplicates the working copy); Service
Worker background sync (rejected: complexity, not needed on a dev machine).

## R5 — Idempotent creation and the one-time carry-over

**Decision**: `POST /api/decks` takes a client-generated `clientRef` (UUID). `(owner_id,
client_ref)` is unique; repeating the request returns the existing deck (`200` instead of
`201`). The carry-over (US6) is just a create: on first start, a working copy with no
`deckId` gets a `clientRef` (persisted *before* the request), is created with cause
`imported` and title kept, its pictures uploaded, and then the working copy records the
`deckId`. A crash or lost response at any point repeats safely, so no duplicates (FR-022,
SC-008). The working copy is already scoped per person, so another person's deck is never
carried over (FR-023).

**Alternatives**: a server-side "already imported" flag per person (rejected: does not cover
several browsers, and is not idempotent per request).

## R6 — Versions: explicit checkpoints plus a 10-minute editing cadence

**Decision**: `deck_versions` stores full compressed snapshots with `cause` ∈ `created`,
`imported`, `generated`, `edits`, `restored`, `before_restore` and slide count. The server
records a version:

- on create (`created` or `imported`);
- on a save whose request says `checkpoint: "generated"` (client sends it on the first save
  after a generation run finishes) or `checkpoint: "edits"` (client sends it when leaving the
  deck: going home, opening another deck, `pagehide`);
- on any save when the last version is ≥ 10 minutes old (`edits`);
- **before** content is replaced by a regeneration or a restore: `POST
  /api/decks/:id/checkpoint` snapshots the stored content if it is not already a version
  (tracked by `decks.versioned_revision`).

Pruning on insert: keep the newest 50 and everything newer than 30 days (FR-018).

**Rationale**: matches the spec's causes and keeps the list readable; the explicit
"checkpoint before replace" guarantees that the state before an AI regeneration can be
restored even when it was never otherwise versioned (US5's main scenario).

**Alternatives**: a version on every save (rejected: hundreds per session); diffs between
versions (rejected: complexity; compression is enough).

## R7 — Restore never deletes

**Decision**: `POST /api/decks/:id/versions/:versionId/restore { baseRevision }` → in one
transaction: checkpoint current content if unversioned (`before_restore`), set content to
the version's content, `revision + 1`, add a `restored` version with `detail.fromVersionId`.
Pictures referenced by the restored version are still linked to the deck (R1 keeps every
version's pictures in `deck_assets`), so restore never misses a picture.

## R8 — Deletion: soft delete, 30-day purge

**Decision**: `DELETE /api/decks/:id` sets `deleted_at`; `POST /api/decks/:id/restore`
clears it; `GET /api/decks?deleted=1` lists them. A purge runs at server start and hourly
(`setInterval(...).unref()`): decks deleted more than `STORYMOTION_TRASH_DAYS` (30) ago are
removed with their versions and `deck_assets`; then unreferenced blobs are removed. Saving
a deleted deck returns `410 deleted` (spec Edge Case "deleted while open elsewhere").

**Rationale**: Constitution V ("destructive actions confirmed and recoverable").

## R9 — Router: path parameters and binary bodies

**Decision**: Extend the 001 route table: a route path may contain `:name` segments
(`/api/decks/:id/versions/:versionId`), matched segment by segment, with values passed as
`params` (only `[A-Za-z0-9_-]{1,64}` accepted, otherwise 404). A route may declare
`body: "raw"` to receive the bytes as a `Buffer` (picture upload) instead of JSON. Access,
CSRF and body limits are still enforced before reading, exactly as in 001.

**Alternatives**: a router dependency (rejected: Constitution IV); query-string ids
(rejected: less clear, same work).

## R10 — Ownership enforced in the repository, not only the route

**Decision**: Every deck repository method takes `ownerId` and filters by it in SQL
(`WHERE id = ? AND owner_id = ?`). A deck that exists but is not owned is
indistinguishable from a missing one: `404 not_found` (FR-020). There is no admin bypass in
this feature. Picture download additionally requires the hash to be linked to that deck.

**Rationale**: makes FR-019 hard to break by a future route; the authorization tests
(SC-006) run every deck route as a second person and as an admin.

## R11 — Thumbnails: rendered server-side in the background, optional

**Decision**: When the first slide changes, the client posts that slide as a self-contained
page (the existing export shell with only that slide, pictures inlined) to `PUT
/api/decks/:id/thumbnail`. The server renders a 480×270 PNG with the browser already used for
exports (`puppeteer-core`, no new dependency) in the background, one render at a time, and
stores it as a blob. The shell draws slides with its own script, so **JavaScript stays
enabled**; isolation comes from a fresh page per render, every request blocked except
`data:` (no fonts or remote content are fetched; fallback fonts are fine for a thumbnail), no
cookies or session, and a 5 s timeout. If no browser is available or rendering fails, the
list shows a placeholder (FR-008, spec Edge Case).

**Alternatives**: client-side canvas capture (rejected: no reliable way to rasterise an
iframe without a new dependency); live scaled iframes in the list (rejected: 100 decks = 100
live slide renders, SC-004); rendering with JavaScript disabled (rejected: slides would be
blank, the shell renders them with script).

## R12 — Logging and Constitution VI: silent usage events

**Decision**: No access-log (`access_events`) entries for presentation actions, as
requested, and no UI. Migration 2 adds an append-only `usage_events` table; significant deck
actions (`deck_created`, `deck_imported`, `deck_generated`, `deck_duplicated`,
`deck_deleted`, `deck_restored`, `version_restored`, `deck_purged`) append one row with
person, deck, type, time and a small detail (sizes, slide count, cause) — never content
(FR-026/027). Unlike 001's record-or-refuse rule for access events, a usage event is
**best-effort**: it is written in the same transaction when possible, and if writing fails
the action still succeeds and a warning is logged (Constitution V outranks statistics). The
same actions also emit a JSON log line. Ordinary autosaves are not recorded.

**Alternatives**: log lines only (rejected: logs are not kept anywhere 004 can query, so
statistics would start from zero); reusing `access_events` (rejected: it is the security
audit trail with record-or-refuse semantics and an admin UI the person does not want
flooded).

## R13 — Client structure

**Decision**: A new `app/storymotion/workspace/` module: `api.ts` (typed deck API over
`apiFetch`), `assets.ts` (hash, data URL ↔ bytes, upload missing), `useDeckSync.ts` (working
copy, debounced save, status, conflict, checkpoints), `MyPresentations.tsx` (list, search,
actions), `HistoryPanel.tsx` (versions, preview, restore), `RecentlyDeleted.tsx`.
`StoryMotionApp` gains the open deck's id; starting or importing creates a new deck instead
of replacing the open one, so the "Replace your current deck?" prompts go away (FR-010).
