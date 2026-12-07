# Quickstart results: 002-workspace

**Run**: 2026-11-11, Node 24.13.0, `npm run api` + `npm run dev` on this machine, existing
`data/storymotion.db` with 001 data (migration 2 applied in place).
**Automated**: `npm test` 266/266 pass; `npx tsc --noEmit -p .` clean; `npm run build` ok.
Live checks went through the Vite proxy (`http://127.0.0.1:3018`), exactly as the browser
calls the API. The editor UI itself was not clicked through by the agent; UI behaviour is
covered by the render smoke tests and the pure client tests named below.

| # | Scenario | How checked | Result |
|---|----------|-------------|--------|
| 1 | Pre-002 browser deck carried over once, with notice | `workspace-carryover.test.ts` (key stored before the request, reload resumes the same key, other person never sees it, server idempotency → one deck) | ✅ (automated; browser not exercised) |
| 2 | Generate / edit → "Saved" | Live: create 201 → picture upload → save 200, revision 2; `workspace-sync.test.ts` (1.5 s debounce, 5 s max wait); smoke `renderSaveStates` | ✅ |
| 3 | Second browser opens the same deck with pictures | Live: second session reads identical content and picture bytes | ✅ |
| 4 | API down → "Not saved — retrying", survives reload, saves when back | `workspace-sync.test.ts` (retry + backoff, stays dirty), `persistence-owner.test.ts` (working-copy meta survives reload) | ✅ (automated; outage not staged live) |
| 5 | Several decks, newest first, search, thumbnails | Live list + `q`; live thumbnail rendered by the real browser (480×270) | ✅ |
| 6 | Rename, duplicate, edit the copy | Live: rename, "(copy)", original keeps its 3 slides | ✅ |
| 7 | Delete → Recently deleted → restore | Live | ✅ |
| 8 | Regenerate → History → restore previous | Live: checkpoint, `generated` save, restore of the earlier version; `restored` on top, `generated` still listed | ✅ |
| 9 | Two tabs → conflict, no loss | Live 409 `conflict`; `workspace-sync.test.ts` (no automatic overwrite); smoke banner "Load latest / Keep mine as a copy" | ✅ |
| 10 | Alex (admin) on Dana's deck | Live: list excludes it; GET, picture, versions, PUT, DELETE all 404; `workspace-privacy.test.ts` iterates every deck route for admin and user | ✅ |
| 11 | `STORYMOTION_TRASH_DAYS=0` purge | Same purge as server start (`runPurge`) on the live DB: deck and its versions removed. Picture files are removed by a later run, after the 1 h grace period (`workspace-assets.test.ts` covers removal with grace 0) | ✅ |
| 12 | Picture over 25 MB | Live 413; deck still available. Client: picture dropped from the save with a warning (`workspace-sync.test.ts`, smoke) | ✅ |
| 13 | Timing | Live: open a 30-slide deck + 5 pictures (1.5 MB) in 143 ms of data transfer (rendering not included); list in 7 ms; 100-deck list < 500 ms in `workspace-routes.test.ts` | ✅ |
| 14 | Usage events | Live DB: `deck_created`, `deck_imported`, `deck_generated`, `deck_duplicated`, `deck_deleted`, `deck_restored`, `version_restored`, `deck_purged`; 0 details with slide HTML or titles | ✅ |

## Found and fixed during implementation

- Large uploads over a route's limit reset the connection instead of answering 413: the
  router now drains a moderately oversized body and replies, and cuts off only huge ones.
- Creating a deck cannot require its pictures (they can only be uploaded once the deck
  exists): create lists `missing` pictures; saves stay strict (contract updated).
- `thumbnail_source_hash` tripped 001's "no credential columns" test; renamed
  `thumbnail_source_sha`.
- 001's "every route refuses signed-out requests" test now fills path parameters and sends
  no body with DELETE, so it keeps covering the new deck routes.

## Constitution review (T051)

| Principle | Finding |
|-----------|---------|
| I Secure by default | All 16 deck routes are `user`; ownership is in every SQL query (not-owned = 404 for every role, proven per route for admin and user); CSRF unchanged; uploads checked for type, size and hash; SVG served with `CSP: sandbox` + `nosniff`; thumbnails rendered in a fresh page with every non-`data:` request blocked, no cookies, 5 s. ✅ |
| II Pluggable boundaries | Feature code uses `store.decks`, `store.blobs`, `store.usage` only; file-system and SQLite calls stay in `server/store/`. Azure Blob / PostgreSQL replace them behind the same methods. ✅ |
| III Test-first | Tests per story; every deck route has a denial test (privacy suite derives the list from the route table); migration 2 tested on a DB holding 001 data. Note: some client glue (`useDeckSync.ts`, React wiring) is covered by pure-function tests and render smoke tests, not by a browser test. |
| IV Lean stack | No new dependency (`node:zlib`, `node:crypto`, existing `puppeteer-core`). ✅ |
| V No lost work | Working copy kept until the server confirms; idempotent creates; checkpoint before regeneration and restore; restore never deletes; soft delete 30 days; migration preserves 001 data. ✅ |
| VI Observability & audit | Silent, append-only `usage_events` for significant deck actions (best-effort by design so statistics never cost a person their work); JSON-line logs without content; no access-log noise, per the request. ✅ |
