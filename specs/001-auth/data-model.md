# Data Model: Sign-in and Access Control (001-auth)

Storage: SQLite file `data/storymotion.db` behind the storage interface
(`server/store/`). Times are ISO-8601 UTC strings. IDs are random UUIDs
(`crypto.randomUUID()`).

## users (Person / profile)

| Field | Type | Rules |
|-------|------|-------|
| id | TEXT PK | UUID |
| provider | TEXT | provider id that created it, e.g. `local`, later `entra` |
| subject | TEXT | stable identity from the provider (`local:<accountId>`, later Entra `oid`) |
| email | TEXT | lower-cased; refreshed on sign-in; not unique (identity is `provider+subject`) |
| display_name | TEXT | refreshed on sign-in |
| role | TEXT | `user` \| `admin` (CHECK) |
| status | TEXT | `active` \| `disabled` (CHECK) |
| created_at | TEXT | first sign-in |
| last_sign_in_at | TEXT | updated each sign-in |

- UNIQUE (`provider`, `subject`) — FR-012 matches on stable identity, not email.
- Role set from the provider's `isAdmin` **only at creation**; afterwards changed only by
  the maintenance CLI (later the admin back-office). FR-013, US3-AS2.

**State transitions (status)**: `active → disabled` (CLI `disable`), `disabled → active`
(CLI `enable`). The person's sessions are refused and deleted on their next request, which
is answered with reason `disabled` (FR-022).

## sessions

| Field | Type | Rules |
|-------|------|-------|
| id_hash | TEXT PK | SHA-256 (hex) of the cookie token; raw token never stored |
| user_id | TEXT FK → users.id | ON DELETE CASCADE |
| created_at | TEXT | |
| last_seen_at | TEXT | touched at most once per minute |
| expires_at | TEXT | `created_at + max length` (absolute cap) |
| user_agent | TEXT | truncated to 200 chars, for display in 004 |

**Validity** on each request: row exists ∧ now < `expires_at` ∧
now − `last_seen_at` < idle timeout ∧ user.status = `active`. Otherwise the row is deleted
and the corresponding event recorded (`session_expired` or `access_denied` reason
`disabled`).

**Lifecycle**: created at sign-in → touched per request → ended by sign-out, expiry or
disabling the person. A role change does not end the session; the new role applies from
the next request because the role is read from `users` each time (FR-021).

## access_events (append-only)

| Field | Type | Rules |
|-------|------|-------|
| id | INTEGER PK AUTOINCREMENT | ordering |
| at | TEXT | event time |
| type | TEXT | see below (CHECK) |
| user_id | TEXT NULL | person concerned, if known |
| actor | TEXT NULL | who caused a change: `user:<id>`, `cli:<os user>`, `system` |
| capability | TEXT NULL | route key, e.g. `POST /api/rich/generate` |
| outcome | TEXT | `ok` \| `refused` |
| reason | TEXT NULL | `not_signed_in`, `session_expired`, `disabled`, `forbidden`, `csrf`, `rate_limited`, `unknown_account`, `forbidden_origin` |
| detail | TEXT NULL | small JSON (e.g. `{ "from": "user", "to": "admin" }`); never secrets or deck content |

Event `type` values: `sign_in`, `sign_in_refused`, `sign_out`, `session_expired`,
`access_denied`, `user_created`, `user_disabled`, `user_enabled`, `role_changed`.

No update or delete operation exists in the storage interface for this table (FR-024,
Principle VI). Index on (`at`) and (`user_id`, `at`).

## schema_migrations

| Field | Type |
|-------|------|
| version | INTEGER PK |
| applied_at | TEXT |

Migration 1 creates the three tables above. Migrations run at server start and in the CLI,
inside a transaction, and are tested (Principle V).

## Local test account (configuration, not stored)

`{ id, displayName, email, role }`, from `STORYMOTION_LOCAL_ACCOUNTS` (JSON array) or the
default:

| id | displayName | email | role |
|----|-------------|-------|------|
| `dev-user` | Dana Developer | dana.user@storymotion.local | user |
| `dev-admin` | Alex Admin | alex.admin@storymotion.local | admin |

Maps to identity `{ subject: "local:<id>", displayName, email, isAdmin: role === "admin" }`.

## Browser storage (client, per person — FR-028/029)

| Key | Owner |
|-----|-------|
| `storymotion.richdeck.v1:<userId>` (localStorage) | working deck |
| `storymotion.brief.v1:<userId>` (localStorage) | last brief |
| `current:<userId>` in IndexedDB `storymotion` / `assets` | deck pictures |

Unscoped `storymotion.*` / legacy `storyline.*` values are adopted by the first person to
sign in on that browser, then removed.
