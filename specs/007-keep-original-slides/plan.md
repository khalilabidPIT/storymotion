# Implementation Plan: Keep original slides on import

**Branch**: `007-keep-original-slides` | **Date**: 2026-11-17 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/007-keep-original-slides/spec.md`

## Summary

When a PowerPoint (without StoryMotion editing data) or a PDF slide deck is chosen for
rebuild, the import dialog shows a slide picker: number, title, preview and a "rebuild with
AI" tick box per slide, all ticked by default. Ticked slides are rebuilt as today. Unticked
slides are never sent to the AI, and they go into the deck at their original position as a
picture of the original slide.

- **Pictures**:
  - **PDF**: the browser already draws the pages with pdf.js. Reading now happens when the
    file is chosen, not when generation starts.
  - **PowerPoint**: the server converts the file to a PDF with LibreOffice, behind a new
    renderer boundary (`server/slide-render/`). The browser draws that PDF the same way.
  - A new streamed route, `/api/rich/pptx-outline`, sends the titles first and the PDF after.
- **What the AI receives**:
  - **PDF**: only ticked pages are sent.
  - **PowerPoint**: the server drops unticked slides (`rebuild` list) before any prompt.
  - If slide 1 is kept, the deck title comes from the file name.
  - Retry and "All slides" edits leave kept slides out.
- **In the deck**: a kept slide is a normal slide with an `original` field and a single
  picture. The runtime draws it whole on black and hides the deck chrome. The editor labels
  it "Original" and offers no AI actions on it.
- **Storage and exports**: saving, HTML and PowerPoint export, and re-import work through
  existing paths. There is no database migration. The `deck_generated` event gains
  `keptCount`.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19
(app, Vite 8)

**Primary Dependencies**:
- Existing: `pdfjs-dist` (browser page drawing), `adm-zip` / `extractPptx` (slide titles),
  `puppeteer-core` (export, thumbnails, unchanged), `node:child_process` and `node:os` for
  the converter.
- New **system tool** (optional, not an npm package): LibreOffice `soffice`, used headless for
  .pptx → .pdf (research R1, R2).
- No new npm packages.

**Storage**: No migration.
- Deck slides gain an optional `original` object, stored in the existing gzip JSON content.
- Kept-slide pictures are ordinary deck assets (SHA-256 blobs).
- The `usage_events.detail` for `deck_generated` gains `keptCount`.

**Testing**: `node --test` (`npm test`).
- **Server**: the renderer is tested with a fake `soffice` (a small Node script writing a
  PDF, sleeping past the timeout, or failing), covering available / unavailable, timeout and
  kill, temp-folder cleanup, and the concurrency limit. `pickSlides` and the generate-body
  validation are tested.
- **Routes**: tested with an injected renderer (outline first, then pdf or unavailable, and
  page-count mismatch).
- **Client logic**: pure functions are tested: `withKeptSlides`, `aiOutline`, kept-slide
  re-import validation, and the "All slides" target filter.
- **Real check**: the quickstart walkthrough in a real browser with LibreOffice installed.

**Target Platform**: developer machine (Windows 11), API `127.0.0.1:3019`, Vite
`127.0.0.1:3018`; the hosted container is noted for the hosting feature (research R10).

**Project Type**: web application (SPA + API server)

**Performance Goals**:
- Picker numbers and titles in < 3 s for a 30 MB .pptx.
- Previews in < 60 s for a 44-slide deck, with a cold LibreOffice start.
- A 20-slide selection done in < 30 s (SC-001).
- A deck with 30 kept slides opens in < 5 s (SC-005).
- The rebuild time scales with ticked slides only (SC-002).

**Constraints**:
- Nothing of a kept slide reaches the AI (FR-006, clarify Q2).
- The file never leaves our server (FR-009, clarify Q1).
- At most 2 conversions at once, 180 s timeout, each in its own temp folder and LibreOffice
  profile, with macros and remote content blocked; always cleaned up.
- No slide content, titles or file names in logs (FR-020).
- With no converter, PowerPoint imports work exactly as today (FR-010, FR-011).

**Scale/Scope**:
- Files ≤ 80 slides (the existing PDF slide cap).
- 1 new route and 1 changed route.
- 1 new server module (`server/slide-render/`).
- The import dialog gains a slide list.
- Small changes in the runtime, the editor rail and actions, export and re-import.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by Default | The new route is behind the session and CSRF (router default; no allow-list change). An uploaded file is processed in an isolated temp folder with a fresh LibreOffice profile: macros at "very high", linked and remote content blocked, timeout and kill. A person only gets pictures of the file they sent. | Pass |
| II. Pluggable Boundaries | The converter sits behind `createSlideRenderer(config)` (`libreoffice` \| `none`), chosen by configuration (`STORYMOTION_SOFFICE`, `STORYMOTION_SLIDE_RENDERER`). Feature code only calls `available()` / `toPdf()`. | Pass |
| III. Test-First Server Logic | Renderer, route, `pickSlides`, body validation and `keptCount` get `node --test` tests first. No new authorization rule (same-user only, existing tests cover the session requirement; a test proves `/api/rich/pptx-outline` refuses no session). | Pass |
| IV. Lean Stack | No new npm package. LibreOffice is a new **optional system tool**. This is a deviation and is justified below (Complexity Tracking). | Pass with justification |
| V. User Work Is Never Lost | Kept slides are saved, versioned and exported like any slide. No storage format change needs a migration (an optional field; older decks unaffected). Cancelling keeps what is placed. | Pass |
| VI. Observability & Audit | `slides_rendered` structured log line (no content). `deck_generated` gains `keptCount`, so statistics count real AI work. No admin action is added. | Pass |

**Post-design re-check (after Phase 1)**: still passes. The contracts add no public route,
no secret and no admin action. The data model needs no migration. The only deviation is the
one recorded below.

## Project Structure

### Documentation (this feature)

```text
specs/007-keep-original-slides/
├── plan.md              # This file
├── research.md          # Phase 0 (R1–R10)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── http-api.md      # Phase 1
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── slide-render/
│   ├── index.cjs            # NEW createSlideRenderer(config): libreoffice | none
│   ├── libreoffice.cjs      # NEW soffice run: temp folder, own profile, timeout/kill, queue (2)
│   └── profile.cjs          # NEW registrymodifications.xcu (macros very high, no remote content)
├── rich-deck.cjs            # pickSlides(slides, rebuild); generateRichStream honours rebuild/titleFromFile;
│                            # pptxOutline(buffer) (n, label, title)
├── routes/ai.cjs            # NEW POST /api/rich/pptx-outline (NDJSON); generate body validation
├── routes/decks.cjs         # deck_generated detail.keptCount
├── config.cjs               # soffice path / renderer choice (STORYMOTION_SOFFICE, STORYMOTION_SLIDE_RENDERER)
└── app.cjs                  # pass the renderer to aiRoutes

