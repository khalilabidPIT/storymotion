---
description: "Task list for 004-admin (Admin back-office)"
---

# Tasks: Admin back-office

**Input**: Design documents from `specs/004-admin/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution Principle III requires test-first server logic and a
denial test for every authorization rule. SC-002, SC-003, SC-005 and SC-006 call for
automated coverage.

**Organization**: Tasks are grouped by user story so each story can be implemented and
tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1–US4)
- Paths are repository-relative. Server code is CommonJS in `server/`; app code is
  TypeScript/React in `app/storymotion/`; tests live in `app/storymotion/__tests__/` and run
  with Node ≥ 22.13 (`nvm use 24.13.0`). Server tests reuse
  `app/storymotion/__tests__/helpers/auth-harness.ts` (`startApp(env, overrides)` → `h.app`,
  `h.store`, `h.clock.now`, `h.request`, `h.signInAs("dev-user" | "dev-admin")`; CSRF headers
  are added automatically to non-GET requests).
- Node type stripping: no TypeScript constructor parameter properties in `.ts` files.
- Admin responses must never contain deck titles, content or deck ids (FR-003, research R9).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: The time-zone setting used by statistics

- [X] T001 Add `timeZone` to `server/config.cjs` (`STORYMOTION_TIME_ZONE`, default `Europe/Paris`; validate with `new Intl.DateTimeFormat("en", { timeZone })`, throw `STORYMOTION_TIME_ZONE must be an IANA time zone (got "...")` if it fails) and extend `app/storymotion/__tests__/auth-config.test.ts` with the default, an override (`America/New_York`) and the invalid case
- [X] T002 [P] Add `STORYMOTION_TIME_ZONE=Europe/Paris` with a comment ("days on the admin dashboard start at midnight in this zone") to `.env.example`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Migration 3, the admin repository skeleton, route wiring and the back-office
shell. Every story depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests first

- [X] T003 [P] Write `app/storymotion/__tests__/admin-store.test.ts` (part 1): migration 3 applies on a database already holding 001 and 002 rows (users, sessions, access_events, decks, usage_events kept with identical counts, and their append-only triggers still refuse UPDATE/DELETE) and is idempotent; `activity_calls` has the CHECKs from data-model.md (an unknown `kind` or `outcome` is rejected) and refuses UPDATE/DELETE; the indexes `access_events_type_at`, `usage_events_user_at`, `activity_calls_kind_at` and `activity_calls_user_at` exist (`PRAGMA index_list`); `schema_migrations` holds version 3 with its `applied_at`

### Implementation

- [X] T004 Add migration 3 "admin back-office: activity calls, statistics indexes" to `server/store/migrations.cjs` exactly as in data-model.md, and export `CALL_KINDS = ["deck", "slide", "edit", "interview", "export"]` and `CALL_OUTCOMES = ["succeeded", "failed", "abandoned"]` (T003 passes)
- [X] T005 Create `server/store/admin.cjs` with `createAdmin(db)` returning `{ getPerson(id), countActiveAdmins({ excludeId }) }`. `getPerson` returns a `PersonRow` (contracts/http-api.md: `id, displayName, email, role, status, firstSignInAt, lastSignInAt, lastSeenAt, presentations`) using correlated sub-selects (`lastSeenAt` = max of `users.last_sign_in_at`, the person's latest `usage_events.at` and latest `activity_calls.at`; `presentations` = `COUNT(*) FROM decks WHERE owner_id = ? AND deleted_at IS NULL`) and never selects `decks.title`/`content`. Expose it as `store.admin` from `server/store/index.cjs` and document it in that file's header comment
- [X] T006 Change `server/app.cjs` to call `adminRoutes({ store, auth, config })` and `aiRoutes({ store, config })`; update the signatures in `server/routes/admin.cjs` and `server/routes/ai.cjs` (no behaviour change yet; `npm test` stays green)
- [X] T007 [P] Create `app/storymotion/admin/api.ts`: types `PersonRef`, `PersonRow`, `Figure`, `ActivityItem`, `AdminAction` from contracts/http-api.md; an `AdminApiError` (fields `code`, `status`, `message`; plain class fields only); and a helper `adminGet(path)` / `adminPost(path, body)` over `apiFetch` from `app/storymotion/auth/api.ts` that turns `{ error, message }` replies into `AdminApiError`
- [X] T008 [P] Create `app/storymotion/admin/AdminConsole.tsx`: a full-page screen reusing the dashboard header (logo → `onExit`, `UserMenu`) with tabs **Overview**, **People** and **Activity trail** (`role="tablist"`, the selected tab remembered in `sessionStorage` key `sm-admin-tab` inside try/catch), a placeholder panel per tab, and an `onForbidden` handler: when any child reports an `AdminApiError` with status 401 or 403, call `onExit()`
- [X] T009 Wire the back-office: add mode `"admin"` to `app/storymotion/StoryMotionApp.tsx` (renders `AdminConsole` with `onExit={() => setMode("dashboard")}`), and add a **Back-office** button to `app/storymotion/auth/UserMenu.tsx`, shown only when `user.role === "admin"`, that switches to that mode (pass an `onOpenAdmin` prop or a context callback; keep the existing Access log button)
- [X] T010 Extend `app/storymotion/__tests__/smoke-harness.tsx` / `smoke.test.ts`: as `dev-admin` the user menu shows "Back-office" and the console renders its three tabs; as `dev-user` there is no "Back-office" button

**Checkpoint**: migration 3 in place, an empty back-office opens for admins only; `npm test` green.

---

## Phase 3: User Story 1 - Manage people: disable, re-enable, change role (Priority: P1) 🎯 MVP

**Goal**: admins find people and disable, re-enable, promote or demote them, with confirmation
and a required reason for disable and demote; the self and last-admin guards hold; every
change and refused attempt is recorded.

**Independent Test**: quickstart steps 4–8 (search Dana, disable → her session is refused,
re-enable, promote/demote, self and last-admin refusals).

### Tests for User Story 1

- [X] T011 [P] [US1] Write `app/storymotion/__tests__/admin-people.test.ts` against `server/admin/people.cjs` with an in-memory store: disable/enable/promote/demote change the row and append one `access_events` row each (`type`, `user_id` = target, `actor` = `user:<adminId>`, `outcome: "ok"`, `detail = { from, to, note? }`); `reason_required` for disable and demote by an admin when the note is missing or blank (nothing recorded); `reason_too_long` above 500 characters; the same state again → `{ unchanged: true }`, nothing recorded; self-disable and self-demote → `AdminRefused("self")` plus a recorded `refused` row with `reason: "self"`; demoting or disabling the only active admin (via a CLI actor) → `AdminRefused("last_admin")`, recorded; a disabled admin doesn't count as active; an admin actor who was demoted (or disabled) after the router's role check but before the write → `AdminRefused("forbidden")`, a recorded `refused` row with `reason: "forbidden"` and the attempted action's type, target unchanged; if `recordEvent` throws, the change is rolled back (the user row is unchanged); decks, versions and assets of the target are untouched (row counts and `revision` equal before and after); sequential-race (SC-006): with exactly two active admins A and B, two separate store connections on one temp-file database run "A demotes B" then "B demotes A" (node:sqlite is synchronous, so the transactions serialise; the test proves the re-read inside the transaction, not true parallelism); the second is refused `forbidden` and one active admin remains; the same with "A disables B" / "B demotes A"
- [X] T012 [P] [US1] Write `app/storymotion/__tests__/admin-routes.test.ts` (part 1): `GET /api/admin/people` lists both test accounts with every `PersonRow` field; `q` matches name or email case-insensitively and partially; `%` and `_` in `q` are literal; `role`/`status` filters; `sort=name|last_seen|presentations` (never-seen last for `last_seen`), `400 invalid_sort`, `400 invalid_query` (> 100 characters); `page`/`total`/`pageSize: 50` with 60 seeded people; `GET /api/admin/people/:id` → `404` for an unknown id, and `isSelf`/`isLastActiveAdmin`; `POST …/status` and `POST …/role` → `200 { person }`, `{ unchanged: true }`, `400 invalid_status|invalid_role|reason_required`, `409 self`, `409 last_admin`, `404`; after an admin disables `dev-user`, dev-user's existing cookie gets `401 disabled` and signing in again gets `403 disabled`; after re-enabling, sign-in works and `GET /api/decks` lists dev-user's decks unchanged; after promotion dev-user can call `GET /api/admin/people`, after demotion `403 forbidden`; a failing audit write (stub `store.events.append` to throw) → `503 audit_unavailable` and no change. The existing every-admin-route-refuses-`user` test in `auth-admin.test.ts` must still pass and now covers the new routes

### Implementation for User Story 1

- [X] T013 [US1] Add `listPeople({ q, role, status, sort, page, pageSize })` → `{ people, total }` to `server/store/admin.cjs` (one query, `LIKE ? ESCAPE '\'` on `lower(display_name)` and `email`, sort keys per research R8, ties by `id`, `LIMIT/OFFSET`)
- [X] T014 [US1] Implement `server/admin/people.cjs`: `createPeopleAdmin({ store, now })` with `changeStatus({ actor, targetId, status, note, capability, recordEvent })` and `changeRole({ actor, targetId, role, note, capability, recordEvent })`, error classes `AdminRefused(code)`, `AdminInvalid(code)`, `NotFound`; validation, then inside `store.transaction` (`BEGIN IMMEDIATE`): for admin actors re-read the actor and refuse `forbidden` (403, recorded) unless they are still an active admin; re-read the target, unchanged check, self rule (admin actors only), last-admin rule via `store.admin.countActiveAdmins({ excludeId: targetId })` when the target is an active admin and the change is disable or demote, apply `store.users.setStatus`/`setRole`, record the event per data-model.md. On a refusal: roll the transaction back, then record the refused event on the same connection (record-or-refuse: a failed record → `AuditUnavailable`), then throw `AdminRefused`, so the refusal persists and the change does not. Actor strings: `user:<id>` / `cli:<name>` (T011 passes)
- [X] T015 [US1] Add the people routes to `server/routes/admin.cjs` per contracts/http-api.md: `GET /api/admin/people`, `GET /api/admin/people/:id` (`person`, `isSelf`, `isLastActiveAdmin`; `generated`/`recent` are filled in by US3, return `0`/`[]` until then), `POST /api/admin/people/:id/status`, `POST /api/admin/people/:id/role`, calling the service with `{ kind: "admin", id: user.id }`, `auth.recordEvent` and `capability`; map `AdminInvalid` → 400, `AdminRefused("self"|"last_admin")` → 409 and `AdminRefused("forbidden")` → 403, each with a person-readable `message` ("You can't disable your own account." / "StoryMotion needs at least one active admin." / "You're no longer an admin."), `NotFound` → 404 (T012 passes)
- [X] T016 [US1] Move `server/cli/users.cjs` `disable`/`enable`/`role` onto `server/admin/people.cjs` with actor `{ kind: "cli", name }` and a recorder that appends via `store.events.append` (throwing on failure); add an optional `--reason "<text>"` (stored as the note); print the refusal message and exit 1 on `last_admin`; update the USAGE text; extend `admin-people.test.ts` with a CLI-actor case (no self rule, last-admin rule applies, `actor` starts with `cli:`)
- [X] T017 [P] [US1] Create `app/storymotion/admin/People.tsx`: search box (debounced 300 ms), role and status filters, sort select, a table (name + email, role badge, status badge, first sign-in, last seen as relative time or "never", presentations), paging controls with total; clicking a row opens `PersonPanel`; loading, empty ("Nobody matches") and error states
- [X] T018 [P] [US1] Create `app/storymotion/admin/PersonPanel.tsx`: profile header and fields; action buttons Disable/Enable and Promote/Demote; disabled with an explanation when `isSelf` ("You can't disable or demote yourself") or `isLastActiveAdmin` for disable/demote; a confirmation dialog (existing `sm-dialog` styles, focus trapped, Escape cancels) with a reason textarea, required for disable and demote (submit disabled until non-blank, 500-character counter) and optional otherwise; on success refresh the panel and list and show a toast; on `409` show the server's `message`
- [X] T019 [US1] Mount `People` in the People tab of `app/storymotion/admin/AdminConsole.tsx` and extend the smoke test: as `dev-admin` the People tab lists Dana; the Disable dialog's confirm button stays disabled until a reason is typed

