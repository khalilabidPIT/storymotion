# Implementation Plan: Saved Presentations Workspace

**Branch**: `002-workspace` | **Date**: 2026-11-11 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-workspace/spec.md`

## Summary

Move each person's presentations from browser-only storage to the server, private to their
owner. The deck JSON (pictures replaced by hash references) is stored compressed in SQLite
with an optimistic-concurrency revision; pictures go once each into a content-addressed blob
store (local files now, Azure Blob later). The client keeps today's per-person browser
storage as a *working copy* that is only marked clean once the server confirms a save, so no
edit is lost to a reload, outage or expired session. Versions are full compressed snapshots
taken at meaningful points (create, import, AI generation, before replacing, restore, every
10 minutes of editing, leaving the deck). "My presentations" replaces the single "Continue
editing" entry; delete is soft for 30 days. The router gains path parameters and binary
uploads. No new dependencies.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19 (app, Vite 8)

**Primary Dependencies**: Node built-ins (`node:sqlite`, `node:zlib`, `node:crypto`,
`node:fs`); existing `puppeteer-core` for thumbnails; browser `crypto.subtle` for hashing.
No new packages.

**Storage**: SQLite `data/storymotion.db` (migration 2: `decks`, `deck_versions`,
`deck_assets`, `usage_events`) + blob files `data/blobs/` behind `server/store/` (PostgreSQL + Azure Blob
later); browser localStorage/IndexedDB as the working copy

**Testing**: `node --test` (`npm test`); server tests use `createApp` on an ephemeral port
with an in-memory DB and a temp blob dir (001 harness); client logic (sync state machine,
asset conversion, working copy) tested as plain functions

**Target Platform**: Developer machine (Windows 11), API `127.0.0.1:3019`, Vite `127.0.0.1:3018`

**Project Type**: Web application (SPA + API server)

**Performance Goals**: list of 100 decks < 2 s (SC-004); open a 30-slide deck with pictures
< 3 s (SC-005); "Saved" within 5 s of a pause (SC-003)

**Constraints**: pictures ≤ 25 MB, deck ≤ 200 MB, content ≤ 20 MB uncompressed; one save in
flight per deck; no content in logs; ownership checked in every repository query

**Scale/Scope**: tens of people locally, hundreds of decks per person, ≤ 50+ versions per deck;
16 new API routes; 4 new tables

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by default | All deck routes `user`; owner filter in every query (R10), not-owned = 404 for every role; CSRF unchanged; uploads checked for type, size and hash; SVG served sandboxed; thumbnail rendering in a fresh page with every non-`data:` request blocked, no cookies, 5 s timeout | PASS |
| II. Pluggable boundaries | `store.decks` repository + `blobs` interface ([contract](contracts/storage.md)); no file-system or SQLite calls in routes | PASS |
| III. Test-first | Repository, router params/raw body, every route's ownership denial (as other user and as admin), conflict, migration 2, purge/GC, idempotent create, sync state machine | PASS |
| IV. Lean stack | No new dependencies (zlib, crypto built in; puppeteer-core already present) | PASS |
| V. User work never lost | Working copy kept until confirmed (R4); idempotent carry-over (R5); checkpoint before replacing content (R6); restore never deletes (R7); soft delete 30 days (R8); migration 2 tested on a DB with 001 data | PASS |
| VI. Observability & audit | Significant deck actions append a silent, append-only `usage_events` row (no content) plus a JSON log line (R12, FR-027); no access-log noise, no UI | PASS |
| Tech constraints | API stays on 127.0.0.1; new settings in `.env.example` | PASS |

**Post-design re-check (after Phase 1)**: PASS — contracts keep storage behind interfaces,
add no dependency, and ownership is enforced at the repository level.

## Project Structure

### Documentation (this feature)

```text
specs/002-workspace/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R13
├── data-model.md        # Phase 1: decks, deck_versions, deck_assets, blobs, working copy
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── http-api.md      # deck, picture, version, thumbnail routes
│   └── storage.md       # store.decks + blobs interfaces
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── router.cjs               # + `:param` paths, `body: "raw"` routes
├── app.cjs                  # + deckRoutes, purge timer
├── config.cjs               # + deck limits, trash days, version retention
├── routes/decks.cjs         # NEW decks, pictures, versions, thumbnail
├── decks/
│   ├── content.cjs          # NEW validate content, gzip/gunzip, slide count, size checks
│   ├── purge.cjs            # NEW trash purge + blob GC job
│   └── thumbnails.cjs       # NEW background PNG render via existing browser
└── store/
    ├── migrations.cjs       # + migration 2
    ├── decks.cjs            # NEW decks repository (owner-scoped)
    ├── blobs.cjs            # NEW content-addressed file store
    ├── usage.cjs            # NEW usage_events append (best-effort)
    └── index.cjs            # + store.decks, store.blobs

app/storymotion/
├── StoryMotionApp.tsx       # open deck id; new decks instead of replacing; working copy flush
├── HomeView.tsx             # "My presentations" replaces "Continue editing"
├── RichEditor.tsx           # save status, History, rename in title
├── persistence.ts           # + working-copy meta (deckId, clientRef, baseRevision, dirty)
└── workspace/
    ├── api.ts               # NEW typed deck API over apiFetch
    ├── assets.ts            # NEW sha256, data URL ↔ bytes, upload missing, assetRefs
    ├── sync.ts              # NEW save state machine (pure, testable)
    ├── useDeckSync.ts       # NEW hook: debounce, keepalive, conflict, checkpoints
    ├── MyPresentations.tsx  # NEW list, search, rename/duplicate/delete
    ├── RecentlyDeleted.tsx  # NEW
    └── HistoryPanel.tsx     # NEW versions, preview, restore

app/storymotion/__tests__/
├── workspace-store.test.ts      # migration 2, repository, ownership, versions, prune, purge
├── workspace-router.test.ts     # params, raw body, limits before reading
├── workspace-routes.test.ts     # API contract incl. 404 for other user/admin on every route
├── workspace-assets.test.ts     # hash mismatch, type, size, GC
├── workspace-sync.test.ts       # client state machine, working copy, carry-over
└── smoke-harness / smoke.test   # + My presentations, save status, history render
```

**Structure Decision**: same layout as 001. Deck persistence lives in `server/store/`
(storage boundary) and `server/decks/` (deck rules independent of storage); the client gets
a `workspace/` module so the editor only sees a small hook.

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|------|-----|--------------------------------------|
| Usage events best-effort (not record-or-refuse like 001 access events) | Losing a statistic must never cost the person their work (Principle V) | Record-or-refuse would block saving a deck when the statistics table is unavailable |
| Content-addressed blob store + `deck_assets` links | Pictures are up to 25 MB and shared by saves, versions and duplicates | Pictures inside the deck JSON would re-upload and re-store every picture on every autosave and version |
| Explicit `checkpoint` call before regeneration/restore | Guarantees the state being replaced is restorable (US5) | A purely time-based version could miss up to 10 minutes of edits before a regeneration |
