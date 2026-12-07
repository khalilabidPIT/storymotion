# Research: Admin back-office (004-admin)

Decisions taken while planning. Each one: **Decision**, **Rationale**, **Alternatives considered**.
Code references are to the state of `main` at 61fc9cf (001-auth + 002-workspace).

## R1 — The admin activity trail reuses `access_events`

**Decision**: Admin changes are written to the existing append-only `access_events` table,
using the types it already allows: `user_disabled`, `user_enabled`, `role_changed`.
`actor` holds the acting admin as `user:<id>` (the CLI already writes `cli:<os user>`;
sign-in writes `system`). `outcome` is `ok` or `refused`; `reason` holds the refusal code
(`self`, `last_admin`, `forbidden`); `detail` (JSON) holds `{ from, to, note }`, where `note` is the
admin's written reason. The trail view is `access_events` filtered to those three types.

**Rationale**: The table is already append-only (triggers), already record-or-refuse
(`auth.recordEvent` throws `AuditUnavailable`, so the change is never applied unrecorded:
FR-016), and the CLI already writes there, which gives FR-019 for free. No CHECK constraint
change is needed, so no table rebuild.

**Alternatives considered**: A new `admin_actions` table — duplicates the audit trail,
splits CLI and UI history, and needs a migration of past CLI rows. Putting the note in
`reason` — mixes the admin's words with machine refusal codes the UI translates.

## R2 — One people-admin service, used by the routes and by the CLI

**Decision**: `server/admin/people.cjs` exposes `changeStatus` and `changeRole`. Each call
runs in one `BEGIN IMMEDIATE` transaction: read the target, apply the rules, write the
change, record the event. Rules, in order:
1. reason required when the actor is an admin and the change is disable or demote
   (`400 reason_required`, not recorded — nothing was attempted);
2. (admin actors) the actor is re-read inside the transaction; unless they are still an
   active admin → refused, recorded, reason `forbidden` (`403`) — closes the gap between the
   router's role check and the write;
3. target already in the requested state → `200 { unchanged: true }`, not recorded;
4. actor is the target and the change is disable or demote → refused, recorded, reason `self`;
5. change is disable or demote of an active admin and no **other** active admin exists →
   refused, recorded, reason `last_admin`;
6. otherwise apply and record `ok`.
Refusals: roll the transaction back, then record the refused event (record-or-refuse), then
throw. The CLI (`server/cli/users.cjs`) switches to this service with actor `cli:<user>`,
gains an optional `--reason "<text>"`, and is bound by rule 5 (not 1, 2 or 4).

**Rationale**: SQLite allows one writer at a time, so `BEGIN IMMEDIATE` makes "count the
other active admins, then demote" atomic: two admins demoting each other at the same moment
are serialised and the second is refused (SC-006). One service means the safety rules can't
drift between the UI and the CLI.

**Alternatives considered**: Checking in the route handler, outside a transaction — racy.
A database trigger enforcing "≥ 1 active admin" — it would also block the CLI's recovery
path in unusual states, and its errors are hard to turn into clear messages.

## R3 — Disabling: sessions refused at once, deleted on the next request

**Decision**: Disabling sets `status = 'disabled'` and does not delete sessions in the same
transaction. `auth.resolveRequest` already reads status on every request, refuses a
disabled person with `401 disabled`, and deletes all of their sessions (`deleteForUser`).

**Rationale**: The session is unusable from the moment of the change (FR-007, SC-001), and
the person sees "Your access is disabled" instead of a confusing "signed out". This is the
same behaviour the 001 CLI chose on purpose.

**Alternatives considered**: Deleting sessions immediately — the person's next request
would read as `not_signed_in`, and the sign-in screen would not explain why.

## R4 — Every AI request and export gets an append-only `activity_calls` row