**Checkpoint**: US1 delivered: admins manage access without the CLI; `npm test` green; commit `004-admin US1: …`.

---

## Phase 4: User Story 2 - Dashboard of key figures (Priority: P2)

**Goal**: an Overview with 12 figures for 7/30/90 days, daily sparklines, the change versus
the previous period and the time zone shown; every AI request and export recorded, so
failures and exports are counted.

**Independent Test**: seeded events → every figure and daily point equals a manual count
for 7, 30 and 90 days (SC-003); quickstart steps 2–3.

### Tests for User Story 2

- [X] T020 [P] [US2] Write `app/storymotion/__tests__/admin-stats.test.ts` for the pure `server/admin/stats.cjs`: `window({ days, timeZone, nowMs })` for 7/30/90 in `Europe/Paris` gives `days` day starts at local midnight, `end` = next local midnight, the previous window adjacent; a window spanning the end of daylight saving (2026-10-25, a 25-hour day) and its start (2026-03-29, a 23-hour day) puts events at 23:30 and 00:30 local on the right days; `America/New_York` differs from Paris for an event at 02:00 UTC; `figures()` returns the 12 keys in contract order per research R5 (failure rate over `kind = deck` only = failed ÷ (succeeded + failed), `null` with no deck calls, abandoned excluded; `ai_failures` counts failed deck/slide/edit/interview calls but not exports; `exported` counts succeeded exports; `created` = created + imported + duplicated; active people = distinct ids across sign-ins, usage and calls); **cut-over**: with `recordingSince` in the middle of the window, "generated" uses `deck_generated` usage events for days before it and succeeded deck calls from that day on (a day is never counted from both), and failure/export figures are 0 before it; empty input → all zeros
- [X] T021 [P] [US2] Write `app/storymotion/__tests__/admin-activity-calls.test.ts`, with the AI and export functions stubbed via `aiRoutes({ store, config, impl: { generateRichStream, generateOneSlide, editRichSlide, interview, exportPptx } })`: for each of the 5 routes and kinds in research R4 (`/api/rich/generate` → `deck`, `/api/rich/slide` → `slide`, `/api/rich/edit-slide` → `edit`, `/api/interview` → `interview`, `/api/rich/export-pptx` → `export`), exactly one `activity_calls` row per request with the right `kind` and outcome: `succeeded` (deck: ≥ 1 slide emitted, with `slide_count`; export: file sent, with `slide_count`; JSON routes: 200), `failed` (thrown error; deck: also 0 slides), `abandoned` (client disconnects mid-request); `duration_ms` follows the injected clock; `user_id` = the signed-in person; `/api/rich/open-pptx` records nothing; when the insert fails (`store.activity.record` stubbed to return false) every route still answers normally; the row holds no prompt or content (columns are exactly those in data-model.md)
- [X] T022 [P] [US2] Write `app/storymotion/__tests__/admin-routes.test.ts` (part 2): seed access, usage and activity-call rows (several kinds) at fixed times (via `h.store` with `h.clock.now` fixed) and assert `GET /api/admin/stats?days=7|30|90` returns `days`, `timeZone`, `dayStarts` and figure values, `previous` and `daily` equal to hand counts; default `days` is 30; `400 invalid_days` for `days=14`; `dev-user` → `403`

