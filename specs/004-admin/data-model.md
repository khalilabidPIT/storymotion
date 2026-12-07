# Data model: Admin back-office (004-admin)

Builds on the 001 tables (`users`, `sessions`, `access_events`) and the 002 tables (`decks`,
`deck_versions`, `deck_assets`, `usage_events`). All times are UTC ISO-8601 strings; days
are computed in the configured product time zone (research R6).

## Migration 3 — "admin back-office: activity calls, statistics indexes"

```sql
CREATE TABLE activity_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,                 -- when the request ended
  user_id TEXT,                     -- no FK: history outlives people, like usage_events
  kind TEXT NOT NULL CHECK (kind IN ('deck', 'slide', 'edit', 'interview', 'export')),
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'abandoned')),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  slide_count INTEGER NOT NULL DEFAULT 0 CHECK (slide_count >= 0)
);
CREATE INDEX activity_calls_kind_at ON activity_calls (kind, at);
CREATE INDEX activity_calls_user_at ON activity_calls (user_id, at);
CREATE TRIGGER activity_calls_no_update BEFORE UPDATE ON activity_calls
  BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;
CREATE TRIGGER activity_calls_no_delete BEFORE DELETE ON activity_calls
  BEGIN SELECT RAISE(ABORT, 'activity_calls is append-only'); END;

CREATE INDEX access_events_type_at ON access_events (type, at);
CREATE INDEX usage_events_user_at ON usage_events (user_id, at);
```

The migration only adds things: existing rows are untouched. A test runs it on a database
holding 001 and 002 data and checks that every earlier row and trigger survives
(Constitution V).

## Entities

### Person (existing `users`)

This feature changes only `role` (`user` ↔ `admin`) and `status` (`active` ↔ `disabled`),
and only through the people-admin service (research R2). Fields derived for admin views:

| Field | Derivation |
|---|---|
| `firstSignInAt` | `users.created_at` |
| `lastSignInAt` | `users.last_sign_in_at` |
| `lastSeenAt` | max(`last_sign_in_at`, latest `usage_events.at`, latest `activity_calls.at`) for the person; `null` → shown as "never" |
| `presentations` | count of `decks` with `owner_id = id AND deleted_at IS NULL` |
| `generated` (window) | count of the person's `activity_calls` `kind = deck`, `succeeded` in the window; for days before migration 3, `usage_events` `deck_generated` (research R5) |

**Transitions**

```text
status:  active ──disable (reason required for admins)──▶ disabled
         disabled ──enable (reason optional)──▶ active
role:    user ──promote (reason optional)──▶ admin
         admin ──demote (reason required for admins)──▶ user
```

Guards (checked inside one write transaction):
- an admin actor who is no longer an active admin (demoted or disabled a moment earlier) →
  refused `forbidden`;
- an admin actor may not disable or demote themselves → refused `self`;
- disabling or demoting an **active admin** when no other active admin exists → refused
  `last_admin` (applies to admins and to the CLI);
- a request for the state the person is already in → `unchanged`, nothing recorded.

Invariant: at all times, if at least one active admin existed before an action, at least
one exists after it (SC-006).

### Admin action record (existing `access_events`, subset)

| Column | Value for admin actions |
|---|---|
| `type` | `user_disabled` · `user_enabled` · `role_changed` |
| `user_id` | target person |
| `actor` | `user:<admin id>` (back-office) · `cli:<os user>` (maintenance CLI) |
| `outcome` | `ok` · `refused` |
| `reason` | refusal code: `self` · `last_admin` · `forbidden` (null when `ok`) |
| `detail` | JSON `{ "from": "...", "to": "...", "note": "<admin's reason>" }`; `note` ≤ 500 characters, trimmed, omitted when empty |
| `capability` | the route key (e.g. `POST /api/admin/people/:id/status`), or null for the CLI |

Derived **action** (for display and filtering): `disable` = `user_disabled`; `enable` =
`user_enabled`; `promote` = `role_changed` with `detail.to = 'admin'`; `demote` =
`role_changed` with `detail.to = 'user'`. Old CLI `role_changed` rows already carry
`{from, to}`, so they map without a migration.

Append-only: enforced by the 001 triggers. No admin route updates or deletes rows.

### Activity call (new `activity_calls`)

One row per AI request or PowerPoint export, written when the request ends (research R4):
`kind` = `deck` (whole-presentation generation), `slide` (one slide generated), `edit` (slide
edited by instruction), `interview` (wizard intake) or `export` (PowerPoint export); outcome
`succeeded`, `failed` or `abandoned` (the browser went away). It holds no prompt, source
material or content. Writing it is best-effort: a failure is logged and never affects the
request.

**History cut-over**: `schema_migrations.applied_at` for version 3 marks when recording
began. Figures for days before that date use `usage_events` `deck_generated` for
"presentations generated"; failure and export figures are 0 for those days.

### Usage event (existing `usage_events`)

Read-only here. Types used by statistics: `deck_created`, `deck_imported`,
`deck_duplicated`, `deck_generated`, `deck_deleted`, `deck_restored`, `version_restored`
(`deck_purged` is shown in per-person activity but not on the dashboard).

### Statistics window (computed, not stored)

```ts
type Window = { days: 7 | 30 | 90; timeZone: string; start: string; end: string;
                dayStarts: string[] /* UTC instants of each local midnight, length = days */ };
```

`end` = the next local midnight after now; `start` = `end` minus `days` local days. The
previous window ends where the current one starts. Daylight-saving days are 23 or 25 hours
long.

## Validation rules

| Input | Rule | Error |
|---|---|---|
| `days` | one of 7, 30, 90 (default 30) | `400 invalid_days` |
| `status` | `active` or `disabled` | `400 invalid_status` |
| `role` | `user` or `admin` | `400 invalid_role` |
| `reason` (note) | string, trimmed, ≤ 500 characters; required for disable and demote by an admin | `400 reason_required` / `400 reason_too_long` |
| people `q` | ≤ 100 characters; `%`, `_` and `\` escaped | `400 invalid_query` |
| people `sort` | `name` · `last_seen` · `presentations` | `400 invalid_sort` |
| `page` | integer ≥ 1 | falls back to 1 |
| trail `limit` | 1–200, default 50 | clamped |
| trail `action` | `disable` · `enable` · `promote` · `demote` | `400 invalid_action` |
| `STORYMOTION_TIME_ZONE` | a valid IANA zone name | start-up error |
