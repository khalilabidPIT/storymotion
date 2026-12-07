---
description: "Task list for 001-auth (Sign-in and Access Control)"
---

# Tasks: Sign-in and Access Control

**Input**: Design documents from `specs/001-auth/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Included. Constitution Principle III requires test-first server logic, and
SC-001/SC-002 require automated coverage of every route.

**Organization**: Tasks are grouped by user story so each story can be implemented and
tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story from spec.md (US1–US6)
- Paths are repository-relative. Server code is CommonJS in `server/`; app code is
  TypeScript/React in `app/storymotion/`; all tests live in `app/storymotion/__tests__/`
  (the `npm test` glob) and run with Node ≥ 22.13 (`nvm use 24.13.0` on this machine).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Configuration, ignore rules and tooling used by every story

- [X] T001 Add `data/` to `.gitignore` (local database directory, research R1)
- [X] T002 [P] Add the `users` script (`node server/cli/users.cjs`) to `package.json`
- [X] T003 [P] Add the new settings to `.env.example`: `STORYMOTION_ENV`, `STORYMOTION_AUTH_PROVIDER`, `STORYMOTION_DATA_DIR`, `STORYMOTION_SESSION_IDLE_MINUTES`, `STORYMOTION_SESSION_MAX_HOURS`, `STORYMOTION_ALLOWED_ORIGINS`, `STORYMOTION_LOCAL_ACCOUNTS`, `STORYMOTION_SIGNIN_RATE_PER_MINUTE` (defaults per research R2/R3/R5/R8 and data-model "Local test account")
- [X] T004 [P] Create the JSON-lines logger `server/log.cjs` (`log.info/warn/error(event, fields)`; drops keys named `token`, `cookie`, `authorization`, `html`, `pptxBase64`) and switch the legacy-setting warning in `server/env.cjs` to `log.warn` (Constitution VI)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Config, storage, sessions, CSRF, auth core and the route table. Every story
depends on these.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests first

- [X] T005 [P] Create the test harness `app/storymotion/__tests__/helpers/auth-harness.ts`: builds `createApp` with an in-memory store and a given config on an ephemeral port; helpers `request(method, path, { body, cookie, headers })`, `signInAs(accountId)` (via the local route once US2 exists, otherwise via `auth.completeSignIn`), and `csrfHeaders` (`X-StoryMotion-Request: 1`, `Origin: http://127.0.0.1:3018`). Can be written now; it only runs once T014 and T017 exist (used from T019 on; T006/T007 do not need it)
- [X] T006 [P] Write `app/storymotion/__tests__/auth-store.test.ts`: migrations create `users`, `sessions`, `access_events`, `schema_migrations` and are idempotent on re-run; `users.createFromIdentity` + `users.findBySubject` are unique on (`provider`, `subject`); the events repository exposes `append` and `listRecent` only (no update or delete); sessions store only hashes; no table has a column named like `password`, `secret` or `hash` other than `sessions.id_hash` (FR-010)
- [X] T007 [P] Write `app/storymotion/__tests__/auth-config.test.ts`: `server/config.cjs` defaults (development, provider `local`, 8 h idle, 7 d max, default allowed origins, `data/` dir); `isProduction` true for `STORYMOTION_ENV=production`, `WEBSITE_SITE_NAME` or `CONTAINER_APP_NAME`; `NODE_ENV=production` alone does NOT make it production (research R5)

### Implementation

