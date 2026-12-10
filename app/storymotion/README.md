# StoryMotion — presentation authoring POC

StoryMotion turns a story or an old PowerPoint into a **rich, AI-designed, animated
deck**: an employee picks a template, tells their story (or uploads a .pptx), and
the configured AI provider designs the slides, one by one, while they watch. They fine-tune
with an AI chat, inline text edits and a Brand panel, then present or export a
single HTML file — without touching code.

## What it does

1. **Start from an idea** — a guided intake flow:
   - **Template** — pick a starting style: Executive (CrossLync navy/blue), Technical
     (dark: ink navy, blue→violet→teal), Commercial (PiDF Light: ink on white) or
     Neutral (Executive in light: paper white, navy ink) or Capgemini Group (white slides,
     Capgemini blue/sky blue, Ubuntu; from the official PowerPoint template). All five have a hand-written style reference in
     `references/<id>-style.md` that the sidecar inlines into every slide prompt. Each
     card shows an **animated screenshot preview** plus a **See it live ↗** link. See
     `templates.ts` — add frames to `public/demos/<id>-1.png`, `-2.png`, … and they
     auto-animate; a template with no frames falls back to a theme-coloured mock.
   - **Describe** — pick an audience and describe the idea in plain words.
   - **Story** — the AI reads the idea back as an editable narrative brief ("Here's the
     story I'll build") that you can **Generate deck** from immediately. Up to three
     optional clarifying questions (with quick-pick chips) sit in a collapsed
     "Add details" section; answers fold into the brief as a tidy "Key details" list
     (also on generate, if you never pressed "Add to story"). One analysis pass, no
     follow-up rounds. Slide count and optional extra instructions live here too.
     Offline, the brief is the idea as written and three default questions are offered.
2. **Import a PowerPoint** — pick a template first, then upload a .pptx; each source
   slide is rebuilt as a rich animated slide (same message, facts and order). The
   sidecar reads each slide's title, text, speaker notes and native connectors, and
   sends its content pictures (diagrams, screenshots) to the configured AI provider as images, so a
   figure is redrawn as an animated SVG instead of being lost. Screenshots and
   dashboards whose detail matters are kept as the original picture instead
   (<img data-ipx-asset>, filled in by the deck and embedded on export). Repeated
   footers, page numbers, logos and tiny icons are dropped. Pictures are kept in
   the browser (IndexedDB), so retries and AI edits ("use the original picture")
   still see them after a reload.

   **PDF** goes through the same entry (or **📂 Open deck**). The browser reads it with
   pdf.js (`rich/pdfSource.ts`, loaded on demand; text grouping in `rich/pdfText.ts`). A
   deck saved as PDF (mostly landscape pages) is rebuilt page by page like a PowerPoint:
   each page's text blocks with their position and size, verbatim, plus a render of the
   page sent to the configured AI provider as a reference image only (boxes, arrows, charts, text in
   pictures; never placed on the slide). A document (portrait pages) is sent as text and
   outlined into a 6–15 slide deck like a story. Repeated headers / footers, page
   numbers and logos are dropped. In a PDF deck, each picture on a page (found from the
   page's drawing operations, `imageBoxes()` in `rich/pdfText.ts`) is cut out of a 2×
   render, as drawn (round crops included), and attached like a PowerPoint picture: the
   AI keeps portraits, logos of named companies, screenshots and photos as originals
   (`data-ipx-asset`) and places each one by its caption (the layout brief lists every
   picture with its nearest text; AI edits get that brief too). A picture with
   transparent parts (a logo) is taken from the PDF's own image as PNG instead, so a white
   logo from a dark deck printed without its background is not lost; it is flagged as
   light so the AI puts it on a dark backdrop. A document's pictures are not imported, and a scanned PDF
   without a text layer is refused in document mode.
3. **The editor** — three panes:
   - **Screens** (left): every slide with its status (generating / ready / failed),
     ↻ retry for a failed or interrupted slide, reorder, delete.
   - **Stage** (centre): the live deck. Slides appear as soon as each is generated
     while the rest keep generating in the background. **✎ Edit text** makes the
     current slide's text editable in place.
   - **AI chat / Brand** (right): ask the configured AI provider to change *this slide* or *all
     slides* (it can also add slides; every edit can be undone; paste, drop or 📎-attach up
     to 4 screenshots to show what to change — e.g. a slide with red marks), or rebrand live —
     palette presets (incl. Capgemini), custom colours, font, logo. On an imported
     slide, **Original pictures on this slide** lists its pictures with **Redraw**
     / **Keep original** / **Drop** (each is an undoable AI edit). Diagram pictures are
     traced first (boxes, groups, every connection) and redrawn from that structure;
     the drawn connections are checked against it. **Connections** lists them —
     **Edit connections** fixes one by label and redraws. Slides with something to
     double-check show ⚠ in the Screens rail.
4. **Present / Export** — full-screen playback; **⬇ Export HTML** assembles one
   self-contained HTML file from the ready slides; **⬇ Export PPTX** turns that file
   into a PowerPoint that looks exactly like it — the sidecar captures each slide in
   headless Chrome/Edge (`server/pptx-export.cjs`) as a background plus one picture per
   element that animates in (shell reveals and the AI's own keyframes alike), and rebuilds
   those entrances as native PowerPoint animations — fade, wipe for drawn lines, zoom,
   motion — with the same order, delays and durations, plus fade transitions. Scripted
   demos (cursor, typing, panels, toasts) are recorded and replayed
   (`server/pptx-timeline.cjs`) and rebuilt as timed entrances, motion paths and exits. Slides are pictures with their
   text in the speaker notes (not editable shapes). **↻ Regenerate** rebuilds the deck
   from the same story / PowerPoint (with optional extra instructions), keeping the
   brand.
5. **Continue editing** — **Open an exported deck** on the home page or the dashboard (or **📂 Open
   deck** in the editor) re-opens an exported .html **or .pptx** to finish or edit it:
   slides, pictures, template, brand and source come back (`rich/importHtml.ts`). A
   PowerPoint export carries the deck as an extra package part (`storymotion/deck.html`,
   read back by `POST /api/rich/open-pptx`); PowerPoint ignores it and keeps it on save.
   HTML exports from before editing data existed re-open too (template recognised from
   the colours). Any other file — an HTML presentation made elsewhere, a .pptx without
   StoryMotion data, or a .pdf — is offered an AI rebuild in a chosen template instead.

Every deck is saved to the person's account as they work (002-workspace): **My
presentations** on the person's dashboard (`workspace/Dashboard.tsx`, **My dashboard** in
the header; people land there after sign-in and the editor's logo returns there) lists them; the browser keeps a working copy
(localStorage + IndexedDB) until the server confirms each save.

## Architecture: rich decks, screen by screen

The AI never writes the whole deck file. The browser owns the stage
(`rich/shell.ts`): the scaled 1600×900 stage, navigation, header chrome, theme tokens
(template + Brand overrides), a themed component vocabulary, reveal / count-up hooks,
and the runtime that mounts slide fragments. The sidecar (`server/rich-deck.cjs`)
outlines a story with one quick call (a PowerPoint needs none), then generates each
slide's HTML fragment with its own tool-less model call, several in parallel,
streaming each as it finishes (NDJSON). The same runtime powers the live preview
(updates arrive over `postMessage`, so the slide being viewed never reloads) and the
exported file, so what you see is what you export.

```
app/storymotion/
  StoryMotionApp.tsx     app shell: home / wizard / editor, PowerPoint template picker
  RichEditor.tsx       the editor: screens rail, stage, AI chat + Brand panel
  HomeView.tsx         landing page
  wizard/              StoryMotionWizard (template → describe → refine → review)
  rich/shell.ts        stage runtime, theme tokens, component vocabulary, export
  rich/deck.ts         pure deck state: stream events, reorder, insert, remove
  rich/client.ts       sidecar calls: stream a deck, (re)generate / edit one slide
  rich/useRichGeneration.ts  generation runs: start, stop, regenerate, retry
  editor/BrandPanel.tsx      palette / font / logo overrides
  templates.ts         templates (palette, fonts, previews, demo links)
  references/*.md      per-template style notes fed to every slide prompt
  ai/interview.ts      clarifying-question intake
  persistence.ts       browser working copy (deck, pictures, last brief, save bookkeeping)
  workspace/           saved presentations: api.ts, assets.ts (pictures ↔ hashes),
                       sync.ts (autosave rules), useDeckSync.ts, MyPresentations,
                       DeckActions, RecentlyDeleted, HistoryPanel, SaveStatus
  __tests__/           node --test (rich deck, templates, interview, render smoke)
server/storymotion-api.cjs   AI sidecar (routes) -> configured AI provider
server/rich-deck.cjs       outline, per-slide generation, streaming, slide edits
```

Tune with `STORYMOTION_RICH_CONCURRENCY` (default 4, max 8) and
`STORYMOTION_CLAUDE_MODEL` (e.g. `sonnet` for faster, slightly less polished slides).

### Alternative AI providers

Set `STORYMOTION_LLM` before starting the sidecar (`server/llm.cjs`); unset keeps the
Claude CLI as the default. To use GitHub Copilot, authenticate the local Copilot CLI,
then set `STORYMOTION_LLM=copilot`. The sidecar invokes `STORYMOTION_COPILOT_CMD`
(default `copilot`) with the local profile in `STORYMOTION_COPILOT_HOME` (default
`~/.copilot`), selects `auto` by default (`STORYMOTION_COPILOT_MODEL` overrides it),
disables agent tools and built-in MCPs, and attaches imported pictures directly.
Long prompts are passed as temporary Word documents to stay within Windows' command-line
length limit; temporary files are removed after the request.

Example with Ollama (laptop or VPS, nothing leaves the machine):

```
ollama pull qwen3-coder:30b && ollama pull qwen2.5vl:7b
STORYMOTION_LLM=ollama STORYMOTION_LLM_MODEL=qwen3-coder:30b STORYMOTION_VISION_MODEL=qwen2.5vl:7b \
STORYMOTION_RICH_CONCURRENCY=1 npm run api
```

`STORYMOTION_LLM=openai` + `STORYMOTION_LLM_URL` / `STORYMOTION_LLM_API_KEY` targets any
OpenAI-compatible endpoint (OpenRouter, Gemini, llama.cpp, vLLM). The vision model is
used only for calls with pictures (PowerPoint import, screenshots). Other knobs:
`STORYMOTION_LLM_NUM_CTX` (16384), `STORYMOTION_LLM_MAX_TOKENS` (8192),
`STORYMOTION_LLM_TIMEOUT_MS` (default 4x the Claude timeout), `STORYMOTION_LLM_THINK=1`.
Slide quality and speed depend on the model; expect minutes per slide on CPU.

## Sign-in and access control (001-auth)

- `auth/AuthGate.tsx` wraps the app: signed out → `SignInScreen`; signed in → the app with
  the person's own browser storage (`persistence.ts` scopes keys per user). When a session
  ends mid-work, sign-in appears as an overlay so the editor and running generations survive.
- `auth/api.ts` `apiFetch` adds the `X-StoryMotion-Request` header and announces 401s;
  every `/api` call must go through it.
- `auth/UserMenu.tsx` (name, role, sign out; admins also get **Back-office** and `AccessLogDialog`).
- Server side: `server/router.cjs` route table (access `public` | `user` | `admin`, default
  `user`), `server/auth/` (sessions, CSRF, provider-independent core, `providers/local.cjs`),
  `server/store/` (SQLite), `server/cli/users.cjs`. New API routes go in `server/routes/`.

## Saved presentations (002-workspace)

- `workspace/useDeckSync.ts` keeps the open deck saved: each open deck is a session with
  an autosave scheduler (`sync.ts`: 1.5 s debounce, 5 s max wait, retry with backoff,
  stop on conflict / deleted / not found). Starting or importing a deck calls
  `beginNew()` first, so it becomes a new deck instead of replacing the open one.
- On the wire a deck is `RichDeck` with pictures replaced by `assetRefs` (SHA-256);
  `workspace/assets.ts` converts both ways and uploads only missing pictures.
- Server side: `server/routes/decks.cjs` (every query scoped by owner: someone else's deck
  is 404 for every role), `server/store/decks.cjs`, `server/store/blobs.cjs`,
  `server/decks/` (content rules, thumbnails, purge). Significant actions append a silent
  row to `usage_events` for the admin statistics.

## Admin back-office (004-admin)

- `admin/AdminConsole.tsx` is app mode `"admin"` (opened by the user menu's
  `storymotion:open-admin` event): tabs `Overview.tsx` (12 figures, `Sparkline.tsx`),
  `People.tsx` + `PersonPanel.tsx` (actions with `ConfirmChange`, `PersonActivity.tsx`) and
  `ActivityTrail.tsx`. `admin/api.ts` holds the types and calls.
- Server side: `server/routes/admin.cjs` (all `access: "admin"`), `server/admin/people.cjs`
  (the only writer of role/status, shared with the CLI: reason, still-an-admin, self and
  last-admin rules in one transaction, every attempt recorded in `access_events`),
  `server/admin/stats.cjs` (pure: time-zone day windows, figures), `server/admin/present.cjs`,
  `server/store/admin.cjs` (read-only queries; never selects deck titles, content or ids),
  `server/store/activity.cjs` (`activity_calls`, written by `server/routes/ai.cjs` for every
  AI request and export).

## Run it / Test

See the project [README](../../README.md).

## Notes / next steps (post-POC)

- Speaker notes in a PowerPoint are not read yet (slide text only).
- Fast-follow for a real product: multi-user backend, saved decks per account, asset
  uploads (images in slides), PDF export.