### Implementation for User Story 2

- [X] T023 [P] [US2] Create `server/store/activity.cjs` (`createActivity(db)` → `record({ userId, kind, outcome, durationMs, slideCount = 0, at })`, best-effort like `server/store/usage.cjs`: on failure `log.warn("activity_call_failed")` and return `false`; `recordingSince()` → `applied_at` of migration 3 from `schema_migrations`) and expose `store.activity` from `server/store/index.cjs`
- [X] T024 [US2] Record activity calls in `server/routes/ai.cjs`: one helper `track(kind, { user, res })` → `{ slides(n), done(outcome) }` that notes the start time from `config.now()`, marks `abandoned` when `res` closes before finishing, and writes exactly one `store.activity.record` row; use it in all 5 routes per research R4 (`streamRichDeck` counts emitted `slide` events, `streamPptxExport` uses the exported slide count, JSON routes count returned slides; `AbortError`/`ExportAbortError` → `abandoned`); handlers pass `user`; `impl` defaults to the real functions (T021 passes)
- [X] T025 [P] [US2] Implement `server/admin/stats.cjs`: `window()` (local-midnight instants via `Intl.DateTimeFormat(…, { timeZone, year, month, day, hour, minute, second, hourCycle: "h23" })` offset arithmetic, correct across daylight-saving changes) and `figures(current, previous, rows, { recordingSince })` with binary-search bucketing and the per-day cut-over (T020 passes)
- [X] T026 [US2] Add `eventTimes({ from, to })` to `server/store/admin.cjs`: three indexed range queries returning `{ access: [{ at, type, outcome, userId }], usage: [{ at, type, userId }], calls: [{ at, kind, outcome, userId }] }` limited to the types used by research R5; then add `GET /api/admin/stats` to `server/routes/admin.cjs` (validate `days`, build both windows with `config.timeZone` and `config.now()`, one `eventTimes` call spanning both windows, pass `store.activity.recordingSince()`, return per contracts/http-api.md) (T022 passes)
- [X] T027 [P] [US2] Create `app/storymotion/admin/Sparkline.tsx`: inline SVG bars (one per day, height ∝ value, zero days as a 1-px baseline, `null` gaps), `role="img"` with an `aria-label` summarising total and peak, colours from CSS tokens so it works in light and dark themes
- [X] T028 [US2] Create `app/storymotion/admin/Overview.tsx`: period switch 7 / 30 / 90 (default 30, remembered in `sessionStorage` key `sm-admin-days` inside try/catch), a grid of 12 figure cards in three groups (People: active, sign-ins; Presentations: generated, created, exported, deleted, restored; Problems: generations failed, failure rate, AI requests failed, refused sign-ins, denied access) (label, value, change vs previous as `+n` / `−n` / `±0` or a percentage-point change for the failure rate, `Sparkline`), "Days in Europe/Paris" from `timeZone`, loading skeleton and error state; mount it in the Overview tab of `AdminConsole.tsx` and extend the smoke test (the figure cards render for `dev-admin`)