- [X] T008 Implement `server/config.cjs` (reads through `server/env.cjs`; exports `loadConfig(env = process.env)` returning `{ env, isProduction, authProvider, dataDir, session: { idleMs, maxMs }, allowedOrigins, localAccounts, signInRatePerMinute }`) so T007 passes
- [X] T009 Implement `server/store/migrations.cjs` (ordered migrations in a transaction, `schema_migrations` bookkeeping; migration 1 = tables, CHECK constraints and indexes from data-model.md)
- [X] T010 Implement `server/store/sqlite.cjs` repositories: `users` (`createFromIdentity`, `findBySubject`, `getById`, `findByEmail`, `list`, `updateOnSignIn`, `setStatus`, `setRole`), `sessions` (`create`, `getByHash`, `touch`, `delete`, `deleteForUser`), `events` (`append`, `listRecent`) so T006 passes
- [X] T011 Implement `server/store/index.cjs` `openStore(config)` (`:memory:` or `<dataDir>/storymotion.db`, creates the directory, sets `PRAGMA journal_mode = WAL` and `PRAGMA busy_timeout = 5000` so the CLI and the server can use the file at the same time, runs migrations; fails fast with "Node ≥ 22.13 is required (node:sqlite)" when `node:sqlite` is unavailable)
- [X] T012 [P] Implement `server/auth/sessions.cjs`: random 32-byte base64url token, SHA-256 hash, cookie parse and serialize (`sm_session`; `HttpOnly; SameSite=Lax; Path=/`, `Secure` when HTTPS), validity check (absolute `expires_at`, idle `last_seen_at`), touch throttled to 1 per minute
- [X] T013 [P] Implement `server/auth/csrf.cjs`: for non-GET requests require `X-StoryMotion-Request: 1` and an `Origin` in `config.allowedOrigins`; `isLoopbackOrigin(origin)` helper
- [X] T014 Implement `server/auth/index.cjs` (provider-independent core): `recordEvent(store, event)` (append + log; throws `AuditUnavailable` on failure), `completeSignIn(identity, ctx)` (find or create profile, refuse disabled, create session, record `sign_in`), `resolveRequest(req)` → `{ user, session } | { reason }` (records `session_expired`, or `access_denied` with reason `disabled`, and deletes the session), `endSession(token)`, and provider loading by `config.authProvider` (`server/auth/providers/<id>.cjs`)
- [X] T015 Implement `server/router.cjs`: route table `{ method, path, access = "user", bodyLimit, handler }`; for each request resolve the session and enforce access and CSRF **before reading the body**; 401 `not_signed_in` / `session_expired` / `disabled`, 403 `forbidden` / `csrf`, 404 unknown path, 503 `audit_unavailable` when an event cannot be recorded; record an `access_denied` event per refusal; pass `{ req, res, user, body }` to handlers; export `routes` for the coverage test
- [X] T016 Move the existing handlers (interview, rich generate/slide/edit-slide, export-pptx, open-pptx and their streaming helpers) unchanged from `server/storymotion-api.cjs` into `server/routes/ai.cjs` as route-table entries with `access: "user"` and the existing body limits (40 MB / 300 MB)
- [X] T017 Implement `server/app.cjs` `createApp({ config, store, provider })` → `{ handler, routes }`, combining `routes/ai.cjs`, `routes/auth.cjs` and `routes/admin.cjs` (empty stubs for now); `GET /api/health` is `public` and returns `{ ok: true }` only
- [X] T018 Slim `server/storymotion-api.cjs` to an entry point: `loadConfig`, `openStore`, load the provider, `createApp`, listen on `127.0.0.1:<port>`; remove the wildcard CORS headers and `OPTIONS` handler; print the `node:sqlite` experimental warning only once; keep the keep-alive block; send the startup message (with the **actual** bound port from `server.address()`) and the `uncaughtException` / `unhandledRejection` handlers through `server/log.cjs` (Constitution VI, U4)

**Checkpoint**: `npm test` passes (existing 127 tests + T006/T007). All AI routes now
require a session, and no one can sign in yet.

---

## Phase 3: User Story 1 - Only signed-in people can use StoryMotion (Priority: P1) 🎯 MVP

**Goal**: Every screen and capability requires sign-in; signed-in people use StoryMotion
exactly as before and see who they are.

**Independent Test**: With the harness, every non-public route returns 401 without a
session and works with one; in the browser, signed-out visitors see only the sign-in
screen.

### Tests for User Story 1 ⚠️ (write first, ensure they fail)

- [X] T019 [P] [US1] Write `app/storymotion/__tests__/auth-routes.test.ts`: iterate the exported route table and assert every non-`public` route returns 401 `not_signed_in` without a cookie (SC-001); the public allow-list is exactly health, providers, local sign-in and sign-out (FR-003); a non-GET request without `X-StoryMotion-Request` or with a foreign `Origin` returns 403 `csrf`; an anonymous request with a large body is refused without the body being read; `/api/health` does not expose the Claude command; no `Access-Control-Allow-Origin` header; `GET /api/auth/me` returns `{ user }` for a signed-in person; the mean time of 50 `GET /api/auth/me` calls stays under 20 ms (generous bound for the < 5 ms auth-overhead goal)
- [X] T020 [P] [US1] Extend `app/storymotion/__tests__/persistence.test.ts`: with `setPersistenceOwner("u1")` keys are `storymotion.richdeck.v1:u1` / `storymotion.brief.v1:u1`; unscoped and legacy `storyline.*` decks are adopted by the first owner and removed (FR-028); a second owner does not see the first owner's deck, and the first sees it again (FR-029)
- [X] T021 [P] [US1] Extend `app/storymotion/__tests__/smoke-harness.tsx` and `smoke.test.ts`: `AuthGate` accepts an optional `initialState` (`"signedOut"` or `{ user }`) so the static render can show the sign-in screen when signed out, the app when given a user, and the app with the sign-in overlay on top when given `{ user, expired: true }`