app/storymotion/
├── StoryMotionApp.tsx       # import dialog: slide picker for pptx / pdf-slides; start with rebuild/keep
├── rich/
│   ├── SlidePicker.tsx      # NEW the list: previews, tick boxes, tick/untick all, counts, large preview
│   ├── sourceSlides.ts      # NEW load picker data: pptx outline stream + PDF drawing; PDF read up front
│   ├── pdfSource.ts         # drawPdfPages(data, width) for converted PDFs; kept pictures at 2400 px
│   ├── client.ts            # RichRequest.keep / rebuild; titleFromFile; aiOutline in generateRichSlide
│   ├── deck.ts              # withKeptSlides, aiOutline, isKept
│   ├── useRichGeneration.ts # keep/rebuild on run and regenerate; no request when nothing to rebuild
│   ├── shell.ts             # RichSlide.original; runtime: ipx-original slide + ipx-showing-original stage
│   └── importHtml.ts        # re-import original (validated)
├── RichEditor.tsx           # "Original" badge; no retry/text/AI edit on kept slides; "All slides" skips them
└── __tests__/
    ├── slide-render.test.ts       # NEW
    ├── keep-original.test.ts      # NEW (pickSlides, generate body, pptx-outline route, keptCount)
    └── kept-slides-client.test.ts # NEW (withKeptSlides, aiOutline, re-import, edit targets)

.env.example                 # STORYMOTION_SOFFICE, STORYMOTION_SLIDE_RENDERER
docs/ROADMAP.md              # hosting: install libreoffice-impress + fonts in the container
```

**Structure Decision**: the existing web application layout (`app/` + `server/`). The only
new folder is `server/slide-render/`, the boundary for the converter (Constitution II).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| New system tool (LibreOffice `soffice`), Principle IV | Only a real office suite draws a PowerPoint faithfully (charts, masters, SmartArt). Clarify Q1 requires the file to stay on our server. | Microsoft 365 conversion (sends files out, needs Entra); own XML renderer (005 R3: large, fragile); asking people for a second PDF upload (rejected in clarify). The tool is optional: without it the app runs as today, and it is found by configuration like the Chrome / Edge binary used for export. |
