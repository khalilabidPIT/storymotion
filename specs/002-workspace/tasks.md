---
description: "Task list for 002-workspace (Saved Presentations Workspace)"
---

# Tasks: Saved Presentations Workspace

**Input**: Design documents from `specs/002-workspace/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution Principle III requires test-first server logic and a
denial test for every authorization rule; SC-001/SC-006 require automated coverage.

**Organization**: Tasks are grouped by user story so each story can be implemented and
tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1–US6)
- Paths are repository-relative. Server code is CommonJS in `server/`; app code is
  TypeScript/React in `app/storymotion/`; tests live in `app/storymotion/__tests__/` and run
  with Node ≥ 22.13 (`nvm use 24.13.0`). Server tests reuse
  `app/storymotion/__tests__/helpers/auth-harness.ts` (createApp on an ephemeral port,
  in-memory DB, `signInAs`, `csrfHeaders`).
- Node type stripping: no TypeScript constructor parameter properties in `.ts` files.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Settings used by every story

- [X] T001 Add deck settings to `server/config.cjs` (`decks: { assetMaxBytes (STORYMOTION_ASSET_MAX_MB, 25), deckMaxBytes (STORYMOTION_DECK_MAX_MB, 200), contentMaxBytes (20 MB), trashDays (STORYMOTION_TRASH_DAYS, 30), versionKeep (50), versionKeepDays (30), versionEveryMs (10 min) }`, blob dir `<dataDir>/blobs`) and extend `app/storymotion/__tests__/auth-config.test.ts` with their defaults and overrides
- [X] T002 [P] Add `STORYMOTION_ASSET_MAX_MB`, `STORYMOTION_DECK_MAX_MB`, `STORYMOTION_TRASH_DAYS` with defaults and comments to `.env.example`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Router extensions, migration 2, blob store, deck content rules, deck repository
core, client API and picture helpers. Every story depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests first

- [X] T003 [P] Write `app/storymotion/__tests__/workspace-router.test.ts`: a route `/api/x/:id/y/:sub` matches and passes `params`; ids outside `[A-Za-z0-9_-]{1,64}` → 404; exact paths still win; a `body: "raw"` route receives a `Buffer` with its own `bodyLimit` (over → 413); signed-out and CSRF refusals on param and raw routes happen before the body is read (research R9)
- [X] T004 [P] Write `app/storymotion/__tests__/workspace-store.test.ts` (part 1): migration 2 applies on a DB already holding 001 data (users/sessions/events kept) and is idempotent; `usage_events` refuses update/delete and `store.usage.record` returns `false` (never throws) when the insert fails; `decks.create` / `get` / `list` / `save` per contracts/storage.md; `create` with the same `clientRef` returns the existing deck (`created: false`); `save` with a stale `baseRevision` → `{ conflict }`; `save` records an `edits`/`generated` version when asked via `checkpoint` and an `edits` version when the last version is ≥ 10 minutes old (injected time), otherwise none; every method returns `null` for another owner's deck (R10); content round-trips through gzip
- [X] T005 [P] Write `app/storymotion/__tests__/workspace-assets.test.ts` (part 1): `blobs.put` verifies the hash (mismatch throws), writes atomically to `<dir>/<aa>/<sha>`, is a no-op when present; `get`/`has`/`remove`
- [X] T006 [P] Write `app/storymotion/__tests__/workspace-content.test.ts`: `server/decks/content.cjs` accepts a valid `DeckContent`, rejects missing `templateId`/`slides`/`title`, > 200 slides, content over the limit (`too_large { what: "deck" }`), returns `slideCount`, and lists `assetRefs` hashes; total-size check (content + linked pictures ≤ deck limit)

### Implementation

- [X] T007 Extend `server/router.cjs`: `:param` path segments (exact routes first, then patterns), `params` in the handler context, `body: "raw"` routes read into a `Buffer` with the route's `bodyLimit`, JSON otherwise; access, CSRF and limits still enforced before reading (T003 passes)
- [X] T008 Add migration 2 to `server/store/migrations.cjs`: `decks`, `deck_versions`, `deck_assets`, `usage_events` (append-only triggers, no foreign keys) with columns, CHECKs, UNIQUE (`owner_id`, `client_ref`) and indexes from data-model.md
- [X] T009 [P] Implement `server/store/blobs.cjs` (`createBlobStore(dir)` → `put/get/has/remove`, temp file + rename, SHA-256 verification) and expose it as `store.blobs` from `server/store/index.cjs` (`openStore({ dataDir | memory, blobDir })`; tests pass a temp dir) (T005 passes)
- [X] T010 [P] Implement `server/decks/content.cjs`: `validateContent(json, limits)`, `compress(json)` / `decompress(buf)` (`node:zlib` gzip), `slideCount`, `assetShas(content)`, `TooLarge`/`Invalid` errors (T006 passes)
- [X] T011 Implement `server/store/decks.cjs` core methods `list(ownerId, { q, deleted })`, `get`, `create` (idempotent by `clientRef`, records a `created`/`imported` version), `save` (revision check, `410` state for deleted, increments revision, sets `updated_at`, `checkpoint` + 10-minute version rule per R6), `linkAsset`, `assetLinked`, `missingAssets`; every query filters by `owner_id`; wire as `store.decks` in `server/store/index.cjs` (T004 passes)
- [X] T012 [P] Implement `server/store/usage.cjs` (`record()` best-effort: insert, on failure `log.warn("usage_event_failed")` and return `false`) and expose `store.usage` from `server/store/index.cjs`
- [X] T013 [P] Create the client deck API `app/storymotion/workspace/api.ts` over `apiFetch`: typed functions for every route in contracts/http-api.md, a `DeckApiError` with `code`, `status` and extra fields (`revision`, `missing`, `what`), plain class fields only
- [X] T014 [P] Create `app/storymotion/workspace/assets.ts`: `dataUrlToBytes`, `bytesToDataUrl`, `sha256Hex(bytes)` (`crypto.subtle`), `toWire(deck)` → `{ content: DeckContent, pictures: Map<sha, { bytes, mediaType }> }`, `fromWire(content, fetchPicture)` → `RichDeck` with data URLs; with `app/storymotion/__tests__/workspace-assets-client.test.ts` covering round trips and stable hashes

**Checkpoint**: router, storage and helpers ready; `npm test` green.

---

## Phase 3: User Story 1 - My work is kept and I can resume it (Priority: P1) 🎯 MVP

**Goal**: every deck is stored in the person's account automatically, pictures included,
with a visible save status, surviving reloads and outages, and opening in another browser.

**Independent Test**: sign in, create a deck, edit, add a picture; open from a second
browser profile → identical (quickstart 2–4).

### Tests for User Story 1

- [X] T015 [P] [US1] Write `app/storymotion/__tests__/workspace-routes.test.ts` (part 1): `POST /api/decks` (201, then 200 with the same `clientRef`), `GET /api/decks/:id`, `PUT /api/decks/:id` (200 + revision, `409 conflict { revision }`, `400 missing_assets { missing }`, `413 too_large`), `PUT/GET /api/decks/:id/assets/:sha` (201/200, `400 hash_mismatch`, `415 unsupported_type`, `413`, `Cache-Control`, SVG served with `Content-Security-Policy: sandbox`); logs and `usage_events.detail` contain no slide HTML or picture data (FR-026/027); a failing usage insert does not fail the create
- [X] T016 [P] [US1] Write `app/storymotion/__tests__/workspace-sync.test.ts` (part 1) for the pure state machine in `app/storymotion/workspace/sync.ts`: debounce 1.5 s / max wait 5 s with an injected clock, one save in flight, status transitions `saving → saved → (change) → saving`, failure → `retrying` with backoff and the working copy stays `dirty`, `missing_assets` → upload then retry, `409` → `conflict` state (no automatic overwrite), `410` → `deleted` state, `404` → `unavailable` state that never creates a deck (person changed under the overlay), `413 too_large { what }` → that picture/deck marked "not saved" with a message while other changes keep saving (FR-007)

### Implementation for User Story 1

- [X] T017 [US1] Implement `server/routes/decks.cjs` (create, get, save, picture upload/download) per contracts/http-api.md using `store.decks`, `store.blobs` and `server/decks/content.cjs`; record `deck_created`/`deck_imported` usage events and log lines with ids and sizes only; register in `server/app.cjs` (T015 passes)
- [X] T018 [US1] Implement `app/storymotion/workspace/sync.ts` (pure reducer + scheduler with injected clock and API) (T016 passes)
- [X] T019 [US1] Extend `app/storymotion/persistence.ts` with the working-copy meta `storymotion.workingcopy.v1:<userId>` (`{ deckId?, clientRef, baseRevision?, dirty, savedAt? }`): `loadWorkingCopyMeta`, `saveWorkingCopyMeta`, `markDirty`, `markSaved(revision)`; extend `app/storymotion/__tests__/persistence-owner.test.ts` (scoped per person, survives reload)
- [X] T020 [US1] Implement `app/storymotion/workspace/useDeckSync.ts`: given the open deck, write the working copy, drive `sync.ts`, upload missing pictures (`assets.ts`), flush on `pagehide` (keepalive when < 64 KB), expose `{ status, savedAt, conflict, flush, reloadLatest, keepMineAsCopy }`
- [X] T021 [US1] Update `app/storymotion/StoryMotionApp.tsx`: track the open `deckId`; generating, importing or opening a file creates a new server deck (`POST /api/decks` with a fresh `clientRef`, cause `created` or `imported`) instead of replacing the open one, and the "Replace your current deck?" confirmations are removed (FR-010); "Continue editing" opens the most recently edited server deck (loads content + pictures via `fromWire`); a dirty working copy **that has a `deckId`** is saved before anything else on start (working copies without metadata — pre-upgrade decks — are left untouched for US6)
- [X] T022 [US1] Show the save status in `app/storymotion/RichEditor.tsx` toolbar ("Saving…", "Saved hh:mm", "Not saved — retrying", conflict banner with "Load latest" / "Keep mine as a copy", deleted banner, "picture too large" message naming the picture) with styles in `app/storymotion/editor.css`; add a smoke render for each status in `app/storymotion/__tests__/smoke-harness.tsx` + `smoke.test.ts`
- [X] T023 [US1] After a generation run ends successfully, save with `checkpoint: "generated"` and the server records a `deck_generated` usage event; when leaving the deck (home, open another, `pagehide`) save with `checkpoint: "edits"` (client wiring in `useDeckSync.ts`; server rules already in T011)

**Checkpoint**: MVP — work is saved to the account and resumes anywhere.

---

## Phase 4: User Story 2 - "My presentations" lists all my decks (Priority: P1)

**Goal**: the home screen lists every deck (title, last edited, thumbnail/placeholder),
newest first, searchable; opening any deck works.

**Independent Test**: create three decks → three entries in order; search narrows; open
each (quickstart 5).

### Tests for User Story 2

- [X] T024 [P] [US2] Extend `workspace-routes.test.ts`: `GET /api/decks` newest `updatedAt` first, `q` case-insensitive title filter, excludes deleted, `thumbnail` flag; listing 100 seeded decks answers in < 500 ms (SC-004 server bound)
- [X] T025 [P] [US2] Write `app/storymotion/__tests__/workspace-thumbnails.test.ts`: `PUT /api/decks/:id/thumbnail` → 202 and a PNG stored when a browser is available (skipped otherwise), 200 when the source hash is unchanged, `GET .../thumbnail` 404 before; renderer uses a fresh page per render with JavaScript enabled (the shell draws slides with script), blocks every non-`data:` request, sends no cookies, and gives up after 5 s

### Implementation for User Story 2

- [X] T026 [US2] Add the list route (with `q`) and thumbnail routes to `server/routes/decks.cjs`; implement `server/decks/thumbnails.cjs` (queue of one, reuses the browser lookup in `server/pptx-export.cjs`, 480×270 PNG, fresh page, JS on, every non-`data:` request blocked, 5 s timeout) and `decks.setThumbnail` (T024, T025 pass)
- [X] T027 [P] [US2] Create `app/storymotion/workspace/MyPresentations.tsx`: grid of cards (thumbnail via `GET .../thumbnail` or a template-coloured placeholder, title, "Edited 5 min ago", slide count), search box, empty state inviting "Start from an idea" / "Import", keyboard accessible; styles in `app/storymotion/editor.css`
- [X] T028 [US2] Replace the "Resume your last deck" link in `app/storymotion/HomeView.tsx` with `MyPresentations`; opening a card loads that deck (content + pictures) in `StoryMotionApp.tsx`
- [X] T029 [US2] When the first slide's HTML changes, post a thumbnail source (single-slide static page from the existing export shell, pictures inlined) at most once per minute, from `useDeckSync.ts`
- [X] T030 [US2] Smoke render of My presentations (cards, placeholder, empty state) in `smoke-harness.tsx` + `smoke.test.ts`

**Checkpoint**: several decks per person, listed and reopenable.

---

## Phase 5: User Story 3 - My decks are private (Priority: P1)

**Goal**: nobody but the owner can list, read, change or delete a deck — for every role.

**Independent Test**: Dana's deck is invisible to Alex (admin) and every route answers 404
(quickstart 10).

### Tests for User Story 3

- [X] T031 [US3] Write `app/storymotion/__tests__/workspace-privacy.test.ts`: iterate over **every** route whose path starts with `/api/decks` from `createApp(...).routes` (so a new route cannot be forgotten); as Alex (admin) and as a second user, each request on Dana's deck/version/picture answers `404 not_found` and changes nothing (Dana's revision, title, deleted state, versions unchanged); Alex's list never contains Dana's deck; signed out → 401 on every route (SC-006)

### Implementation for User Story 3

- [X] T032 [US3] Fix any failure from T031 in `server/store/decks.cjs` / `server/routes/decks.cjs`; add a short "Ownership" note to `server/routes/decks.cjs` header comment pointing to research R10

**Checkpoint**: privacy proven for every route, both roles.

---

## Phase 6: User Story 4 - Rename, duplicate and delete (Priority: P2)

**Goal**: manage a growing list; delete is confirmed and recoverable for 30 days.

**Independent Test**: rename, duplicate + edit copy, delete + restore from Recently
deleted; purge after the retention period (quickstart 6, 7, 11).

### Tests for User Story 4

- [X] T033 [P] [US4] Extend `workspace-store.test.ts`: `rename` (trim, 1–200 chars), `duplicate` (new id, "(copy)" title, copied `deck_assets`, own history starting `created`, editing the copy leaves the original), `softDelete`/`restore` idempotent, save on a deleted deck → deleted state, `purgeDeleted(olderThan)` removes deck/versions/links and returns hashes no longer referenced
- [X] T034 [P] [US4] Extend `workspace-routes.test.ts`: `PATCH` (400 on empty title), `POST .../duplicate`, `DELETE`, `POST .../restore`, `GET /api/decks?deleted=1`, `PUT` on deleted → `410 deleted`; and `workspace-assets.test.ts`: the purge job removes unreferenced blob files and keeps blobs still used by another deck or a thumbnail

### Implementation for User Story 4

- [X] T035 [US4] Implement `rename`, `duplicate`, `softDelete`, `restore`, `purgeDeleted`, `referencedShas` in `server/store/decks.cjs` and the matching routes in `server/routes/decks.cjs` (usage events + log lines `deck_duplicated`, `deck_deleted`, `deck_restored`) (T033, T034 pass)
- [X] T036 [US4] Implement `server/decks/purge.cjs` (purge decks deleted more than `trashDays` ago, then remove unreferenced blobs; usage event + log line `deck_purged` with counts) and run it at start and hourly (`unref`) from `server/storymotion-api.cjs`
- [X] T037 [P] [US4] Add card actions to `MyPresentations.tsx` (menu: Open, Rename inline, Duplicate, Delete with a confirmation dialog) and rename-in-place of the title in `RichEditor.tsx`
- [X] T038 [P] [US4] Create `app/storymotion/workspace/RecentlyDeleted.tsx` (list with "deleted 3 days ago · removed in 27 days", Restore) reachable from My presentations; the editor's "deleted" banner offers Restore
- [X] T039 [US4] Smoke renders for the card menu, delete confirmation and Recently deleted in `smoke-harness.tsx` + `smoke.test.ts`

**Checkpoint**: list management with recoverable delete.

---

## Phase 7: User Story 5 - Version history and restore (Priority: P2)

**Goal**: view and restore earlier versions; restore never removes a version.

**Independent Test**: regenerate, open History, preview the previous version, restore it;
the regenerated version is still listed (quickstart 8).

### Tests for User Story 5

- [X] T040 [P] [US5] Extend `workspace-store.test.ts`: `checkpoint()` snapshots only when `versioned_revision` ≠ `revision`; `restoreVersion` adds `before_restore` (when needed) + `restored` with `fromVersionId`, bumps revision, conflicts on stale `baseRevision`; pruning keeps the newest 50 and everything from the last 30 days; pruning unlinks pictures used by no remaining version nor the current content
- [X] T041 [P] [US5] Extend `workspace-routes.test.ts`: `GET .../versions` newest first with `current` flag, `GET .../versions/:versionId` content, `POST .../checkpoint`, `POST .../versions/:versionId/restore` (200, 409, 404 for a version of another deck)

### Implementation for User Story 5

- [X] T042 [US5] Implement `checkpoint`, `versions`, `version`, `restoreVersion` and pruning in `server/store/decks.cjs` and the routes in `server/routes/decks.cjs` (usage event + log line `version_restored`) (T040, T041 pass)
- [X] T043 [US5] Before a regeneration replaces the open deck's content, flush and call `POST .../checkpoint` (in `StoryMotionApp.tsx` / `useRichGeneration.ts` call site)
- [X] T044 [US5] Create `app/storymotion/workspace/HistoryPanel.tsx`: versions newest first (time, cause label, slide count, "current"), preview by rendering the version with the existing export shell (`buildDeckHtml`, pictures fetched via `fromWire`) in a sandboxed iframe without touching the editor state, "Restore this version" with confirmation; open from a History button in `RichEditor.tsx`; after restore load the returned content (≤ 3 actions, SC-007)
- [X] T045 [US5] Smoke render of the History panel in `smoke-harness.tsx` + `smoke.test.ts`

**Checkpoint**: AI regenerations and edits are undoable.

---

## Phase 8: User Story 6 - My existing browser deck is carried over (Priority: P2)

**Goal**: the deck kept in the browser before this feature joins the person's account once,
with pictures and a notice.

**Independent Test**: with a pre-feature working copy, sign in → deck listed with pictures
and a notice; sign in again → no duplicate (quickstart 1).

### Tests for User Story 6

- [X] T046 [P] [US6] Extend `workspace-sync.test.ts`: a working copy without `deckId` gets a `clientRef` persisted **before** the create request; create (cause `imported`), pictures uploaded, then `deckId` recorded and `dirty` cleared; a lost response followed by a retry yields one deck (server idempotency); failure keeps the browser copy for the next start; a copy scoped to another person is never read

### Implementation for User Story 6

- [X] T047 [US6] Implement `carryOverWorkingCopy()` in `app/storymotion/workspace/useDeckSync.ts` (or a sibling `carryOver.ts`), called once after sign-in from `StoryMotionApp.tsx`; show a one-time notice in `HomeView.tsx` ("Your deck “…” from this browser was added to your presentations") (T046 passes)

**Checkpoint**: nobody loses their pre-upgrade deck.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T048 [P] Update `README.md`, `app/storymotion/README.md` and `docs/STATUS.md` (saved presentations, `data/blobs/`, new settings); mark 002-workspace in `docs/ROADMAP.md`
- [X] T049 [P] Update the module comment in `app/storymotion/persistence.ts` (browser storage is now the working copy; the server is the source of truth)
- [X] T050 Run `npm test`, `npx tsc --noEmit -p .`, `npm run build`; then the quickstart scenarios against the running app (incl. timing a 30-slide deck open < 3 s and a 100-deck list < 2 s, SC-004/005); record results in `specs/002-workspace/checklists/quickstart-results.md`
- [X] T051 Constitution review (Principles I–VI incl. the VI deviation in plan.md Complexity Tracking) recorded in `quickstart-results.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → user stories.
- **US1** (Phase 3) is the MVP and is needed by every other story (server deck exists, client sync).
- **US2** depends on US1 (opening decks from the list reuses US1 loading).
- **US3** can run right after US1 and should be re-run after US4/US5 (it iterates all deck routes automatically).
- **US4** and **US5** depend on US1; independent of each other (both edit `server/store/decks.cjs` and `server/routes/decks.cjs`, so do them one after the other, not in parallel).
- **US6** depends on US1 only.
- **Polish** after the stories you ship.