### Implementation for User Story 1

- [X] T022 [US1] Add `GET /api/auth/me` (access `user`) to `server/routes/auth.cjs`, returning `{ user: { id, displayName, email, role } }`
- [X] T023 [P] [US1] Create `app/storymotion/auth/api.ts`: `apiFetch(url, init)` adds `X-StoryMotion-Request: 1` and `credentials: "same-origin"`; on 401 dispatches `window` event `storymotion:signed-out` with the reason; exports `getMe()` and the `User` type
- [X] T024 [US1] Replace the direct `fetch("/api/...")` calls in `app/storymotion/rich/client.ts` and `app/storymotion/ai/interview.ts` with `apiFetch` (streaming responses unchanged)
- [X] T025 [US1] Add per-person scoping to `app/storymotion/persistence.ts`: `setPersistenceOwner(userId)` must be called before load/save; scoped localStorage keys and IndexedDB key `current:<userId>`; adopt unscoped `storymotion.*` and legacy `storyline.*` values (and the legacy IndexedDB) for the first owner, then remove them (data-model "Browser storage")
- [X] T026 [US1] Create `app/storymotion/auth/AuthGate.tsx`: calls `getMe()` (or uses `initialState`); shows a loading state, then `SignInScreen` (signed out) or calls `setPersistenceOwner(user.id)` and renders children with a user context. On `storymotion:signed-out` it keeps the app mounted (so the current screen and any running generation survive) and shows `SignInScreen` as an **overlay** with the reason message; if the same person signs back in the overlay closes, if a different person signs in the page reloads (FR-004, FR-029, US5-AS2, edge case "session expires while generating"); wrap `StoryMotionApp` in `app/main.tsx`
- [X] T027 [P] [US1] Create `app/storymotion/auth/UserMenu.tsx` (display name, role badge) and render it in the header of `app/storymotion/HomeView.tsx` and `app/storymotion/RichEditor.tsx` (FR-005)
- [X] T028 [US1] Create a minimal `app/storymotion/auth/SignInScreen.tsx` shell (StoryMotion logo, title, provider area filled in by US2) styled in `app/storymotion/editor.css`

**Checkpoint**: Signed-out access is refused everywhere and the gate works. Sign-in is
possible through the test harness only until US2.

---

## Phase 4: User Story 2 - Developers sign in locally as a test account (Priority: P1)

**Goal**: A password-less local test-account picker that cannot run in production.

**Independent Test**: In development, sign in as Dana (user) and Alex (admin) from the
sign-in screen; with `STORYMOTION_ENV=production` the server refuses to start.

### Tests for User Story 2 ⚠️

- [X] T029 [P] [US2] Write `app/storymotion/__tests__/auth-local.test.ts`: `GET /api/auth/providers` lists the default two accounts (no secrets); `POST /api/auth/local/sign-in` sets `sm_session` with `HttpOnly` and `SameSite=Lax`; unknown account → 400 `unknown_account` + `sign_in_refused` event; non-loopback `Origin` (even if in `STORYMOTION_ALLOWED_ORIGINS`) → 403; the 11th attempt in a minute → 429 with `Retry-After`; `STORYMOTION_LOCAL_ACCOUNTS` overrides the defaults, and an account removed from it can no longer sign in (400 `unknown_account`) while its profile remains
- [X] T030 [P] [US2] Write `app/storymotion/__tests__/auth-startup.test.ts`: starting `server/storymotion-api.cjs` as a child process (with `STORYMOTION_API_PORT=0` and a temporary `STORYMOTION_DATA_DIR`; the port is read from the JSON startup log line) with `STORYMOTION_ENV=production` (and separately with `CONTAINER_APP_NAME=x`) exits non-zero with a message naming the local provider; production with an unknown or empty provider exits non-zero; development starts and answers `/api/health` (FR-009, SC-004)

### Implementation for User Story 2

