# Quickstart results: 001-auth

**Run**: 2026-11-11, Node 24.13.0, `npm run api` + `npm run dev` on this machine.
**Automated**: `npm test` 189/189 pass; `npx tsc --noEmit -p .` clean; `npm run build` ok.

| # | Scenario | How checked | Result |
|---|----------|-------------|--------|
| 1 | Signed out → sign-in screen with Dana / Alex, no deck | Smoke test `renderSignedOut`; `GET /api/auth/me` via Vite proxy → 401 | ✅ |
| 2 | POST without header → 403 `csrf`; with header, signed out → 401 `not_signed_in` | curl against :3019 | ✅ |
| 3 | Pick Dana → home, name + role, capabilities work | Live sign-in via proxy → 200 `{ user }`; smoke `renderSignedIn`; `auth-routes` "reaches the AI routes" | ✅ (UI click-through not performed by the agent) |
| 4 | Pre-existing in-browser deck shown to Dana | `persistence-owner.test.ts` (adoption) | ✅ (automated; browser not exercised) |
| 5 | Sign out, pick Alex → Dana's deck hidden, Access log visible | `persistence-owner.test.ts`, smoke `renderAdmin` / `renderSignedIn`, sign-out tests | ✅ (automated) |
| 6 | Alex opens Access log → recent events newest first | Live `GET /api/admin/access-events` as Alex; smoke `renderAccessLog` | ✅ |
| 7 | Dana → `/api/admin/access-events` → 403 `forbidden`, recorded | Live curl + event in log | ✅ |
| 8 | `npm run users -- disable` while Dana is signed in → next action "disabled"; sign-in refused | Live: next request `{"error":"disabled"}`, then sign-in 403 `disabled` | ✅ (after fix below) |
| 9 | `npm run users -- enable` → Dana signs in again | Live: 200 | ✅ |
| 10 | Idle limit → asked to sign in again, back on the same screen | `auth-sessions.test.ts` (injected clock); smoke `renderExpired` (editor kept under overlay) | ✅ (automated; not waited out live) |
| 11 | Production start with local sign-in → exits non-zero | Live: exit 1 `startup_refused`; `auth-startup.test.ts` covers `STORYMOTION_ENV`, Azure marker, unknown/no provider | ✅ |
| 12 | Sign out in one tab → other tab shows sign-in | `apiFetch` 401 → overlay (smoke `renderExpired`) | ✅ (automated; two real tabs not exercised) |

## Fix found during the run

Scenario 8 first answered `not_signed_in` instead of `disabled`: the CLI deleted the
person's sessions, so the server could no longer tell why the session was gone. The CLI
now keeps the sessions; the server refuses them on the next request with reason
`disabled` and ends them (status is checked on every request, so access is cut just as
fast). Contract `contracts/cli.md` and `data-model.md` updated.

## Constitution review (T052)

| Principle | Finding |
|-----------|---------|
| I Secure by default | All non-public routes 401 signed out (route-table test); admin 403 for users; HttpOnly SameSite cookie; CSRF header + origin; no CORS; local sign-in refused in production and from non-loopback origins. ✅ |
| II Pluggable boundaries | Provider-specific code only in `server/auth/providers/local.cjs` plus its defaults in `server/config.cjs` (configuration); storage behind `server/store/`; LLM boundary untouched. ✅ |
| III Test-first | Tests per story, every authorization rule has a denial test. Note: US2 tests were green on first run because the local provider was written in Phase 2 (the server cannot start without a provider). |
| IV Lean stack | No new dependencies (`package.json` adds only the `users` script). ✅ |
| V No lost work | Migrations versioned + tested; pre-sign-in deck adopted by the first person; the editor survives session expiry under an overlay. ✅ |
| VI Observability & audit | Append-only `access_events` (DB triggers), record-or-refuse with rollback, JSON-line logs. Remaining plain `console.*`: `server/pptx-timeline.cjs:556` (runs inside the export browser page) and `server/start-sidecar.cjs` (terminal launcher), out of scope. ✅ |
