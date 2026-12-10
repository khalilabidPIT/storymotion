# StoryMotion

AI presentation authoring tool (POC). Describe an idea or import a PowerPoint;
StoryMotion drafts the story (with optional clarifying questions), then the local Claude designs a rich, animated, on-brand
deck slide by slide (you see each slide as soon as it is ready). Edit with an AI
chat, inline text and a Brand panel; present, or export a single HTML file.

Extracted on 2026-10-07 from `D:\CDM-importer\executive-migration-story`
(where it lived as `app/storyline` + `share-preview/storyline*`). The internal
code name was "storyline"; it was renamed to StoryMotion on 2026-11-11 (old
`STORYLINE_*` settings still work, with a warning).

## Setup

```sh
npm install --include=dev   # --include=dev matters: this machine sets NODE_ENV=production
```

Requires Node >= 22.13 (the API uses the built-in `node:sqlite`; with nvm: `nvm use 24.13.0`).
AI generation uses the Claude CLI by default; Copilot can be selected with the locally
installed and authenticated Copilot CLI (see `app/storymotion/README.md`).

## Run

```sh
# 1) AI sidecar on :3019 (pick one)
npm run api            # foreground
npm run api:detached   # detached, logs to %TEMP%\storymotion-api.log
#    optional: STORYMOTION_CLAUDE_MODEL=sonnet, STORYMOTION_RICH_CONCURRENCY=4,
#              STORYMOTION_API_PORT, STORYMOTION_CLAUDE_CMD

# 2a) dev with hot reload
npm run dev            # http://127.0.0.1:3018/

# 2b) or production build + preview
npm run build
npm run preview        # http://127.0.0.1:3016/
```

Both dev and preview proxy `/api` to the sidecar (override with `STORYMOTION_API_URL`).
Deck generation needs the sidecar; if it is down, the wizard uses the idea as written
with a default set of optional questions and the editor shows an error with "Try again".

## Sign-in (local development)

Every screen and API call requires sign-in (spec: `specs/001-auth/`). In this phase the
only sign-in method is a **local test-account picker** with no password:

| Account | Email | Role |
|---------|-------|------|
| Dana Developer | dana.user@storymotion.local | user |
| Alex Admin | alex.admin@storymotion.local | admin (sees the **Back-office** and the **Access log**) |

- Accounts can be replaced with `STORYMOTION_LOCAL_ACCOUNTS` (JSON, see `.env.example`).
- Local sign-in only works from this machine (127.0.0.1 / localhost): signing in through a
  Cloudflare tunnel is refused. Microsoft sign-in for the Capgemini tenant comes later.
- The API refuses to start with local sign-in when `STORYMOTION_ENV=production` (or on Azure).
- Sessions end after 8 h of inactivity or 7 days (`STORYMOTION_SESSION_*`).
- People, sessions and the access log live in `data/storymotion.db` (gitignored; delete it
  to start fresh).

## Saved presentations

Every deck is saved to the signed-in person's account while they work (spec:
`specs/002-workspace/`): **My presentations** on the person's dashboard (**My dashboard** in the header) lists them (search,
thumbnails, rename, duplicate, delete), **History** in the editor restores earlier versions,
and deleted decks stay in **Recently deleted** for 30 days. Decks are private to their
owner, admins included.

- Saving is automatic; the editor shows "Saving… / Saved / Not saved — retrying". The
  browser keeps a working copy until the server confirms, so a reload, an outage or an
  expired session never loses an edit. A deck changed in two tabs is never silently
  overwritten ("Load latest" / "Keep mine as a copy").
- A deck that lived only in the browser before this feature is added to the account at
  the first sign-in.
- Decks and versions live in `data/storymotion.db`; pictures once each (by content hash)
  under `data/blobs/`; thumbnails are rendered with the same browser as PowerPoint export.
- Settings: `STORYMOTION_ASSET_MAX_MB` (25), `STORYMOTION_DECK_MAX_MB` (200),
  `STORYMOTION_TRASH_DAYS` (30).

## Admin back-office

Admins open **Back-office** from the user menu (spec: `specs/004-admin/`). The server
refuses every admin route to anyone else.

- **Overview**: 12 figures for the last 7, 30 or 90 days (active people, sign-ins,
  presentations generated / created / exported / deleted / restored, generation failures
  and failure rate, failed AI requests, refused sign-ins, denied access), each with a daily
  sparkline and the change from the previous period. Days start at midnight in
  `STORYMOTION_TIME_ZONE` (default `Europe/Paris`).
- **People**: search, filter and sort everyone who has signed in; disable / enable and
  make admin / remove the admin role. Disabling and removing the admin role need a written
  reason. An admin can't disable or demote themselves, and the last active admin can't be
  removed. A disabled person is refused from their next request; their presentations are
  kept. Each profile shows last seen, saved presentations, generations and recent
  activity. Admins never see presentation titles or content.
- **Activity trail**: every admin change and refused attempt (who, what, whom, when,
  reason), newest first, filterable by admin, person and action.
- Every AI request (deck, slide, edit, interview) and every PowerPoint export records one
  row (outcome, duration, slide count, no content) so failures and exports can be counted.

Maintenance from the command line (same rules and trail as the back-office):

```sh
npm run users -- list
npm run users -- disable dana.user@storymotion.local --reason "left the project"   # next request refused
npm run users -- enable  dana.user@storymotion.local
npm run users -- role    dana.user@storymotion.local admin
npm run users -- events --limit 20
```

The CLI refuses to disable or demote the last active admin.

## Test

```sh
npm test               # node --test: rich deck state/shell/parsers, templates, interview, render smoke
```

## Layout

```
index.html, app/main.tsx   entry
app/globals.css            Tailwind base
app/storymotion/           the tool (see app/storymotion/README.md); auth/ = sign-in UI
server/                    API: storymotion-api.cjs (entry), app.cjs, router.cjs, routes/,
                           auth/ (sessions, CSRF, providers), store/ (SQLite + blobs),
                           decks/ (content rules, thumbnails, purge), cli/users.cjs,
                           rich-deck.cjs, pptx-export.cjs, llm.cjs
data/                      local database + picture blobs (gitignored)
public/                    images and demo decks (public/demos/*)
specs/                     Spec Kit feature specs (spec, plan, tasks)
docs/STATUS.md             POC status and history; docs/ROADMAP.md backlog
```