- [X] T031 [P] [US2] Implement `server/auth/providers/local.cjs` per [contracts/identity-provider.md](contracts/identity-provider.md): `validate(config)` throws in production; `describe()` returns the accounts; `signIn({ body, origin })` returns `{ subject: "local:<id>", displayName, email, isAdmin }` or throws `AuthError("unknown_account" | "forbidden_origin")`
- [X] T032 [P] [US2] Implement `server/auth/rate-limit.cjs` (fixed one-minute window per client address and provider, `config.signInRatePerMinute`, returns the retry delay)
- [X] T033 [US2] Add `GET /api/auth/providers` and `POST /api/auth/local/sign-in` (both `public`) to `server/routes/auth.cjs`, using the rate limiter, `provider.signIn` and `auth.completeSignIn`; set the cookie; record `sign_in_refused` on every refusal
- [X] T034 [US2] Call `provider.validate(config)` and refuse a missing provider in production in `server/storymotion-api.cjs` before listening (exit code 1, clear message)
- [X] T035 [US2] Complete `app/storymotion/auth/SignInScreen.tsx`: fetch providers; for `kind: "picker"` show one button per account (display name, email, role badge); sign in, then hand the user to `AuthGate`; show refusal messages (disabled, rate limited, unknown account); mark the screen "Local development sign-in"

**Checkpoint (MVP)**: US1 + US2 make StoryMotion usable end to end with sign-in.

---

## Phase 5: User Story 3 - People get a profile on first sign-in (Priority: P2)

**Goal**: One durable profile per person, matched on the provider's stable identity.

**Independent Test**: First sign-in creates a profile; a second sign-in reuses it,
updates last sign-in, refreshes name/email and keeps the role.

### Tests for User Story 3 ⚠️

- [X] T036 [P] [US3] Add profile tests to `app/storymotion/__tests__/auth-local.test.ts`: first sign-in creates `{ role from isAdmin, status: "active", created_at, last_sign_in_at }` and a `user_created` event; second sign-in returns the same id with a newer `last_sign_in_at`; a changed display name/email for the same `subject` updates the profile; a role changed by the CLI is not reset by the provider's `isAdmin` on the next sign-in; a new `subject` with an existing email creates a separate profile

### Implementation for User Story 3

- [X] T037 [US3] Implement the profile rules in `server/auth/index.cjs` `completeSignIn` and `server/store/sqlite.cjs` `updateOnSignIn` (refresh `display_name`/`email` and `last_sign_in_at`; role only at creation; record `user_created` on creation)

**Checkpoint**: Profiles are stable and ready for 002-workspace ownership.

---

## Phase 6: User Story 4 - Admin-only capabilities are enforced (Priority: P2)

**Goal**: Server-side admin enforcement, proven with one admin-only capability.

**Independent Test**: As Dana, the access-events route returns 403 and is recorded; as
Alex, it lists recent events newest first; Dana sees no admin control.

### Tests for User Story 4 ⚠️

- [X] T038 [P] [US4] Write `app/storymotion/__tests__/auth-admin.test.ts`: every `admin` route in the table returns 403 `forbidden` for a `user` and records `access_denied` (SC-002); `GET /api/admin/access-events` for an admin returns events newest first with `user` details, `limit` clamped to 1–500 (default 100)

### Implementation for User Story 4

- [X] T039 [US4] Implement `GET /api/admin/access-events` (`admin`) in `server/routes/admin.cjs` per [contracts/http-api.md](contracts/http-api.md)
- [X] T040 [P] [US4] Create `app/storymotion/auth/AccessLogDialog.tsx` (table: time, person, event, capability, outcome, reason) and an "Access log" entry in `app/storymotion/auth/UserMenu.tsx` shown only when `user.role === "admin"` (FR-016)

**Checkpoint**: Admin enforcement is visible and tested.

---

## Phase 7: User Story 5 - Sign out, session expiry and disabled people (Priority: P2)

**Goal**: Sessions end on sign-out, inactivity, maximum length or disabling; a developer
CLI disables people and changes roles.

**Independent Test**: Sign out and reuse the old cookie (401); expire with a short idle
limit (401 `session_expired`); disable via the CLI (next request 401 `disabled`, sign-in
refused).

### Tests for User Story 5 ⚠️

