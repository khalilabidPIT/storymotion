---

description: "Tasks for 007-keep-original-slides"
---

# Tasks: Keep original slides on import

**Input**: Design documents from `specs/007-keep-original-slides/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/http-api.md](contracts/http-api.md),
[quickstart.md](quickstart.md)

**Tests**: Included. Constitution III requires test-first server logic (`node --test`), and
the plan lists the new test files. Write each test task first and see it fail before the
matching implementation task.

**Organization**: Tasks are grouped by user story so each story can be built and checked on
its own (Constitution III). Everything both P1 stories share (the kept-slide shape, the deck
drawing, the picker component, page drawing and the generation merge) is in Phase 2, so Story
1 (PDF) and Story 2 (PowerPoint) each only wire their own file type. Story 1 ships without
LibreOffice; Story 3 makes kept slides safe in the editor, re-import and statistics.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1, US2, US3 (from spec.md)
- Paths are from the repository root. Tests live in `app/storymotion/__tests__/` and run with
  `npm test` (`node --test "app/storymotion/__tests__/*.test.ts"`); server tests there import
  the `.cjs` modules directly, like the existing `rich.test.ts` and `pdf.test.ts`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: configuration for the converter and the folder for the new boundary.

- [X] T001 Add `STORYMOTION_SOFFICE` (path to `soffice` / `soffice.exe`, optional) and `STORYMOTION_SLIDE_RENDERER` (`libreoffice` | `none`, default `libreoffice`) with comments to `.env.example`, next to `STORYMOTION_BROWSER`
- [X] T002 Read both settings in `server/config.cjs` into `config.slideRender = { renderer, soffice }` (unknown renderer value → startup error, like other enum settings); test the defaults and the refusal of a bad value in a new `app/storymotion/__tests__/slide-render.test.ts`
- [X] T003 [P] Create the module folder `server/slide-render/` with `index.cjs`, `libreoffice.cjs`, `profile.cjs` stubs (filled in US2)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: what both P1 stories need: the kept-slide shape, the pure helpers, the way the
deck draws a kept slide, the slide picker, page drawing and kept slides in generation.

**⚠️ CRITICAL**: no user story work can begin until this phase is complete.

### Tests (write first)

- [X] T004 [P] Create `app/storymotion/__tests__/kept-slides-client.test.ts` with failing tests for, in `app/storymotion/rich/deck.ts`:
  - `isKept(slide)`: true only when `slide.original` is set;
  - `keptSlide({ fileName, n, label, title, picture })`: returns `{ slide, assetId, dataUrl }` with id `o-<8 hex>-<n>`, `status: "ready"`, title or `"Slide {label}"`, html exactly `<img class="ipx-original-img" data-ipx-asset="orig-<8 hex>-<n>" alt="Original slide {label} of {fileName}">` (alt text HTML-escaped), no brief/figures;
  - `withKeptSlides(deck, rebuild, keep)`: the i-th plan slide goes to source position `rebuild[i]`, each kept slide at its own `n`, ascending order; fewer plan slides than `rebuild` leaves those positions out; kept pictures added to `deck.assets`; calling it again after a second `plan` event does not duplicate kept slides;
  - `aiOutline(deck)`: titles and indexes computed without kept slides (retry `outline`/`index`).
- [X] T005 Add failing runtime tests to `app/storymotion/__tests__/kept-slides-client.test.ts` proving that `buildDeckHtml` output for a deck with a kept slide marks that slide `ipx-original`, and that `RUNTIME_JS` contains the `ipx-showing-original` stage toggle and no fit/zoom pass for `ipx-original` slides
- [X] T006 Add failing tests to `app/storymotion/__tests__/kept-slides-client.test.ts` for the picker state helpers in `app/storymotion/rich/sourceSlides.ts`: `pickerCounts(slides)` (rebuilt / kept), `setAll(slides, choice)` (never sets `keep` on a slide with `keepable: false`), `requestParts(slides)` → `{ rebuild, keepNs, titleFromFile }`, and `nothingToRebuild(slides)`

### Implementation

- [X] T007 Add `original?: { fileName: string; n: number; label: number }` to `RichSlide` in `app/storymotion/rich/shell.ts`, with a comment pointing to data-model.md
- [X] T008 Implement `isKept`, `keptSlide`, `withKeptSlides`, `aiOutline` in `app/storymotion/rich/deck.ts` (pure, no DOM) so T004 passes
- [X] T009 In `app/storymotion/rich/shell.ts` (`buildDeckHtml` and `RUNTIME_JS`): add class `ipx-original` to slides with `original`; CSS for `.ipx-original` (no padding, black background) and `.ipx-original-img` (`width:100%;height:100%;object-fit:contain`); skip the fit/zoom and entrance animation for those slides; toggle `ipx-showing-original` on the stage when the current slide is kept, and CSS under it hiding the ambient layer, grid, top bar, dots and footer rail. Keyboard, click and swipe navigation unchanged. T005 passes
- [X] T010 Check that the dashboard thumbnail path (first slide drawn through the runtime) shows a kept first slide correctly; no code change expected, fix in `app/storymotion/rich/shell.ts` only if it does not
- [X] T011 [P] In `app/storymotion/rich/pdfSource.ts`: add `drawPdfPages(data: ArrayBuffer, width: number, pages?: number[])` returning JPEG data URLs (reuses the existing pdf.js loading), and `keptPicture(data, n)` drawing page `n` at 2400 px wide, JPEG quality 0.85; `readPdf` behaviour unchanged
- [X] T012 Create `app/storymotion/rich/sourceSlides.ts` with the `SourceSlide` type from data-model.md (`n`, `label`, `title`, `preview?`, `keepable`, `choice`) and the pure helpers from T006. T006 passes
- [X] T013 Create `app/storymotion/rich/SlidePicker.tsx`: a scrollable list of rows (number, title or "Slide {label}", preview or a placeholder with number and title, "Rebuild with AI" tick box); "Tick all" / "Untick all"; the counter "{r} rebuilt · {k} kept"; a click on a preview opens a large preview (a `largePreview(n)` callback returning a data URL) in a dialog; a non-keepable slide shows "Preview not available — this slide can only be rebuilt" with its tick box locked on; when nothing can be kept, one line "Previews not available — slides can only be rebuilt"; with nothing ticked, a line says no slide will be rebuilt. Accessible labels on every tick box; styles in the existing app stylesheet used by the import dialog
- [X] T014 In `app/storymotion/rich/client.ts`: add `keep?: Array<{ n; label; title; picture }>` and `rebuild?: number[]` to `RichRequest`, and send `titleFromFile: true` in the generate body when slide 1 is kept
- [X] T015 In `app/storymotion/rich/useRichGeneration.ts`: on the `plan` event apply `withKeptSlides(deck, rebuild, keep)` (kept pictures come ready in `keep`, so they never wait on the AI); progress counts only rebuilt slides; when `rebuild` is empty build the deck from kept slides alone and send no request; "Regenerate deck" in the same session reuses the same `keep` / `rebuild`; on cancel keep the kept slides already placed; when slide 1 is kept, the deck title falls back to the file name

**Checkpoint**: a hand-built deck containing a kept slide renders correctly in the editor and
in presenting mode; the picker and the generation merge work with any source.

---

## Phase 3: User Story 1 - Choose which slides to rebuild (PDF) (Priority: P1) 🎯 MVP

**Goal**: for a PDF read as a slide deck, the import dialog lists every page with a preview
and a tick box; only ticked pages go to the AI; unticked pages become kept slides at their
places.

**Independent Test**: quickstart steps 1–6: import a 6-page PDF, untick pages 2 and 5,
rebuild; 6 slides in order, 2 and 5 are the PDF pages, the request holds 4 pages only. Untick
all: deck of originals with no `/api/rich/generate` request. Untick page 1: title from the
file name.

### Tests for User Story 1 (write first)

- [X] T016 [US1] Create `app/storymotion/__tests__/keep-original.test.ts` with failing tests for the server side of the PDF path in `server/rich-deck.cjs`: with `titleFromFile: true`, the `plan` event title is `""` and no prompt contains the first page's title; with `pdf.pages` holding pages `n = 1, 3, 4, 6`, the plan lists 4 slides with ids `s1…s4` in that order (use the existing fake LLM from `rich.test.ts` / `helpers/`); `titleFromFile` that is not a boolean → `400 invalid_body`

### Implementation for User Story 1

- [X] T017 [US1] In `server/rich-deck.cjs` `generateRichStream`: accept `titleFromFile` for the pdf and pptx paths, set the plan title to `""` and keep the first slide's title out of every prompt when it is true; keep `pdf.pages` numbering as sent. Validate `titleFromFile` as boolean in the generate body handler in `server/routes/ai.cjs`. T016 passes
- [X] T018 [US1] In `app/storymotion/rich/sourceSlides.ts`: add `loadPdfSlides(file)` which calls `readPdf` once when the file is chosen and returns `{ read: PdfSource, slides }` with the 1600 px page renders as previews, all keepable (only when the mode is `"slides"`; a document PDF returns `null` so no picker is shown)
- [X] T019 [US1] In `app/storymotion/rich/client.ts`: add `read?: PdfSource` to the pdf `RichSource`; when building the generate body for a PDF, send only the pages whose `n` is in `rebuild` and reuse `read` instead of reading the file again
- [X] T020 [US1] In `app/storymotion/StoryMotionApp.tsx` import dialog: when a PDF is chosen, call `loadPdfSlides` immediately (show the existing reading progress), render `SlidePicker` next to the template choice when it returns slides, keep the picker state, draw kept pages with `keptPicture` at start and start generation with `keep` / `rebuild` / `read`; with nothing ticked, the start button builds originals only; a document PDF shows the dialog exactly as today
- [X] T021 [US1] Run `npm test`, `npx tsc --noEmit` and quickstart steps 1–6 with the `storymotion-run` skill (headless Chrome, screenshots); confirm in the API log that the `deck` activity call shows `slideCount: 4`; note the time from choosing the file to starting (SC-001)

**Checkpoint**: PDF slide decks can keep pages; PowerPoint imports are untouched.

---

## Phase 4: User Story 2 - Keep original PowerPoint slides (Priority: P1)

**Goal**: a PowerPoint without editing data gets the same picker; the server converts it to a
PDF with LibreOffice for previews and kept-slide pictures; unticked slides never reach the AI.

**Independent Test**: quickstart steps 7–9: titles appear within seconds and can be ticked at
once, previews fill in, hidden slide 6 is not listed (numbers 1–5, 7–10); kept slides 3 and 7
match PowerPoint; with a wrong `STORYMOTION_SOFFICE`, slides show "Preview not available" and
rebuild works as today.

### Tests for User Story 2 (write first)

- [X] T022 [P] [US2] Create `app/storymotion/__tests__/helpers/fake-soffice.cjs`: a Node script that behaves like `soffice --headless --convert-to pdf --outdir <dir> <file>` and, driven by an env var, writes a small valid PDF with N pages, exits non-zero, sleeps past the timeout, or writes nothing; it records the `-env:UserInstallation` argument it received
- [X] T023 [P] [US2] Add failing tests to `app/storymotion/__tests__/slide-render.test.ts` for `server/slide-render/`:
  - `createSlideRenderer({ renderer: "none" })`: `available()` false, `toPdf` rejects with `RenderUnavailable`;
  - `libreoffice` with a missing binary: `available()` false;
  - with the fake: returns the PDF bytes; each call uses its own temp folder and profile (`-env:UserInstallation=file:///…`), and the profile holds `registrymodifications.xcu` with macro security very high and remote/linked content blocked;
  - timeout (shortened in the test) kills the process and rejects with `RenderTimeout`; an aborted `signal` kills it too;
  - the temp folder is gone after success, failure, timeout and abort;
  - at most 2 conversions run at once; the third waits and then runs;
  - a non-zero exit or no output rejects with `RenderFailed`.
