# Quickstart: validate 001-auth locally

## Prerequisites

- Node ≥ 22.13 (needs `node:sqlite`). On this machine the default is 20.19; use
  `nvm use 24.13.0` first.
- `npm install` done. No new dependencies are added by this feature.

## Automated checks

```bash
npm test
```

Expected: all existing tests pass plus the auth suites (route-table coverage: every
non-public route → 401 signed out, every admin route → 403 for a user; sessions; CSRF;
production refusal; events; CLI; browser-storage scoping).

## Manual scenarios

Start both servers: `npm run api` and `npm run dev`, open http://127.0.0.1:3018.

| # | Steps | Expected | Spec |
|---|-------|----------|------|
| 1 | Open the app signed out | Sign-in screen listing Dana Developer (user) and Alex Admin (admin); no deck | US1-AS1, US2-AS1 |
| 2 | `curl -i -X POST http://127.0.0.1:3019/api/rich/slide -d '{}'` | 403 `csrf` (no header) ; with `-H 'X-StoryMotion-Request: 1' -H 'Origin: http://127.0.0.1:3018'` → 401 `not_signed_in` | US1-AS2 |
| 3 | Pick Dana | Home screen; name + role shown; generate/import/export work as before | US1-AS4/5, US2-AS2 |
| 4 | A deck from before this feature existed in the browser | Dana sees it ("Continue editing") | FR-028 |
| 5 | Sign out, pick Alex | Alex does not see Dana's deck; "Access log" visible | FR-029, US4-AS3 |
| 6 | Alex opens Access log | Recent sign-ins/sign-outs/refusals, newest first | US4-AS2, US6 |
| 7 | As Dana, request `/api/admin/access-events` (browser devtools) | 403 `forbidden`, recorded | US4-AS1 |
| 8 | `npm run users -- disable dana.user@storymotion.local` while Dana is signed in | Dana's next action shows sign-in with "access disabled"; sign-in as Dana refused | US5-AS3/4 |
| 9 | `npm run users -- enable dana.user@storymotion.local` | Dana can sign in again | FR-022 |
| 10 | Start with `STORYMOTION_SESSION_IDLE_MINUTES=1`, wait > 1 min, act | Asked to sign in again; then back on the same screen | US5-AS2 |
| 11 | `STORYMOTION_ENV=production npm run api` | Exits non-zero: local sign-in is not allowed in production | US2-AS3, SC-004 |
| 12 | Sign out in one tab, act in another | Second tab shows sign-in | edge case |

## Notes

- Sharing a dev instance through a Cloudflare quick tunnel no longer allows sign-in (the
  local provider accepts loopback origins only) until Microsoft sign-in exists.
- Database file: `data/storymotion.db` (gitignored). Delete it to start from scratch.