### Within Each Story

Tests first (they fail), then storage → routes → client → smoke renders.

### Parallel Opportunities

- Phase 2: T003, T004, T005, T006 together; then T009, T010, T012, T013, T014 together (T007, T008 → T011 sequential).
- US1: T015 ∥ T016; then T017 ∥ T018 ∥ T019.
- US2: T024 ∥ T025; T027 ∥ T026.
- US4: T033 ∥ T034; T037 ∥ T038 after T035.
- US5: T040 ∥ T041.
- US6 ∥ US2 (different files except `StoryMotionApp.tsx`/`HomeView.tsx` — sequence those edits).

### Parallel Example: User Story 1

```text
Task: "T015 workspace-routes.test.ts (part 1)"
Task: "T016 workspace-sync.test.ts (part 1)"
# then
Task: "T017 server/routes/decks.cjs"
Task: "T018 app/storymotion/workspace/sync.ts"
Task: "T019 persistence.ts working-copy meta"
```

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phases 1–2, then Phase 3 (US1).
2. **Stop and validate**: quickstart 2–4; work saved to the account and resumed in another browser.

### Incremental Delivery

1. US1 → US2 (several decks) → US3 (privacy proven) → commit after each.
2. US6 (carry-over) before anyone upgrades for real.
3. US4 → US5.
4. Polish.

Commit after each phase (`002-workspace USn: …`).