- [X] T024 [P] [US2] Add failing tests to `app/storymotion/__tests__/keep-original.test.ts` for `server/rich-deck.cjs`:
  - `pptxOutline(buffer)` returns visible slides only with `n` (visible position), `label` (file position counting hidden slides) and `title` (build a small .pptx with a hidden slide using the helpers the pptx tests already use);
  - `pickSlides(slides, rebuild)` keeps only listed positions, in source order;
  - `generateRichStream` with `rebuild: [1, 3]` never puts the title, text, pictures or notes of the other slides into any prompt (capture prompts with the fake LLM) and the `plan` event lists 2 slides `s1, s2`.
- [X] T025 [P] [US2] Create `app/storymotion/__tests__/pptx-outline-route.test.ts` with failing route tests for `server/routes/ai.cjs`, using the test app with an injected fake renderer:
  - `POST /api/rich/pptx-outline` without a session → 401; without the CSRF header → refused as other POST routes;
  - missing file → `400 missing pptx`; not a PowerPoint → `400 invalid_pptx`;
  - the `outline` event is the first line and is sent before the renderer resolves; then `pdf` with `pages == slides.length`;
  - renderer unavailable → `unavailable/no_renderer`; renderer failure → `failed`; timeout → `timeout`; page count differs → `mismatch`; more than 80 pages → `too_many`;
  - a `slides_rendered` log line with `{ pages, ms, outcome }` and no file name or titles (capture the logger);
  - closing the request aborts the renderer (`signal.aborted`);
  - `POST /api/rich/generate` with `rebuild`: not an array, duplicates, out of range or unsorted → `400 invalid_rebuild`; `[]` → `400 nothing_to_rebuild`; missing → all slides as today.