**Checkpoint**: US2 delivered; commit `004-admin US2: …`.

---

## Phase 5: User Story 3 - Per-person activity (Priority: P3)

**Goal**: each profile shows last seen, saved presentations, generations in the period and
recent activity (type, time, outcome only); the list sorts by last seen and presentations.

**Independent Test**: seed events for two people; their profiles match; a deck with a marker
title never appears in any admin response.

### Tests for User Story 3

- [X] T029 [P] [US3] Write `app/storymotion/__tests__/admin-store.test.ts` (part 2): `generatedCount(userId, { from, to, recordingSince })` counts only that person's succeeded `deck` calls in range (and `deck_generated` events for days before `recordingSince`); `recentActivity(userId, 20)` merges access events, usage events and activity calls (as `<kind>_<outcome>`, e.g. `deck_failed`, `export_succeeded`) newest first, at most 20, and each item has exactly the keys `at, type, outcome` (+ `reason` when refused); `lastSeenAt` takes the latest of sign-in, usage and activity calls and is `null` for a person with no activity
- [X] T030 [P] [US3] Write `app/storymotion/__tests__/admin-routes.test.ts` (part 3): `GET /api/admin/people/:id?days=30` returns `generated` and `recent` as seeded; **no-content test (SC-005)**: create a deck for dev-user titled `ZZ-MARKER-4fd1` with slide text `ZZ-MARKER-4fd1`, then call every admin GET route (stats, people, person, actions, access-events) and assert neither the marker nor the deck id appears in any response body

