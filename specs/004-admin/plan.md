# Implementation Plan: Admin back-office

**Branch**: `004-admin` | **Date**: 2026-11-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-admin/spec.md`

## Summary

Give admins a back-office inside the existing SPA: an **Overview** dashboard (12 figures
over 7/30/90 days, with daily sparklines and a comparison with the previous period), a
**People** list and profile with disable/enable and promote/demote, and an **Activity
trail** of admin actions. Statistics are read from the events 001 and 002 already record,
plus one new append-only table, `activity_calls`, which records every AI request (deck,
slide, edit, interview) and every PowerPoint export with outcome and duration only. This
lets failures and exports be counted and meets Constitution VI.
Admin changes go through one service shared with the maintenance CLI. That service applies
the reason, still-an-admin, self and last-admin rules inside a single write transaction and records every
attempt in the existing append-only `access_events` table, which becomes the admin trail.
Days are bucketed in one configurable time zone (default Europe/Paris). No new dependencies
and no presentation content in any admin response.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19 (app, Vite 8)

**Primary Dependencies**: Node built-ins (`node:sqlite`, `Intl` for time zones); existing
router, auth and store from 001/002. No new packages.

**Storage**: SQLite `data/storymotion.db`. Migration 3 adds the `activity_calls` table
and 4 indexes; admin actions reuse `access_events`. Repositories: `store.admin` (read-only),
`store.activity` (best-effort append)

**Testing**: `node --test` (`npm test`) with the 001 auth harness (in-memory DB, ephemeral
port, injectable clock); pure stats functions tested with fixed clocks; seeded 100k-event
timing test

**Target Platform**: Developer machine (Windows 11), API `127.0.0.1:3019`, Vite `127.0.0.1:3018`

**Project Type**: Web application (SPA + API server)

**Performance Goals**: dashboard and people list < 2 s with 100 people and 100,000 events
(SC-004); disabling takes effect on the person's next request (SC-001)

**Constraints**: admin role checked on the server for every route; record-or-refuse for admin
actions; best-effort for activity calls; no deck title, content or id in admin
responses; one time zone for all figures

**Scale/Scope**: tens to hundreds of people; up to ~100k events locally; 6 new admin routes;
1 new table; 3 tabs in one new screen

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by default | All new routes are `access: "admin"`, enforced by the router and covered by the existing every-admin-route-refuses-`user` test; CSRF unchanged; self and last-admin guards on the server; the UI hiding the button is not relied on; no content in responses (R9) | PASS |
| II. Pluggable boundaries | SQL only in `server/store/admin.cjs` and `activity.cjs` ([storage contract](contracts/storage.md)); rules in `server/admin/` with no storage calls beyond the interface; no Azure or Entra dependency | PASS |
| III. Test-first | Tests per guard (self, last admin, concurrent demotes), per route denial, trail recording incl. refusals, exact figures incl. a daylight-saving day, no-content test, migration 3 on 001+002 data, timing test | PASS |
| IV. Lean stack | No new dependencies; sparklines are inline SVG; time zones via `Intl` | PASS |
| V. User work never lost | Disable/role changes never touch decks (FR-011, tested); activity-call recording is best-effort and can't fail a generation, edit or export; migration 3 only adds | PASS |
| VI. Observability & audit | Every admin change and refused attempt is appended to `access_events` with who, what, target, when and reason, record-or-refuse (503). Every LLM request (deck, slide, edit, interview) and every export appends an `activity_calls` row (kind, outcome, duration, slide count; no content), so LLM usage **and failures** and deck export are all recorded. Deck create/generate events already come from 002; sharing arrives with 003; JSON log lines carry no notes or content | PASS |
| Tech constraints | API stays on 127.0.0.1; `STORYMOTION_TIME_ZONE` added to `.env.example` and the config docs | PASS |

**Post-design re-check (after Phase 1)**: PASS. The contracts keep SQL in the store, reuse
the existing audit trail rather than adding a second one, add no dependency, and expose no
presentation data.

## Project Structure

### Documentation (this feature)

```text
specs/004-admin/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R11
├── data-model.md        # Phase 1: migration 3, transitions, guards, trail mapping
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── http-api.md      # admin routes; AI request and export recording
│   └── storage.md       # store.admin, store.activity, people service, stats module
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── app.cjs                  # pass store/auth to adminRoutes and aiRoutes
├── config.cjs               # + timeZone (STORYMOTION_TIME_ZONE, default Europe/Paris, validated)
├── routes/
│   ├── admin.cjs            # + stats, people, person, status, role, actions routes
│   └── ai.cjs               # 5 AI/export routes record one activity call each (one shared helper)
├── admin/
│   ├── people.cjs           # NEW changeStatus / changeRole: rules, transaction, trail
│   ├── stats.cjs            # NEW pure: time-zone windows, day buckets, figures
│   └── present.cjs          # NEW trail rows → AdminAction (action, labels, note)
├── cli/users.cjs            # uses admin/people.cjs; + --reason; last-admin guard
└── store/
    ├── migrations.cjs       # + migration 3
    ├── admin.cjs            # NEW read-only admin queries
    ├── activity.cjs         # NEW activity_calls append (best-effort)
    └── index.cjs            # + store.admin, store.activity

app/storymotion/
├── StoryMotionApp.tsx       # + mode "admin"
├── auth/UserMenu.tsx        # + "Back-office" button (admins only)
└── admin/
    ├── api.ts               # NEW typed admin API over apiFetch
    ├── AdminConsole.tsx     # NEW shell with tabs Overview / People / Activity trail
    ├── Overview.tsx         # NEW figures, period switch, time zone
    ├── Sparkline.tsx        # NEW inline SVG bars
    ├── People.tsx           # NEW list, search, filters, sort, paging
    ├── PersonPanel.tsx      # NEW profile, activity, actions + confirm-with-reason dialog
    └── ActivityTrail.tsx    # NEW filters, keyset paging

app/storymotion/__tests__/
├── admin-store.test.ts      # migration 3 on 001+002 data, repository queries, no-content
├── admin-stats.test.ts      # windows, DST, buckets, figures vs seeded events (SC-003)
├── admin-people.test.ts     # guards, concurrency, trail entries, decks untouched, CLI path
├── admin-routes.test.ts     # HTTP contract, validation, 409/400/404, sessions refused after disable
├── admin-activity-calls.test.ts   # each kind → succeeded / failed / abandoned rows
├── admin-perf.test.ts       # 100 people, 100k events < 2 s (SC-004)
└── smoke-harness / smoke.test  # + back-office renders for admin, hidden for user
```

**Structure Decision**: the same layout as 001 and 002. SQL lives in `server/store/`, and
admin rules live in `server/admin/` (testable without HTTP). The client gets an `admin/`
module that the app reaches through one new mode.

## Complexity Tracking

| Item | Why | Simpler alternative rejected because |
|------|-----|--------------------------------------|
| New `activity_calls` table instead of a new `usage_events` type | `usage_events.type` has a CHECK list; changing it means rebuilding an append-only table full of 002 history | The table rebuild is the riskiest kind of migration, done only to save one table |
| Bucketing days in JavaScript, not SQL | SQLite has no time zones; Europe/Paris days must split at local midnight, including on daylight-saving days | `GROUP BY substr(at,1,10)` buckets in UTC and would put late-evening events on the wrong day |
| CLI moved onto the shared people service | The last-admin rule and the trail format must be the same everywhere | Separate checks in the CLI would drift, and the CLI could still remove the last admin |