### Implementation for User Story 2

- [X] T026 [P] [US2] Implement `server/slide-render/profile.cjs`: `writeProfile(dir)` writes `user/registrymodifications.xcu` (macro security level very high, no update check, no first-start wizard, block untrusted referer links / no external graphic links) and returns the `file:///` URL for `-env:UserInstallation` (forward slashes, encoded, works on Windows drive paths)
- [X] T027 [US2] Implement `server/slide-render/libreoffice.cjs`: find the binary (`config.soffice`, else `C:\Program Files\LibreOffice\program\soffice.exe` on Windows, else `soffice` / `libreoffice` on PATH); `toPdf(buffer, { signal })` creates `os.tmpdir()/storymotion-render-<uuid>/`, writes `in.pptx`, writes the profile, runs `soffice --headless --norestore --nologo --convert-to pdf --outdir <dir> in.pptx` with `execFile` (no shell), 180 s timeout, kills the process tree on timeout or abort, reads `in.pdf`, deletes the folder in `finally`; a queue limits running conversions to 2; error classes `RenderUnavailable`, `RenderFailed`, `RenderTimeout`
- [X] T028 [US2] Implement `server/slide-render/index.cjs`: `createSlideRenderer(config)` returning `{ available(), toPdf() }` for `libreoffice` or `none`, re-exporting the error classes. T023 passes
- [X] T029 [US2] In `server/rich-deck.cjs`: add `pptxOutline(buffer)` (reuses the slide reading and the `show="0"` filter in `extractPptx`, adds `label`) and `pickSlides(slides, rebuild)`; in `generateRichStream` apply `pickSlides` right after extraction and before planning, tracing, pictures or any prompt; export both. T024 passes
- [X] T030 [US2] In `server/routes/ai.cjs`: add `POST /api/rich/pptx-outline` (NDJSON, same body limit as `/api/rich/generate`): validate the file, send `outline` at once, then `ping` every 10 s while `renderer.toPdf` runs, then `pdf` (base64, `pages` counted from the PDF) or `unavailable` with the reason; check page count against the outline (`mismatch`) and against `MAX_PDF_SLIDES` (`too_many`); abort the conversion when the request closes; log `slides_rendered`. Validate `rebuild` in the generate handler (`invalid_rebuild`, `nothing_to_rebuild`). Add both to the route list comment at the top of the file
- [X] T031 [US2] In `server/app.cjs`: create the renderer with `createSlideRenderer(config.slideRender)` (or an injected one for tests) and pass it to `aiRoutes({ …, renderer })`; log once at startup whether slide pictures are available (no path in the log). T025 passes
- [X] T032 [US2] In `app/storymotion/rich/client.ts`: add `streamPptxOutline(file, { signal, onOutline, onPdf, onUnavailable })` reading the NDJSON stream (reuse the existing NDJSON reader of `generateRich`), and send `rebuild` in the pptx generate body
- [X] T033 [US2] In `app/storymotion/rich/sourceSlides.ts`: add `loadPptxSlides(file, update)` which shows numbers and titles from the `outline` event at once (`keepable: false` until the PDF arrives), then draws thumbnails at 480 px with `drawPdfPages` and marks slides keepable; on `unavailable`, all slides stay non-keepable; keep the PDF bytes so the large preview draws a page at 1600 px on demand and `keptPicture` draws kept pages at 2400 px at start. Because a slide only becomes keepable once the PDF is there, a person who starts early rebuilds every slide; that is the intended behaviour
- [X] T034 [US2] In `app/storymotion/StoryMotionApp.tsx`: for a .pptx without StoryMotion editing data (after the existing `/api/rich/open-pptx` check returns `html: null`), call `loadPptxSlides` and show `SlidePicker` the same way as for PDF; starting before previews are ready is allowed; cancel the outline stream when the dialog closes or the file changes; a .pptx with editing data opens as today with no picker
- [X] T035 [US2] Install LibreOffice locally (`winget install TheDocumentFoundation.LibreOffice`), then run `npm test`, `npx tsc --noEmit` and quickstart steps 7–9 with the `storymotion-run` skill; compare kept slides with the source slides side by side (SC-003) and note any font substitution; record the outline time, the preview time and the rebuild time against the plan targets (SC-001, SC-002)
  - Done 2026-11-17 with LibreOffice 26.8.3: 5-slide test file (1 hidden) converted in ~7 s, 4 pages = 4 outline slides; Capgemini template (44 slides) in ~27 s, 44 pages. Previews in the picker after ~8.5 s. Kept slides 1 and 5 identical to the source; rebuild of 2 slides sent `rebuild [2,3]` with `titleFromFile`; no temp folders or soffice processes left. 411/411 tests, tsc clean.

