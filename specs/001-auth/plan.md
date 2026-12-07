# Implementation Plan: Sign-in and Access Control

**Branch**: `001-auth` | **Date**: 2026-11-11 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-auth/spec.md`

## Summary

Put every StoryMotion screen and API capability behind sign-in, for local development
only. A pluggable identity provider supplies the person's identity (a password-less local
test-account picker now, Microsoft Entra ID later); everything after that is
provider-independent: profiles with `user`/`admin` roles, server-side revocable sessions in
an HttpOnly cookie, CSRF/origin protection, a declarative route table that enforces access
before any body is read, an append-only access-event log, a developer CLI to disable people
and change roles, and per-person separation of in-browser work. Storage is `node:sqlite`
behind a storage interface; no new dependencies.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19
(app, Vite 8)

**Primary Dependencies**: Node built-ins only for this feature (`node:http`, `node:sqlite`,
`node:crypto`, `node:test`); existing app dependencies unchanged

**Storage**: SQLite file `data/storymotion.db` via `node:sqlite`, behind `server/store/`
(Postgres later); browser localStorage/IndexedDB for in-progress decks (scoped per person)

**Testing**: `node --test` (`npm test`), server tests call the request handler on an
ephemeral port with an in-memory database

**Target Platform**: Developer machine (Windows 11 primary), API bound to `127.0.0.1:3019`,
Vite dev server `127.0.0.1:3018`

**Project Type**: Web application (SPA + API server in one repository)

**Performance Goals**: Auth adds < 5 ms per request (one indexed lookup); sign-in in under
10 seconds end to end (SC-003)

**Constraints**: No passwords stored; no secrets in the browser; refuse to start in
production with the local provider; auth checked before reading request bodies (uploads up
to 300 MB); streaming generations not interrupted by expiry

**Scale/Scope**: A handful of local test accounts; ~12 API routes; 3 tables

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by default | Every `/api` route defaults to `user`; public allow-list is health + sign-in/out + providers; server-side role checks; HttpOnly SameSite cookie; CSRF header + origin; wildcard CORS removed; local provider refuses production; no secrets to browser | PASS |
| II. Pluggable boundaries | Identity provider interface ([contract](contracts/identity-provider.md)); storage interface `server/store/`; existing LLM provider boundary untouched; selection by config (`STORYMOTION_AUTH_PROVIDER`, `STORYMOTION_DATA_DIR`) | PASS |
| III. Test-first server logic | Tests per story incl. route-table coverage (every route 401/403), denial tests for each role rule, migrations, CLI | PASS |
| IV. Lean stack | No new dependencies; `node:sqlite` built in (experimental warning accepted, see research R1) | PASS |
| V. User work never lost | Pre-auth in-browser deck adopted by first person (FR-028); DB migrations versioned and tested; nothing deleted on sign-out except session | PASS |
| VI. Observability & audit | Append-only `access_events` + JSON-lines log; record-or-refuse (FR-026); CLI changes recorded with actor | PASS |
| Tech constraints | Node ≥ 22.13 enforced at startup; API stays on 127.0.0.1; `.env.example` updated with new settings | PASS |

**Post-design re-check (after Phase 1)**: PASS — the design artifacts introduce no
framework, no new dependency, and no provider-specific code outside
`server/auth/providers/`.

## Project Structure

### Documentation (this feature)

```text
specs/001-auth/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R11
├── data-model.md        # Phase 1: users, sessions, access_events, browser keys
├── quickstart.md        # Phase 1: validation guide
├── contracts/
│   ├── http-api.md          # route table + access rules + errors
│   ├── identity-provider.md # provider interface (local now, Entra later)
│   └── cli.md               # npm run users
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── storymotion-api.cjs      # thin entry: load config, startup checks, listen (existing file, slimmed)
├── app.cjs                  # NEW createApp({ config, store, provider }) → request handler (testable)
├── router.cjs               # NEW route table, session resolve, access + CSRF before body, body limits
├── config.cjs               # NEW env → config (ENV/production detection, sessions, origins, data dir)
├── log.cjs                  # NEW JSON-lines logger
├── routes/
│   ├── ai.cjs               # existing interview / rich / export handlers moved out of the entry file
│   ├── auth.cjs             # NEW providers, local sign-in, sign-out, me
│   └── admin.cjs            # NEW access-events (admin)
├── auth/
│   ├── index.cjs            # NEW identity → profile upsert → session → event (provider-independent)
│   ├── sessions.cjs         # NEW token, cookie, validity, touch
│   ├── csrf.cjs             # NEW header + origin checks
│   ├── rate-limit.cjs       # NEW sign-in limiter
│   └── providers/local.cjs  # NEW local test-account picker
├── store/
│   ├── index.cjs            # NEW storage interface factory (sqlite now)
│   ├── sqlite.cjs           # NEW users / sessions / events repositories
│   └── migrations.cjs       # NEW versioned schema
└── cli/users.cjs            # NEW maintenance CLI

app/
├── main.tsx                 # wrap StoryMotionApp in AuthGate
└── storymotion/
    ├── auth/
    │   ├── api.ts           # NEW apiFetch (header, cookies, 401 → signed-out event)
    │   ├── AuthGate.tsx     # NEW me → sign-in screen or app; sets persistence owner
    │   ├── SignInScreen.tsx # NEW account picker (provider-driven)
    │   ├── UserMenu.tsx     # NEW name, role, sign out
    │   └── AccessLogDialog.tsx # NEW admin-only recent events
    ├── persistence.ts       # per-person keys + adoption of unscoped keys
    ├── rich/client.ts       # fetch → apiFetch
    ├── ai/interview.ts      # fetch → apiFetch
    └── __tests__/
        ├── helpers/auth-harness.ts # createApp on an ephemeral port + request helpers
        ├── auth-config.test.ts    # defaults, production detection
        ├── auth-store.test.ts     # migrations, upsert by subject, append-only events
        ├── auth-routes.test.ts    # route-table coverage, 401, CSRF, health
        ├── auth-local.test.ts     # local provider, cookie flags, rate limit, profiles
        ├── auth-startup.test.ts   # production refusal, provider validation
        ├── auth-admin.test.ts     # 403 for users, access-events route
        ├── auth-sessions.test.ts  # expiry, sign-out, disable, role change
        ├── auth-cli.test.ts       # users CLI
        ├── auth-events.test.ts    # one event per action, no secrets, record-or-refuse
        └── persistence.test.ts    # + per-person scoping and adoption
```

Also: `.gitignore` adds `data/`; `.env.example` adds the new settings; `package.json` adds
`"users": "node server/cli/users.cjs"`; README documents sign-in.

**Structure Decision**: Keep the existing single-repository layout (`app/` SPA,
`server/` API). The API entry file is split into `app.cjs` (handler factory, used by tests)
and route modules so the access rules live in one router. Tests stay in
`app/storymotion/__tests__/` because `npm test` globs that folder and existing server tests
(`llm.test.ts`, `rich.test.ts`) already live there.

## Complexity Tracking

No constitution violations. Notes:

| Item | Why | Simpler alternative rejected because |
|------|-----|--------------------------------------|
| Storage interface with a single SQLite implementation | Principle II requires Postgres later without feature changes | Direct SQL in routes would need rewriting for Azure |
| Splitting `storymotion-api.cjs` into router + route modules | Enforce access in one place; make the handler testable | Checks inside each `if` branch are easy to miss for new routes (SC-001) |
