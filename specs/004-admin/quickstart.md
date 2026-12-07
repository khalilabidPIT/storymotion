# Quickstart: validate the admin back-office (004-admin)

## Prerequisites

- Node 24 (`nvm use 24.13.0`); dependencies installed (`npm install`).
- Two terminals: `npm run api` (port 3019) and `npm run dev` (port 3018).
- Local test accounts (defaults): **Alex Admin** (`dev-admin`, admin) and **Dana Developer**
  (`dev-user`, user). Optional: `STORYMOTION_TIME_ZONE` (default `Europe/Paris`).

## Automated

```bash
npm test          # all suites, including admin-*.test.ts
npx tsc --noEmit  # app types
```

The admin tests cover: every admin route refuses `user` (SC-002); self and last-admin
guards, including two admins acting at once (SC-006); trail entries for done and refused
actions (SC-005); exact figures for 7/30/90 days against seeded events, including a
daylight-saving change (SC-003); no deck title in any admin response (SC-005); migration 3
on a database with 001 and 002 data; dashboard and people list under 2 s with 100 people and
100,000 events (SC-004).

## Manual walkthrough

1. **Hidden from users** — sign in as Dana in a private window. There is no "Back-office"
   button. Calling `GET /api/admin/stats` from the browser console gives `403 forbidden`.
2. **Dashboard** — sign in as Alex in a normal window → **Back-office** → **Overview**.
   The figures show; the time zone is shown ("Europe/Paris"). Switch between 7 / 30 / 90
   days: every figure and sparkline changes together.
3. **Failed generation** — as Dana, start a new story and cancel during generation; then
   stop the Claude CLI (or set `STORYMOTION_CLAUDE_CMD=nonexistent` and restart the API)
   and generate again. In Overview, "Generations failed" and "AI requests failed" go up by 1, and the abandoned
   attempt doesn't count toward the failure rate. Export the deck to PowerPoint: "Presentations exported" goes up by 1.
4. **People** — **People** tab, search "dana": one row with role, status, first and last
   sign-in, and presentation count. Open it: last seen, generated count, recent activity
   (types and times only, no titles).
5. **Disable** — click Disable; the confirmation needs a reason ("left the project").
   Confirm. In Dana's window, the next action shows "Your access to StoryMotion is
   disabled"; signing in again is refused.
6. **Re-enable** — Enable (reason optional). Dana signs in again and her presentations are
   all still there.
7. **Role** — Promote Dana; she sees "Back-office" after her next action. Demote her (reason
   required); the button goes away and admin calls give `403`.
8. **Guards** — on Alex's own profile, Disable and Demote are unavailable, with an
   explanation. Through the API, `POST /api/admin/people/<alex id>/role {role:"user",
   reason:"x"}` → `409 self`. With Alex as the only admin, the CLI command
   `npm run users -- role alex.admin@storymotion.local user` is refused (`last_admin`).
9. **Trail** — **Activity trail** tab: the disable, enable, promote, demote and the refused
   attempts appear newest first, with admin, target, reasons and outcomes. Filter by target
   "Dana" and action "demote" → only that entry. CLI changes show "CLI (<user>)".