**Checkpoint**: PowerPoint and PDF imports both keep slides; without LibreOffice PowerPoint
imports behave as before.

---

## Phase 5: User Story 3 - Kept slides behave like any other slide (Priority: P2)

**Goal**: kept slides are saved, presented and exported, labelled "Original", protected from
AI actions, unchanged by template changes, and counted in statistics.

**Independent Test**: quickstart steps 10–15: rail badge and no ↻; "Edit text" off; "This
slide" AI chat refused; "All slides" edits only rebuilt slides; Brand changes leave kept
slides alone; present, reload, reopen, export to HTML and PowerPoint and reopen both; retry
outline has no kept titles.

### Tests for User Story 3 (write first)

- [X] T036 [P] [US3] Add failing tests to `app/storymotion/__tests__/kept-slides-client.test.ts`:
  - re-import (`app/storymotion/rich/importHtml.ts`): a slide with a valid `original` and the single-picture html stays kept; `fileName` outside 1–255 chars, non-integer or < 1 `n`/`label`, or html other than the single `ipx-original-img` picture → `original` dropped (normal slide);
  - `aiEditTargets(deck, scope, currentIndex)` in `app/storymotion/rich/deck.ts`: "All slides" skips kept slides, and the "This slide" scope on a kept slide returns a refusal;
  - the `generateRichSlide` request built from a deck with kept slides carries `aiOutline(deck)` (no kept titles, index without kept slides).