- [X] T041 [P] [US5] Write `app/storymotion/__tests__/auth-sessions.test.ts`: sign-out returns 204, clears the cookie and makes the old token 401 (FR-019); idle and absolute expiry (with an injectable clock in the config) → 401 `session_expired` + one event; a disabled person is refused at sign-in (403 `disabled`) and their existing session gets 401 `disabled` and is deleted (FR-022); a role change applies on the next request without a new sign-in (FR-021)
- [X] T042 [P] [US5] Write `app/storymotion/__tests__/auth-cli.test.ts`: run `server/cli/users.cjs` against a temp `STORYMOTION_DATA_DIR`: `list`, `disable`, `enable`, `role` (idempotent, actor `cli:<user>` recorded; on disable, sessions are kept so the server's next check answers `disabled` and ends them), ambiguous email refused, usage error exit code 2, and `disable` succeeds while a server process holds the same database open, per [contracts/cli.md](contracts/cli.md)

### Implementation for User Story 5

- [X] T043 [US5] Add `POST /api/auth/sign-out` (`public`, always 204, clears the cookie, records `sign_out` when a session existed) to `server/routes/auth.cjs`; add an injectable `now()` to `server/config.cjs` for expiry tests
- [X] T044 [US5] Implement `server/cli/users.cjs` (`list`, `disable`, `enable`, `role`, `events`) using `openStore` and `auth.recordEvent`
- [X] T045 [US5] Add "Sign out" to `app/storymotion/auth/UserMenu.tsx` (POST sign-out, then `location.reload()`), and expiry/disabled messages in the sign-in overlay of `app/storymotion/auth/AuthGate.tsx` (signed-out event reasons)

**Checkpoint**: All session lifecycle rules hold, and people can be disabled without a UI.

---

## Phase 8: User Story 6 - Access events are recorded (Priority: P3)

**Goal**: Exactly one event per access-related action, with no secrets, and record-or-refuse.

**Independent Test**: Perform each event type and inspect `npm run users -- events`.

### Tests for User Story 6 ⚠️

- [X] T046 [P] [US6] Write `app/storymotion/__tests__/auth-events.test.ts`: each of `sign_in`, `sign_in_refused`, `sign_out`, `session_expired`, `access_denied`, `user_created`, `user_disabled`, `user_enabled`, `role_changed` produces exactly one event (SC-006); no stored event or log line contains the session token, cookie or request body; when `events.append` throws, a protected route returns 503 `audit_unavailable` and the handler does not run (FR-026)

### Implementation for User Story 6

- [X] T047 [US6] Close any gaps found by T046 in `server/auth/index.cjs` and `server/router.cjs` (single place that records each event type; mirror each event to `server/log.cjs` without secrets)

**Checkpoint**: The access log is complete and ready for the admin back-office (004).

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T048 [P] Document sign-in in `README.md` and `app/storymotion/README.md`: test accounts, `npm run users`, the new settings, Node ≥ 22.13, no tunnel sign-in
- [X] T049 [P] Update `docs/ROADMAP.md` (001-auth status) and the "Current state" notes in `docs/STATUS.md`
- [X] T050 Run `npm test`, `npx tsc --noEmit -p .` and `npm run build` with Node 24; all must pass
- [X] T051 Run the manual scenarios in [quickstart.md](quickstart.md) and record the results in `specs/001-auth/checklists/quickstart-results.md`
- [X] T052 Review against the constitution (Principles I–VI) and confirm no provider-specific code outside `server/auth/providers/` (SC-009)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none
- **Foundational (Phase 2)**: after Setup; BLOCKS all stories
- **US1 (Phase 3)** and **US2 (Phase 4)**: after Foundational; US2's `SignInScreen` completes the shell from T028, so do US1 → US2 (both are needed for the MVP)
- **US3, US4, US5 (Phases 5–7)**: after US2 (they sign in through the local route); independent of each other
- **US6 (Phase 8)**: after US2–US5 (it checks every event type)
- **Polish (Phase 9)**: after all stories

### Within Each Story

- Tests first (must fail), then server modules, then routes, then UI
- T014 depends on T010–T013; T015 on T014; T016–T018 on T015
- T025 before T026 (the gate sets the persistence owner)

### Parallel Opportunities

- Phase 1: T002, T003, T004
- Phase 2: T005, T006, T007 (tests); T012, T013 (after T008)
- US1: T019, T020, T021 (tests); T023, T027
- US2: T029, T030 (tests); T031, T032
- After US2: Phases 5, 6 and 7 can proceed in parallel
- Polish: T048, T049

---

## Parallel Example: User Story 2

```text
Task: "Write auth-local.test.ts (providers, sign-in cookie, unknown account, loopback, rate limit)"
Task: "Write auth-startup.test.ts (production refusal)"
# then
Task: "Implement server/auth/providers/local.cjs"
Task: "Implement server/auth/rate-limit.cjs"
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Phase 1 Setup → Phase 2 Foundational (`npm test` green)
2. Phase 3 US1 → Phase 4 US2
3. **STOP and VALIDATE**: quickstart scenarios 1–5 and 11
4. Commit; this alone makes StoryMotion sign-in protected

### Incremental Delivery

1. MVP (US1 + US2)
2. US3 profiles → US4 admin enforcement → US5 sessions and CLI (any order)
3. US6 event completeness
4. Polish; then 002-workspace can start

---

## Notes

- Commit after each phase (or logical group) on branch `001-auth`
- Never weaken a failing access test to make it pass; fix the code
- Existing behaviour of the AI routes must not change for signed-in people (SC-008)