### Implementation for User Story 3

- [X] T031 [US3] Add `generatedCount` and `recentActivity` to `server/store/admin.cjs` (one `UNION ALL` query, `deck_id` and `detail` not selected) and fill `generated`, `days` and `recent` in `GET /api/admin/people/:id` in `server/routes/admin.cjs` (`days` validated like the stats route) (T029, T030 pass)
- [X] T032 [US3] Extend `app/storymotion/admin/PersonPanel.tsx` with an Activity section: last seen, saved presentations, "Generated in the last N days" (follows the Overview period), and the recent list with readable labels (reuse the `LABELS`/`REASONS` maps from `app/storymotion/auth/AccessLogDialog.tsx` by exporting them, plus labels for usage types and each `<kind>_<outcome>` activity call, e.g. "Generation failed", "Exported to PowerPoint"); empty state "No activity yet"

**Checkpoint**: US3 delivered; commit `004-admin US3: …`.

---

## Phase 6: User Story 4 - Admin activity trail (Priority: P3)

**Goal**: admins review every admin change and refused attempt, newest first, filtered by
admin, target and action; entries can't be changed.

**Independent Test**: quickstart step 9 (disable, enable, refused self-demotion → listed
with the right admin, target, action, time, outcome and reason; filters work).

### Tests for User Story 4