- [X] T037 [P] [US3] Add a failing test to `app/storymotion/__tests__/keep-original.test.ts` proving that `PUT /api/decks/:id` with `checkpoint: "generated"` records `deck_generated` with `detail.keptCount` equal to the slides with `original`, `0` for a deck without them, and `detail.slideCount` still the total slide count
- [X] T038 [P] [US3] Add a failing test to `app/storymotion/__tests__/pptx-export.test.ts` proving that a deck with a kept slide exports that slide as one full-slide picture (no separate layers) and that the embedded deck HTML keeps `original`

### Implementation for User Story 3

- [X] T039 [US3] In `server/routes/decks.cjs`: compute `keptCount` from `content.slides` (slides with an `original` object) and add it to the `deck_generated` detail; `slideCount` stays the total. The admin statistics count AI work from `activity_calls` (already only rebuilt slides), so `server/admin/stats.cjs` does not change (data-model.md "Usage event"). T037 passes
- [X] T040 [US3] In `app/storymotion/rich/importHtml.ts`: carry `original` through re-import of HTML exports and StoryMotion .pptx exports, with the validation from data-model.md (drop `original` when invalid). T036 re-import cases pass
- [X] T041 [US3] In `app/storymotion/rich/deck.ts` and `app/storymotion/rich/client.ts`: add `aiEditTargets`; make `generateRichSlide` (retry) build `outline` and `index` with `aiOutline(deck)`. T036 passes
- [X] T042 [US3] In `app/storymotion/RichEditor.tsx`: show an "Original" badge on kept slides in the rail and the slide header (tooltip: source file name and number from `original`); hide ↻ retry, turn off "Edit text", hide figure and redraw actions on kept slides; use `aiEditTargets` for AI chat so "This slide" on a kept slide shows the message "This is an original slide; AI changes are off for it" and "All slides" skips kept slides; keep move and delete
- [X] T043 [US3] Check `server/pptx-export.cjs` and the HTML export path with T038: a kept slide is captured as one picture with no layer split (skip `ipx-original` slides in any per-element layering); fix only what the test shows. T038 passes
- [X] T044 [US3] Check Brand panel changes (colours, font, logo, template switch) in `app/storymotion/RichEditor.tsx` / `app/storymotion/rich/shell.ts` never rewrite a kept slide's html or assets (FR-017); add a guard where slides are re-themed if needed
- [X] T045 [US3] Run `npm test`, `npx tsc --noEmit` and quickstart steps 10–15 with the `storymotion-run` skill
  - Done 2026-11-17: 417/417 tests, tsc clean. Browser (real AI, fileA.pdf, kept 2 and 5): badges and no retry on kept slides; Edit text off; "This slide" chat refused with no request; brand accent + font change left kept slide pixels identical; "All slides" sent 4 edits, none kept; saved deck keeps both originals; HTML and PowerPoint exports re-open with both kept; in the .pptx each kept slide is 1 picture with no entrances. T043 needed no fix. T044 found and fixed: leaving Edit text mode read every slide's html back from the page, so a kept slide's html could be rewritten; serialize and captureInlineEdits now skip kept slides. Step 15 (retry) covered by the aiOutline unit test (needs a failed slide to drive in the browser).

