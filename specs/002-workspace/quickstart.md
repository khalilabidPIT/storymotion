# Quickstart validation: Saved Presentations Workspace (002-workspace)

## Prerequisites

- Node ≥ 22.13 (`nvm use 24.13.0`), `npm install` done, 001-auth merged.
- Two terminals: `npm run api` (port 3019) and `npm run dev` (port 3018).
- Optional: a Chromium-based browser installed (thumbnails; without it the list shows placeholders).
- Automated: `npm test` passes (includes `workspace-*.test.ts`).

## Scenarios

| # | Steps | Expected |
|---|-------|----------|
| 1 | Before upgrading, have a working deck in the browser as Dana. Start the new version, sign in as Dana. | Home lists that deck; a one-time notice "Your deck from this browser was added to your presentations". Reload → no duplicate. (US6, R5) |
| 2 | Start from an idea, generate a deck. Edit a slide title. Watch the save status. | "Saving…" then "Saved" within 5 s of pausing. (US1, FR-002/003) |
| 3 | Open StoryMotion in a second browser profile, sign in as Dana, open the deck. | Same slides, edit and pictures. (SC-002) |
| 4 | Stop `npm run api`, edit a slide, reload the page, start the API again. | Status "Not saved — retrying"; after reload the edit is still there; once the API is back the status turns "Saved". (FR-004) |
| 5 | Create two more decks (one by importing a .pptx with pictures). | Home lists 3 decks, newest first, with thumbnails or placeholders; the first deck is unchanged. Search "pptx title" narrows the list. (US2) |
| 6 | Rename, duplicate, edit the copy. | Title updated everywhere; original unchanged by the copy's edits. (US4) |
| 7 | Delete the copy, confirm. Open "Recently deleted", restore it. | Gone from the list, then back with content and history. (US4, R8) |
| 8 | In the deck, regenerate with AI. Open History, preview the previous version, restore it. | Earlier content is current; history shows "Restored from …" and still contains the regenerated version. (US5, R6/R7) |
| 9 | Open the same deck in two tabs, edit in tab A, then edit in tab B. | Tab B: "This deck changed in another tab" with "Load latest" / "Keep mine as a copy"; no content lost. (FR-006) |
| 10 | Sign out, sign in as Alex. Request Dana's deck by id (`curl` with Alex's cookie, `GET /api/decks/<id>`, `/assets/<sha>`, `/versions`). | Alex's list does not show it; every request answers `404 not_found`. (US3, SC-006) |
| 11 | Delete a deck, set `STORYMOTION_TRASH_DAYS=0`, restart the API. | Deck and its unreferenced picture files under `data/blobs/` are removed. (FR-013) |
| 12 | Upload a picture over 25 MB into a slide. | Clear "picture too large" message; the rest of the deck still saves. (FR-007) |
| 13 | Open a 30-slide deck with pictures from My presentations; time it. List 100 decks (seed with a script). | Opens in < 3 s; list in < 2 s (SC-004/005). |
| 14 | `sqlite3`/node: `SELECT type, count(*) FROM usage_events GROUP BY type`. | Rows for create, import, generated, delete, restore; no slide HTML in `detail`. (FR-027) |

Record results in `checklists/quickstart-results.md`.
