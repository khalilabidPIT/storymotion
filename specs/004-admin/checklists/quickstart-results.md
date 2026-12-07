# Quickstart results and constitution review: 004-admin

**Date**: 2026-11-12 · **Branch**: `004-admin` · Node 24.13.0, Windows 11

## Automated (T040)

| Check | Result |
|---|---|
| `npm test` | 313 / 313 pass (admin-store, admin-stats, admin-people, admin-routes, admin-activity-calls, admin-perf, smoke and every earlier suite) |
| `npx tsc --noEmit -p .` | clean |
| `npm run build` | builds |
| SC-004 timing (`admin-perf.test.ts`) | 100 people + 100,000 events: stats (90 days), people (last seen / presentations) and actions each answer well under 2 s (whole test, seeding included, ≈ 1.7 s) |

## Manual walkthrough (T040)

Driven in a headless browser (the project's Chromium via puppeteer-core) against `npm run api`
(3019) and `npm run dev` (3018), using the developer database `data/storymotion.db` (migration 3
applied on start; 001 and 002 data kept).

| Step | Result |
|---|---|
| 1 Hidden from users | PASS: no Back-office button for Dana; `GET /api/admin/stats` → `403 forbidden` |
| 2 Dashboard | PASS: 12 figures in three groups, "Days in Europe/Paris", period switch 7/30/90 |
| 3 Failed generation / export | PARTIAL: a failed export was recorded live and did not count as an AI failure. Failed, cancelled and successful deck/slide/edit/interview calls are covered by `admin-activity-calls.test.ts` with stubbed AI; a real Claude failure was not forced |
| 4 People | PASS: search "dana" → one row; profile shows last seen, saved presentations, generated in the period, recent activity (types and times only) |
| 5 Disable | PASS: confirm stays disabled until a reason is typed; Dana is signed out at her next action; signing in again is refused with "Your access to StoryMotion is disabled". **Gap (from 001)**: the sign-in overlay that appears at her next action shows no reason. A thumbnail `<img>` request gets the first `401 disabled` and clears the cookie, so the app's own request only sees "not signed in". The reason appears as soon as she tries to sign in |
| 6 Re-enable | PASS: no reason needed; Dana signs in and her 4 presentations are listed |
| 7 Role | PASS: promoted Dana sees Back-office after a reload; demote needs a reason; then admin calls → 403 |
| 8 Guards | PASS: on Alex's own profile Disable / Remove admin role are disabled, with an explanation; API self-demote → `409 self`; CLI `role alex… user` with Alex the only admin → "Refused: StoryMotion needs at least one active admin." |
| 9 Trail | PASS: disable (with its reason), enable, promote, demote and the refused self-demotion listed newest first; target + action filter returns only matching entries |

The developer database was left as found: Dana is an active user and Alex the only admin.
The walkthrough's trail entries and activity rows remain (the tables are append-only by design).

## Constitution review (T041)

| Principle | Evidence |
|---|---|
| I. Secure by default | All 6 new routes are `access: "admin"`; `auth-admin.test.ts` now fills path parameters so every admin route, the new ones included, is proven to refuse a `user` (403, recorded). The people service re-checks the actor inside the write (`forbidden`). The self and last-admin rules are enforced on the server and tested over HTTP. The UI hiding buttons is not relied on |
| II. Pluggable boundaries | SQL only in `server/store/admin.cjs` and `activity.cjs`; rules in `server/admin/` call the storage interface only; no Azure or Entra dependency |
| III. Test-first | Tests written before each implementation step: guards, refusals recorded, rollback on audit failure, CLI path, sequential race (SC-006), exact figures incl. both daylight-saving days (SC-003), cut-over, no-content marker over every admin GET (SC-005), migration 3 on 001+002 data, timing (SC-004) |
| IV. Lean stack | No new dependencies; sparklines are inline SVG; time zones via `Intl` |
| V. User work never lost | Disable and role changes leave decks, versions and assets byte-identical (tested). Activity-call recording is best-effort: a failed insert never changes a reply (tested). Migration 3 only adds tables and indexes |
| VI. Observability & audit | Every admin change and refused attempt appended to `access_events` (who, what, target, when, reason), record-or-refuse (503 tested). Every LLM request and export appends an `activity_calls` row (outcome, duration, slide count; no content), so LLM usage, failures and exports are recorded |

Complexity Tracking items (plan.md) held as designed: a separate `activity_calls` table (no
rebuild of `usage_events`), day bucketing in JavaScript (DST-correct, tested), and the CLI on
the shared people service (the last-admin rule now applies to the CLI too, tested).

## Follow-ups (not blocking)

- Show the "disabled" reason in the overlay at a disabled person's next action (001 session
  handling: keep the reason across the first refused request, or let thumbnails go through
  `apiFetch`).
- Force a real Claude failure once in the walkthrough (e.g. `STORYMOTION_CLAUDE_CMD=nonexistent`).