**Checkpoint**: all three stories work; kept slides survive save, reload, present and both
exports.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T046 [P] In `docs/ROADMAP.md`, add to the hosting backlog item: the container installs `libreoffice-impress`, `fonts-crosextra-carlito`, `fonts-crosextra-caladea`, `fonts-ubuntu`, `fonts-liberation2`, and sets `STORYMOTION_SOFFICE` if needed
- [X] T047 [P] Check that no log line added by this feature contains a file name, title or bytes (FR-020); confirm `pptxBase64` stays in the redaction list in `server/log.cjs`
- [X] T048 Run quickstart step 16 (portrait PDF: no picker, outlined as today) and step 17 (30 kept slides open in < 5 s, small print readable full screen, SC-005); note the saved deck size
  - Done 2026-11-17: portrait 3-page PDF shows no slide list (outlined as today). 30-slide PDF, all kept: editor ready in 2.7 s with no generate request; pictures 2400 px wide, small print sharp at 1920×1080. Saved deck: 30 JPEG pictures, 2.1 MB in total (max 78 KB each), 11 KB of deck data. Dashboard thumbnail (T010) shows the original first slide.
- [X] T049 Re-run the earlier import checks with every slide ticked (SC-006): `npm test` (existing `rich.test.ts`, `pdf.test.ts`, `import-html.test.ts`, `pptx-*.test.ts` unchanged and passing), `npx tsc --noEmit`, `npm run build`
- [X] T050 Mark the quickstart and the tasks done, update the feature row in `docs/ROADMAP.md`, and commit on branch `007-keep-original-slides` (no merge or push without asking)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **US1 (Phase 3)** and **US2 (Phase 4)**: both only after Foundational; neither needs the
  other. They touch the same files in a few places (`client.ts`, `sourceSlides.ts`,
  `StoryMotionApp.tsx`, `routes/ai.cjs`, `keep-original.test.ts`), each in its own function, so
  run them one after the other or merge carefully.