**Decision**: Migration 3 adds `activity_calls (id, at, user_id, kind, outcome, duration_ms,
slide_count)` with `kind IN ('deck','slide','edit','interview','export')`,
`outcome IN ('succeeded','failed','abandoned')` and append-only triggers. One shared helper
in `server/routes/ai.cjs` wraps the five routes and writes one row when each request ends:

| Route | kind | succeeded | failed | abandoned |
|---|---|---|---|---|
| `POST /api/rich/generate` (stream) | `deck` | resolved with ≥ 1 `slide` event | other error, or 0 slides | `AbortError` / browser went away |
| `POST /api/rich/export-pptx` (stream) | `export` | `file` event sent | other error | `ExportAbortError` / browser went away |
| `POST /api/rich/slide` | `slide` | 200 sent | thrown error | connection closed before the reply |
| `POST /api/rich/edit-slide` | `edit` | 200 sent | thrown error | connection closed before the reply |
| `POST /api/interview` | `interview` | 200 sent | thrown error | connection closed before the reply |

`slide_count` = slides emitted (deck), slides exported (export), slides returned (slide/edit),
0 (interview). Recording is best-effort like `usage_events`: a logged warning, and it never
blocks or fails the request (FR-014a). `POST /api/rich/open-pptx` has no AI call and is not
recorded.

**Rationale**: Constitution VI requires LLM usage **and failures**, and deck **export**, to
emit usage events. One table with a `kind` column covers all of them with a single migration
and a single helper. `usage_events.type` has a CHECK list, so adding types there would mean
rebuilding an append-only table full of 002 history.

**Alternatives considered**: A `usage_events` table rebuild — the riskiest kind of migration,
for no gain. Whole-deck generation only — leaves single-slide, edit and interview calls
unrecorded, which goes against Principle VI (found by /speckit-analyze, C1). Logging the
export gap as a deviation instead of recording it — rejected (C2): recording costs one row
per export.

## R5 — Figures: which events count

| Dashboard figure (FR-012) | Source |
|---|---|
| Active people | distinct `user_id` with a successful `sign_in` (access_events), any `usage_events` row, or any `activity_calls` row in the window |
| Sign-ins | `access_events` `sign_in`, outcome `ok` |
| Presentations generated | `activity_calls` `kind = deck`, `succeeded`. For days before migration 3's `applied_at` (in `schema_migrations`), `usage_events` `deck_generated` instead — the cut-over is per day, so no day mixes both sources |
| Generations failed | `activity_calls` `kind = deck`, `failed` |
| Generation failure rate | `kind = deck`: `failed` ÷ (`succeeded` + `failed`); abandoned excluded; `null` ("—") when the denominator is 0 |
| AI requests failed (all kinds) | `activity_calls` `kind IN (deck, slide, edit, interview)`, `failed` |
| Presentations created | `usage_events` `deck_created` + `deck_imported` + `deck_duplicated` |
| Presentations exported | `activity_calls` `kind = export`, `succeeded` |
| Presentations deleted | `usage_events` `deck_deleted` |
| Presentations restored | `usage_events` `deck_restored` + `version_restored` |
| Refused sign-ins | `access_events` `sign_in_refused` |
| Denied-access attempts | `access_events` `access_denied` (all reasons) |

Per person (FR-013): **last seen** = latest of `users.last_sign_in_at`, their latest
`usage_events.at` and their latest `activity_calls.at`; **saved presentations** =
their `decks` rows with `deleted_at IS NULL` (count only — `title` and `content` are never
selected); **generated** = their successful `deck` calls in the window (same cut-over rule).

**Rationale**: Every figure maps to existing rows (FR-014); naming the source per figure is
what makes SC-003 (exact match against seeded data) testable.

## R6 — Time zone and day buckets