- [X] T033 [P] [US4] Write `app/storymotion/__tests__/admin-routes.test.ts` (part 4): after a disable (with a note), an enable, a promote, a demote and a refused self-demotion, `GET /api/admin/actions` returns them newest first as `AdminAction` (action derived per data-model.md, `admin`/`target` as `PersonRef`, `note`, `refusal: "self"` on the refused one); CLI rows show `admin: { label: "CLI (<name>)" }`; old CLI `role_changed` rows without a note map to promote/demote; filters `admin`, `admin=cli`, `target`, `action` combine with AND; `400 invalid_action`; keyset paging with `limit=2` walks all entries via `next` until `null` with no duplicates; non-admin types (`sign_in`, `access_denied`) never appear; `dev-user` → `403`; there is no admin route with method PUT/PATCH/DELETE under `/api/admin/actions`

### Implementation for User Story 4

- [X] T034 [US4] Add `listActions({ admin, target, action, before, limit })` to `server/store/admin.cjs` (types `user_disabled|user_enabled|role_changed`, `actor = 'user:' || ?` or `actor LIKE 'cli:%'`, `json_extract(detail, '$.to')` for promote/demote, `id < before`, `ORDER BY id DESC LIMIT limit + 1` to compute `next`, joined to `users` for both admin and target names)
- [X] T035 [P] [US4] Create `server/admin/present.cjs`: `toAdminAction(row, people)` → `AdminAction` (action mapping, `user:`/`cli:` actor → `PersonRef` or `{ label }`, `Unknown person` when the id no longer resolves, `note` from `detail.note`, `refusal` from `reason`)
- [X] T036 [US4] Add `GET /api/admin/actions` to `server/routes/admin.cjs` (validate `action`, clamp `limit` 1–200 default 50, parse `before` as a positive integer) (T033 passes)
- [X] T037 [US4] Create `app/storymotion/admin/ActivityTrail.tsx`: filters (admin select from people with role admin plus "CLI", target search reusing the people API, action select), a list (time, admin, action as a sentence "Alex Admin disabled Dana Developer", note in quotes, refused entries marked with the reason text), "Load more" via `next`; mount it in the Activity trail tab of `AdminConsole.tsx`; on `PersonPanel` add a "See in activity trail" link that opens the tab filtered to that person; extend the smoke test (a disable then appears in the trail)