- **US3 (Phase 5)**: after Foundational; meaningful to check once US1 or US2 can produce kept
  slides.
- **Polish (Phase 6)**: after the stories you ship.

### Within each story

- Test tasks first, and they must fail before the implementation task.
- Server: renderer (T026–T028) → `rich-deck.cjs` (T029) → route (T030) → app wiring (T031).
- Client: `pdfSource.ts` → `sourceSlides.ts` → `SlidePicker.tsx` → `client.ts` →
  `useRichGeneration.ts` → `StoryMotionApp.tsx`.

### Parallel opportunities

- T003 alongside T001–T002.
- T004 alongside T011 (different files); T005 and T006 follow T004 in the same test file.
- T022–T025 together (four different files).
- T026 (profile) alongside T029 (rich-deck) once their tests exist.
- T036–T038 together (three different files).
- T046 and T047 together.

---

## Parallel Example: User Story 2

```text
Task: "T022 fake soffice helper in app/storymotion/__tests__/helpers/fake-soffice.cjs"
Task: "T023 renderer tests in app/storymotion/__tests__/slide-render.test.ts"
Task: "T024 pptxOutline / pickSlides tests in app/storymotion/__tests__/keep-original.test.ts"
Task: "T025 route tests in app/storymotion/__tests__/pptx-outline-route.test.ts"
```

---

## Implementation Strategy

### MVP first (User Story 1)

1. Phase 1 and Phase 2.
2. Phase 3 (PDF picker), then stop and check quickstart steps 1–6.
3. This works with no LibreOffice installed.

### Incremental delivery

1. Setup + Foundational → kept slides can be drawn, picked and merged.
2. US1 → PDF imports can keep pages (MVP).
3. US2 → PowerPoint imports can keep slides (needs LibreOffice; without it, as today).
4. US3 → editor guards, re-import, statistics; needed before release.
5. Polish → hosting notes, full quickstart, SC-005 / SC-006.

---

## Notes

- [P] = different files, no dependency on an unfinished task.
- Commit after each phase (constitution workflow).
- Nothing of a kept slide may reach an AI request (FR-006): T016, T024 and T036 are the
  guards; keep them strict.