**Decision**: New setting `STORYMOTION_TIME_ZONE` (default `Europe/Paris`), validated at
start with `Intl.DateTimeFormat(undefined, { timeZone })`; an invalid zone stops start-up
with a clear message. A window of N days = today plus the N−1 previous calendar days in that
zone; the previous window is the N days before it. The server computes the UTC instant of
each local midnight (handles daylight-saving changes, so a day may be 23 or 25 hours),
selects `(at, type, …)` rows for both windows with indexed range queries on `at`, and
buckets them in JavaScript by binary search over the day boundaries. Stored times stay UTC
ISO strings.

**Rationale**: SQLite has no time-zone database, so grouping by `substr(at, 1, 10)` would
bucket in UTC — wrong for Paris near midnight. 100,000 rows bucketed in memory takes tens of
milliseconds, well within SC-004.

**Alternatives considered**: Storing a local-day column at write time — breaks if the zone
setting changes and needs a migration of existing rows. Bucketing in the browser — admins
could see different numbers (rejected in clarification Q3).

## R7 — Indexes for the new queries

**Decision**: Migration 3 adds `access_events (type, at)` (dashboard counts and the trail
filter), `usage_events (user_id, at)` (per-person activity, last seen) and
`activity_calls (kind, at)`, `activity_calls (user_id, at)`. `access_events (user_id, at)`
and `usage_events (type, at)` already exist.

**Rationale**: Keeps the dashboard and people list within SC-004 at 100k events; proven by a
seeded timing test.

## R8 — People list built in one query

**Decision**: `store.admin.listPeople({ q, role, status, sort, page, pageSize })` runs one
SQL query over `users` with correlated sub-selects for saved-deck count and last-seen.
Search is case-insensitive partial match on `display_name` and `email` (`LIKE` with `%`/`_`
escaped). Sort: `name` (default), `last_seen` (desc, "never" last), `presentations` (desc);
ties broken by `id`. Page size 50, `page` 1-based; the response includes `total`.

**Rationale**: Tens to hundreds of people locally; offset paging is simple and fine at this
size. The repository keeps SQL out of routes (Principle II).

## R9 — No presentation content leaves the admin API

**Decision**: Admin repository queries never select `decks.title`, `decks.content`,
`deck_versions.*` or `deck_assets.*`, and admin responses never include `deck_id`. Recent
activity per person returns `{ at, type, outcome, reason? }` only. A test seeds a deck with a
unique marker title and asserts that the marker appears in no admin response (SC-005).

**Rationale**: FR-003 — admins see that work happened, never what it was.

## R10 — Back-office UI: one more app mode, no router, no chart library

**Decision**: `StoryMotionApp` gains a mode `"admin"` that renders `admin/AdminConsole.tsx`
with three tabs: **Overview** (the dashboard), **People** (list → profile with actions), and
**Activity trail**. Admins enter from a "Back-office" button in `UserMenu` (the existing
"Access log" button stays); people without the admin role never see it. Trends are small
inline SVG bar sparklines drawn by a ~40-line component. Confirmation dialogs reuse the
existing dialog styles, and the reason field is required for disable and demote. If an
admin call returns `403 forbidden` or `401`, the console closes and the normal screen shows.

**Rationale**: The app already switches screens with a `mode` state (`home`, `dashboard`,
`wizard`, `editor`), so this keeps the same pattern. No dependency is needed for a few bar
sparklines (Principle IV).

**Alternatives considered**: A separate admin SPA or URL routing — more build and auth
surface for no user benefit. A chart library — not justified for sparklines.

## R11 — Trail and activity paging

**Decision**: The trail uses keyset paging: `before=<event id>`, `limit` 1–200 (default 50),
newest first, with filters `admin` (actor id, or `cli` for every CLI change), `target`
(person id) and `action` (`disable`, `enable`, `promote`, `demote`). The action filter maps
to type and detail: `promote` = `role_changed` with `detail.to = 'admin'` (via
`json_extract`). Each entry returns admin and target as `{ id, displayName, email }` when
they are known, or a label (`CLI (<user>)`, `Unknown person`).

**Rationale**: Event ids increase over time, so "newest first" paging stays stable while new
entries arrive.