**Checkpoint**: US4 delivered; commit `004-admin US4: …`.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T038 [P] Write `app/storymotion/__tests__/admin-perf.test.ts`: seed 100 people and 100,000 events spread over 120 days (access, usage, activity calls of every kind) in an in-memory store, then assert `GET /api/admin/stats?days=90` and `GET /api/admin/people?sort=last_seen` each answer in under 2 s (SC-004); if not, add the missing index in a new migration rather than editing migration 3
- [X] T039 [P] Update `README.md`, `app/storymotion/README.md` and `docs/STATUS.md` (back-office, `STORYMOTION_TIME_ZONE`, CLI `--reason` and the last-admin rule); mark 004-admin in `docs/ROADMAP.md` and record the decisions (trail reuses access_events; every AI request and export recorded in activity_calls)
- [X] T040 Run `npm test`, `npx tsc --noEmit -p .`, `npm run build`; then the quickstart walkthrough against the running app (`npm run api` + `npm run dev`); record results in `specs/004-admin/checklists/quickstart-results.md`
- [X] T041 Constitution review (Principles I–VI and the Complexity Tracking items in plan.md) recorded in `specs/004-admin/checklists/quickstart-results.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → user stories.
- **US1** (Phase 3) is the MVP. It needs only Phase 2.
- **US2** needs only Phase 2 (T001 for the time zone). It is independent of US1.
- **US3** needs US1's `PersonPanel` (T018) and `GET /api/admin/people/:id` (T015).
- **US4** needs US1 (it is what creates trail entries worth showing); its server part
  (T034–T036) can also be built and tested against CLI-made rows alone.
- **Polish** after the stories you ship.

### Within Each Story

Tests first (they fail), then storage → service → routes → UI → smoke test.

### Shared files (sequence these edits)

`server/store/admin.cjs` (T005, T013, T026, T031, T034), `server/routes/admin.cjs` (T015,
T026, T031, T036), `AdminConsole.tsx` (T008, T019, T028, T037), `admin-routes.test.ts`
(T012, T022, T030, T033), smoke test (T010, T019, T028, T037).

### Parallel Opportunities

- Phase 1: T001 ∥ T002.
- Phase 2: T003 ∥ T007 ∥ T008; then T004 → T005 → T006 → T009 → T010.
- US1: T011 ∥ T012; T017 ∥ T018 once the API exists (T015).
- US2: T020 ∥ T021 ∥ T022; T023 ∥ T025 ∥ T027; then T024, T026, T028.
- US3: T029 ∥ T030.
- US4: T035 ∥ T034.
- US2 can run in parallel with US1 (different files except the shared ones listed above).

### Parallel Example: User Story 2

```text
Task: "T020 admin-stats.test.ts"
Task: "T021 admin-activity-calls.test.ts"
Task: "T022 admin-routes.test.ts (part 2)"
# then
Task: "T023 server/store/activity.cjs"
Task: "T025 server/admin/stats.cjs"
Task: "T027 app/storymotion/admin/Sparkline.tsx"
```

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phases 1–2, then Phase 3 (US1).
2. **Stop and validate**: quickstart steps 4–8. Admins can cut and restore access, the CLI is
   no longer needed, and the guards hold.

### Incremental Delivery

1. US1 → US2 (dashboard; starts recording AI requests and exports, so ship it early to build
   history) → US3 → US4, committing after each (`004-admin USn: …`).
2. Polish.
