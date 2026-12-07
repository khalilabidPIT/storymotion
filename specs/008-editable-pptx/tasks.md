---

description: "Task list for 008-editable-pptx"
---

# Tasks: Editable, lighter PowerPoint export

**Input**: Design documents from `specs/008-editable-pptx/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)

**Tests**: Required. Constitution III asks for `node --test` tests on server logic, written
first where practical. Tests live in `app/storymotion/__tests__/`. Real-browser tests skip
without Chrome or Edge, like the existing export tests.

**Organization**: tasks are grouped by user story. R-numbers refer to [research.md](research.md).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US4 from spec.md

---

## Phase 1: Setup

**Purpose**: The new module folder and a shared test deck.

- [X] T001 Create `server/pptx/` with stub modules `capture.cjs`, `drawingml.cjs`, `package.cjs`, `fonts.cjs`, `report.cjs` and `size.cjs`. Each exports the functions named in [plan.md](plan.md) (Project Structure) as stubs that throw "not implemented". Export output does not change.
- [X] T002 [P] Create the synthetic export deck in `app/storymotion/__tests__/helpers/export-fixture.ts`. It builds a deck with `buildDeckHtml` (from `app/storymotion/rich/shell.ts`) and has these slides:
  1. a `.kicker` with `<b>01</b>`, a `.title` with a `.grad` phrase, and a `.lead`;
  2. a `ul.list`, a `ul.checks`, and three `.card` elements in `.cols-3` with `data-reveal`;
  3. a `<table>` and a `.metric` with `data-count`;
  4. a paragraph covered by an absolutely positioned div, an `.icon` holding an emoji, and a paragraph with `filter: blur(2px)`;
  5. an inline `<svg>` with two paths that draw in (stroke-dashoffset keyframes), plus a `<text>` label;
  6. a scripted demo: `ipx.onEnter` types into a `.panel` after 300 ms;
  7. a kept original slide (`original` + asset);
  8. a `.shot` figure using an asset that slide 1 also uses;
  9. text only: an `.h2` and a `.lead`, with no backgrounds, borders or SVG.

  The deck also gets a `look` whose fonts carry `substitutes` (e.g. Arimo standing in for Arial), and a template id and version the test can resolve.

---

## Phase 2: Foundational (blocking)

**Purpose**: Measure today's sizes before anything changes. Add the mode to the route and
client without changing any output.

**⚠️ CRITICAL**: T006 (baseline) must be done before any task that changes the exported file (T028 onwards and every Editable task).

- [X] T003 [P] Write tests for `sizeReport` in `app/storymotion/__tests__/pptx-report.test.ts`:
  - a pptxgenjs-made buffer has bytes per category (frame, art, layers, segments, finished, svg, video, deck, xml);
  - categories come from part paths and picture names;
  - the totals add up;
  - the CLI prints a table for a file path.
- [X] T004 Implement `sizeReport(buffer)` and the CLI (`node server/pptx/size.cjs <file.pptx>`) in `server/pptx/size.cjs` (R1).
- [X] T005 In `server/pptx-export.cjs`, write one `pptx_exported` line through `server/log.cjs` after each export: `{ mode, slides, bytes, ms, parts }` from `sizeReport`, with no title or text (contracts/http-api.md).
- [X] T006 **Baseline.** On the current export (before T028), export the brake-disc deck (14 slides) and the Crosslync deck (58 slides) from the running app. Run `node server/pptx/size.cjs` on both files and note each export's `ms` from the log line. Fill the appendix table in `specs/008-editable-pptx/research.md`. The decks are in the user's local data; ask the user if they are not reachable.
- [X] T007 [P] Write route tests in a new `app/storymotion/__tests__/pptx-export-route.test.ts`, with an injected exporter (as in `pptx-outline-route.test.ts`):
  - `mode: "other"` → `400 { error: "invalid_mode" }` before streaming;
  - a missing mode reaches the exporter as `"editable"`;
  - the `file` event carries `data`, `bytes` and `report`;
  - Cancel still records `abandoned`.
- [X] T008 Change the export route and exporter interface:
  - In `server/routes/ai.cjs`, validate `mode`. Pass `{ html, title, mode }` and a `templateLook(templateId, version)` lookup over `store.templates` to the exporter. Emit `{ type: "file", data, bytes, report }`.
  - `exportPptx` in `server/pptx-export.cjs` resolves with `{ file, report }`. For now the report is `{ mode, bytes }` only, and both modes run today's capture.
  - Update the existing callers and the tests in `app/storymotion/__tests__/pptx-export.test.ts` to the new return shape.
- [X] T009 [P] In `app/storymotion/rich/client.ts`:
  - `exportPptx(html, title, onProgress, signal, mode = "editable")` resolves with `{ file, report }`;
  - add the `ExportReport` type (data-model.md).

  In `app/storymotion/RichEditor.tsx`, use `.file` for the download.

**Checkpoint**: the export behaves exactly as before, the baseline is recorded, and the route carries the mode.

---

## Phase 3: User Story 1 — Edit the exported text in PowerPoint (P1) 🎯 MVP

**Goal**: In Editable mode, every text block that can be shown faithfully is a native text box in the template's fonts. The text is gone from the pictures, and it animates with its element.

**Independent Test**: Export the fixture, and the brake-disc deck, in Editable mode. In PowerPoint, edit a headline, a paragraph, a bullet, a card label and a table cell. Play the slideshow and check that text enters with its cards. Quickstart steps 1–2 and 4–11.

### Tests for User Story 1 (write first, see them fail)

- [X] T010 [P] [US1] Write DrawingML tests in `app/storymotion/__tests__/pptx-drawingml.test.ts`:
  - px → EMU (5715) and px → pt (0.45);
  - run properties: `sz`, `b`, `i`, `u`, `strike`, `cap="all"`, `spc`;
  - an rgba colour gives an `alpha`;
  - `linear-gradient` angle → `a:lin ang`: 90deg → 0, 180deg → 5400000, plus the first-stop fallback;
  - bullets: `buChar` • / ✓, `buAutoNum`, `buClr`, `marL` / `indent`;
  - `lnSpc spcPts` and `spcBef`;
  - `algn`;
  - `noAutofit` with zero insets;
  - `wrap="none"` only when `noWrap` is set; a one-line paragraph or card text without `noWrap` keeps `wrap="square"`;
  - width slack grows per alignment and is clamped to the stage (R6);
  - the vertical offset formula (R6);
  - `Text:` names cut to 40 characters;
  - XML escaping.
- [X] T011 [P] [US1] Write font tests in `app/storymotion/__tests__/pptx-fonts.test.ts` (R7, spec FR-007):
  - a Brand panel font wins for every role;
  - an uploaded template's `substitutes[role]` beats `fonts[role]`;
  - built-in tokens: the first family is written as it is, even a non-Office font such as Inter;
  - fallback Arial / Consolas only when nothing resolves (unknown template id, empty tokens);
  - metric-compatible pairs give no note, other replacements give `font-metrics`;
  - non-Office fonts give `font-not-office`.
- [X] T012 [P] [US1] Write `insertNative` tests in `app/storymotion/__tests__/pptx-package.test.ts` (R8):
  - each native element goes right after the last picture of its layer (static before layers);
  - a text-only layer goes in the right place;
  - shape ids are ≥ 1000 and unique;
  - `ipx-z:` pictures are renamed (`Slide art n`, `Reveal n`, …);
  - the rest of the XML is unchanged.
- [X] T013 [P] [US1] Extend the timing tests in `app/storymotion/__tests__/pptx-export.test.ts`:
  - `slideSteps` with several shape ids per entrance layer gives the same delay, duration and effect for each, and `withEffect` after the first;
  - every `spid` in the timing XML exists;
  - node ids stay unique and ordered;
  - the demo and finished steps keep their order.

### Implementation for User Story 1

- [X] T014 [P] [US1] Implement `textBoxXml(block, fonts)` and the units, colour, gradient and bullet helpers in `server/pptx/drawingml.cjs` (R5, R6). The vertical factor (0.8) and the slack (1.06 + 4 px, or 10% when there is a metrics note) are named constants.
- [X] T015 [P] [US1] Implement `exportFonts({ doc, tokens, templateLook })` → `{ display, body, mono, notes }` in `server/pptx/fonts.cjs`, with the metric-compatible table and the list of Office fonts (R7).
- [X] T016 [US1] Implement the in-page `collectText` in `server/pptx/capture.cjs` (R3):
  - group text into blocks, runs and paragraphs;
  - apply the exclusion rules, each giving a `{ kind: "picture-text", reason }` note;
  - check for covering with `elementsFromPoint`;
  - assign roles from the font tokens;
  - measure ascent and descent with `measureText`;
  - count lines with `Range.getClientRects()`;
  - record the entrance layer and z rank;
  - set `noWrap` for one-line headings and short labels only (R6 list);
  - tag `data-ipx-text` and `data-ipx-bullet`.

  Skip `[data-ipx-layer^="u"]` units and `.ipx-original` slides.
- [X] T017 [US1] Add the `html.ipx-notext` capture CSS to `server/pptx/capture.cjs` (R4) and inject it with `CAPTURE_CSS` in `openDeck` in `server/pptx-export.cjs`.
- [X] T018 [US1] Implement `insertNative(slideXml, items)` and the picture renaming in `server/pptx/package.cjs` (R8).
- [X] T019 [US1] Build the Editable path in `server/pptx-export.cjs`:
  - After `collectEntrances`, run `collectText`. Take every Editable picture with `ipx-notext` on.
  - Add pictures with `ipx-z:` names, in z-order. A layer with no visible picture left adds none.
  - Write text boxes with `textBoxXml` and insert them with `insertNative`.
  - Pass all shape ids of a layer to `slideSteps` / `slideTimingXml`.
  - Resolve fonts with `exportFonts`. The deck data comes from the `ipx-data` JSON, the tokens from `getComputedStyle(document.documentElement)` in the page, and the template look from the route lookup.
  - Speaker notes stay as they are.
  - Pixel-exact still takes today's path untouched.
- [X] T020 [US1] Editable demo slides in `server/pptx-export.cjs` (R9):
  - demo units keep their text in their pictures;
  - static text is exported as text boxes;
  - the finished-state picture becomes the union box of the units plus padding, JPEG quality 82, taken with `ipx-notext`, and placed below the static text boxes.
- [X] T021 [US1] Kept original slides in Editable mode get no text collection and stay one full-slide picture (FR-013), in `server/pptx-export.cjs`. US2 T035 later switches them to the asset bytes on the `Original` master.
- [X] T022 [US1] Add the mode choice to the export dialog in `app/storymotion/RichEditor.tsx`, with styles in `app/storymotion/editor.css`:
  - "Editable (text and shapes you can change)" is selected every time the dialog opens;
  - "Pixel-exact (looks exactly like the deck, pictures only)" is the alternative;
  - the choice is passed to `exportPptx`;
  - slide range, quick buttons and keyboard behaviour are unchanged.
- [X] T023 [US1] Add a real-browser fixture test in `app/storymotion/__tests__/pptx-export.test.ts`, skipped without a browser. In the Editable export:
  - slides 1–3 have `<a:t>` for every visible text, with `cap="all"` on the kicker, `gradFill` on the `.grad` run, and `noAutofit` on every text body;
  - the slide 4 covered, emoji and blurred texts are not text boxes;
  - card texts on slide 2 share their card layer's delay in the timing;
  - on slide 6 the title is a text box, the demo units are pictures, and the finished picture is smaller than the slide;
  - slide 7 is one picture;
  - the font names written are the template originals (Arial, not Arimo);
  - **FR-009**: the test page captures slide 9 twice as PNG with the capture functions, once in Editable mode with `ipx-notext` and once with its text nodes removed from the DOM. The two pictures must match within a channel difference of 4/255. (Chrome composites the transparent glyph layer up to 2/255 differently; visible text differs by about 200.) (After T034, T036 also checks that slide 9 has no art picture at all.)

  The Pixel-exact export of the fixture has no `txBox` and today's picture names.
- [X] T024 [US1] Write the fidelity script `scripts/pptx-fidelity.mjs` (R19). It takes deck HTML and:
  1. runs the Editable export;
  2. converts the file with `server/slide-render/` (LibreOffice);
  3. reads text positions with pdf.js;
  4. compares them with the `collectText` blocks.

  It prints the editable-text share, the same-line-count share and the worst offsets.
- [X] T025 [US1] **Calibration.** Run T024 on the fixture and both reference decks, and open them in PowerPoint (quickstart steps 4–9). Tune the vertical factor and the slack constants in `server/pptx/drawingml.cjs` until there is ≥ 95% editable text and ≥ 95% same line count (SC-002, SC-003). Record the figures in `specs/008-editable-pptx/research.md` (R6).

**Checkpoint**: US1 works on its own. The Editable export has editable, animated text in the template's fonts; Pixel-exact is unchanged.

---

## Phase 4: User Story 2 — Smaller files (P1)

**Goal**: Editable files at most a third of today's size. Both modes lose duplicate images. "Continue editing" still works.

**Independent Test**: Run `size.cjs` on Editable exports of the reference decks and compare with the baseline. Re-open the files in StoryMotion, before and after saving them in PowerPoint. Quickstart steps 3 and 14–16.

**Note**: T026–T030 (the lossless savings) don't depend on US1 and can be done before Phase 3.

### Tests for User Story 2 (write first)

- [X] T026 [P] [US2] Write `dedupeMedia` tests in `app/storymotion/__tests__/pptx-package.test.ts`:
  - equal media bytes leave one part;
  - every `Target` in slide, master, layout and notes `_rels` is rewritten;
  - unequal parts are untouched;
  - the package still opens with adm-zip.
- [X] T027 [P] [US2] Write deck-parts tests in `app/storymotion/__tests__/pptx-package.test.ts` (R13):
  - `data:` URLs ≥ 4 KB in `ipx-data` assets and `<video src>` become `ipx-part:rIdN`;
  - a reference shares the `ppt/media` part when the hash is equal, and otherwise uses `storymotion/media/<hash>.<ext>`;
  - the `.rels` file and Content_Types Defaults are written;
  - `readEmbeddedDeck` gives back exactly the original HTML;
  - a deleted target drops that asset and the HTML still parses;
  - a file in the old format reads unchanged;
  - more than 2 000 references are refused.

### Implementation for User Story 2

- [X] T028 [US2] Call `pptx.write({ outputType: "nodebuffer", compression: true })` in `server/pptx-export.cjs` (R14), in both modes.
- [X] T029 [US2] Implement `dedupeMedia(zip)` in `server/pptx/package.cjs` (R12) and run it after the animations are added, in both modes, in `server/pptx-export.cjs`.
- [X] T030 [US2] Move `embedDeck` / `readEmbeddedDeck` to `server/pptx/package.cjs` with the deck-media parts (R13), in both modes. `server/pptx-export.cjs` re-exports `readEmbeddedDeck`, so `server/routes/ai.cjs` (open-pptx) needs no change. The existing "Continue editing" test keeps passing.
- [X] T031 [US2] Add `captureFrame` to `server/pptx/capture.cjs` and the `StoryMotion` master to `server/pptx-export.cjs` (R10):
  - one JPEG at 1.2×, with slides, `.ipx-where` and the rail's per-slide parts hidden, and `.ipx-ambient` animations at `currentTime = 0`;
  - `defineSlideMaster({ title: "StoryMotion", background })`, used by every generated slide in Editable mode;
  - an `html.ipx-noframe` capture class (stage background transparent, ambient, grid and top bar hidden) for every Editable slide capture.
- [X] T032 [US2] Chrome text: `collectText` includes `.ipx-where` and the rail's chapter names and count with `chrome: true`. They are written as `Text (chrome):` shapes and hidden from the pictures, in `server/pptx/capture.cjs` and `server/pptx-export.cjs` (R10).
- [X] T033 [US2] Capture scale per mode: `openDeck(browser, html, scale)` uses 1.2 for Editable and 2 for Pixel-exact, in `server/pptx-export.cjs` (R11).
- [X] T034 [US2] Implement `artRegions` in `server/pptx/capture.cjs` (R11), and apply the same opaque → JPEG rule to entrance layers (baseline appendix: layers are 74–83% of the bytes):
  - gather the visible art boxes outside the layers;
  - merge boxes that overlap or are within 24 px;
  - clip each region to PNG, or to JPEG quality 82 when the region lies entirely inside one element with an opaque background (alpha 1), `border-radius` 0, and opacity 1 on it and all its ancestors (R11).

  Add a real-browser assertion: a fixture card with an opaque, square background gives a JPEG region, and a rounded `.card` gives a PNG.

  It replaces the full-slide background in the Editable path of `server/pptx-export.cjs`.
- [X] T035 [US2] Place original pictures as their asset bytes, in `server/pptx/capture.cjs` and `server/pptx-export.cjs`:
  - `img[data-ipx-asset]` (in `.shot` or anywhere on the slide, including inside an entrance layer, which keeps its entrance) becomes a native `Picture:` with `a:srcRect` for `object-fit: cover`, and is hidden from the art and layer captures;
  - kept original slides use an `Original` master (black) with the asset bytes contained and centred;
  - both share their bytes with the deck parts through `dedupeMedia`.
- [X] T036 [US2] Add a real-browser budget test in `app/storymotion/__tests__/pptx-export.test.ts`. It exports the fixture in both modes and checks that:
  - the Editable size is ≤ 1/3 of the Pixel-exact size;
  - no media hash is duplicated, in either mode;
  - `deck.html` has no `data:` URL ≥ 4 KB;
  - the Editable master holds the frame once and no slide has a `Background` picture;
  - `readEmbeddedDeck` round-trips the fixture's assets;
  - slide 8's figure is a picture whose bytes equal the asset;
  - slide 9 (text only) has no art picture.
- [X] T037 [US2] **SC-001 and SC-005 check.** Export both reference decks in each mode from the running app and run `size.cjs`. Compare with the T006 baseline: Editable ≤ 1/3, Pixel-exact ≤ the baseline, and Editable time ≤ +25%. Record the figures in `specs/008-editable-pptx/research.md`. If a target is missed, read the per-category bytes, adjust the R11 quality or region settings, and re-measure.

**Checkpoint**: US1 and US2 together form the release scope (both P1).

---

## Phase 5: User Story 3 — Edit shapes and illustrations (P2)

**Goal**: Plain cards, pills and dividers are native shapes. Inline SVG becomes vector pictures that "Convert to Shape" can edit, and drawn strokes still animate.

**Independent Test**: Export fixture slides 2 and 5. In PowerPoint, recolour a card, convert the diagram to shapes and edit its label, then play the slideshow and check that the strokes draw in. Quickstart step 19.

### Tests for User Story 3 (write first)

- [X] T038 [P] [US3] Write `shapeXml` tests in `app/storymotion/__tests__/pptx-drawingml.test.ts`:
  - `roundRect` `adj` = radius / min(w, h) × 100000, and `rect` when the radius is 0;
  - a line for a 1–2 px divider;
  - solid and gradient fills with alpha;
  - `a:ln` from the border;
  - `outerShdw` blur, distance and direction from the CSS shadow x/y.
- [X] T039 [P] [US3] Write `svgPictures` tests in `app/storymotion/__tests__/pptx-package.test.ts`:
  - named PNG pictures gain an `.svg` part, its relationship, and the `asvg:svgBlip` extension (`{96DAC541-7B7A-43D3-8B79-37D633B846F1}`);
  - the `svg` Content_Types Default is written;
  - other pictures are untouched.

### Implementation for User Story 3

- [X] T040 [US3] Implement `collectShapes` and the `html.ipx-noshape` capture class in `server/pptx/capture.cjs` (R15). Elements that don't qualify because of `backdrop-filter`, `filter`, `mask`, `clip-path` or blend modes give `{ kind: "effect", reason }` notes.
- [X] T041 [US3] Implement `shapeXml` in `server/pptx/drawingml.cjs` and wire shapes into the Editable build in `server/pptx-export.cjs`:
  - shapes go under their text in z-order and get their layer's entrance shape ids;
  - the rail progress bar becomes a native rectangle (R10).
- [X] T042 [US3] Implement `collectSvgs` in `server/pptx/capture.cjs` (R16):
  - serialize each SVG with its computed presentation properties inlined (final stroke-dashoffset);
  - resolve `<image data-ipx-asset>` hrefs to data URLs;
  - split animated children into their own SVGs (cropped viewBox, the other children removed);
  - keep SVGs over 2 MB as pictures;
  - take the PNG fallback screenshots of the isolated SVG at 1.2×;
  - hide the exported SVGs from the art capture.
- [X] T043 [US3] Implement `svgPictures(zip)` in `server/pptx/package.cjs` and wire it into `server/pptx-export.cjs`. Split strokes keep their wipe, delay and duration through `slideSteps`.
- [X] T044 [US3] Extend the real-browser fixture test in `app/storymotion/__tests__/pptx-export.test.ts`:
  - slide 2's cards are `p:sp` `roundRect` shapes with a fill, under their text;
  - slide 5 has `svgBlip` pictures, and its two strokes still have wipe entrances;
  - a fixture card with `backdrop-filter` stays in a picture and gives an `effect` note.

**Checkpoint**: shapes and illustrations are editable. US1 and US2 tests still pass.

---

## Phase 6: User Story 4 — Know what was not kept exactly (P3)

**Goal**: After an Editable export, a summary lists replaced fonts and what stayed a picture. Exports record their mode and size.

**Independent Test**: Export a deck that uses Inter and a blurred card, and check that the summary names both. Export a plain deck and check that no summary is shown. Check that the activity row has the mode and size. Quickstart steps 18 and 20.

### Tests for User Story 4 (write first)

- [X] T045 [P] [US4] Write `buildReport` tests in `app/storymotion/__tests__/pptx-report.test.ts`:
  - notes are grouped into `fontsReplaced`, `fontsNotInOffice`, `lineBreaksMayDiffer` and `keptAsPicture` (reason, count, 1-based slide numbers);
  - with no notes, the report is empty;
  - a Pixel-exact report has `mode` and `bytes` only.
- [X] T046 [P] [US4] Write migration 5 tests in `app/storymotion/__tests__/admin-activity-calls.test.ts`:
  - a v4 database with export rows migrates with its rows unchanged;
  - `export_mode = 'other'` is refused;
  - UPDATE and DELETE are still refused;
  - a succeeded export row through the route stores `export_mode` and `file_bytes`;
  - an abandoned one stores the mode and NULL bytes;
  - other kinds stay NULL;
  - the admin stats export count is unchanged.

### Implementation for User Story 4

- [X] T047 [US4] Implement `buildReport(notes, { mode, bytes })` in `server/pptx/report.cjs`. Collect the notes from `collectText`, `collectShapes` and `exportFonts` (with slide numbers) in `server/pptx-export.cjs`, and return the report with the file (R17).
- [X] T048 [US4] Make the export record its mode and size:
  - add migration 5 (`export_mode`, `file_bytes` on `activity_calls`) to `server/store/migrations.cjs`;
  - make `record()` in `server/store/activity.cjs` write both columns;
  - in `server/routes/ai.cjs`, the tracker's `done(outcome, { exportMode, fileBytes })` writes them for `export` calls (R18).

  No admin screen change (FR-026).
- [X] T049 [US4] Add the summary to the progress card in `app/storymotion/RichEditor.tsx` and `app/storymotion/editor.css`:
  - `done` shows the fonts replaced, fonts not in Office, the line-break warning, and what was kept as a picture with its slides;
  - with a non-empty report, the card stays until it is closed (✕);
  - otherwise it closes after 4 s as today.

**Checkpoint**: all four stories work.

---

## Phase 7: Polish & Cross-Cutting

- [X] T050 [P] Update the docs:
  - in `docs/STATUS.md`, replace "[ ] Editable PPTX" with a done entry describing both modes, the R-numbers and the measured sizes;
  - in `docs/ROADMAP.md`, update row 9's status, and add to row 7 (hosted storage) that `activity_calls` must carry `export_mode` / `file_bytes` (migration 5).
- [X] T051 [P] Rewrite the header comment of `server/pptx-export.cjs` to describe both modes and point to `server/pptx/*`. Remove code left dead by the split.
- [X] T052 Run `npm test`, `npx tsc --noEmit` and `npm run build`; all must pass.
- [x] T053 **Quickstart walkthrough** in PowerPoint (steps 1–20 of `specs/008-editable-pptx/quickstart.md`), including step 14 (save in PowerPoint, then "Continue editing"). If PowerPoint drops the `deck-media` relationships, use the R13 fallback (StoryMotion's own copies under `storymotion/media/`, not shared), re-run T027, T036 and step 14, and record the decision in `specs/008-editable-pptx/research.md`. Record the results at the top of `quickstart.md`.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup. T006 must come before every task that changes the exported file. **Blocks all stories.**
- **US1 (Phase 3)**: after Phase 2.
- **US2 (Phase 4)**:
  - T026–T030 (lossless, both modes): after Phase 2 only, so they may be done before US1;
  - T031–T037: after US1, because they reshape the Editable path that T019 builds.
- **US3 (Phase 5)**: after US1. It is cleanest after US2's T034 (regions), since shapes and SVG are taken out of the art regions.
- **US4 (Phase 6)**: T045, T046 and T048 can be done after Phase 2. T047 and T049 need the notes from US1 (and from US3 for effect notes).
- **Polish (Phase 7)**: after the stories in scope.

### Within each story

Tests first (they should fail), then the pure modules (drawingml, fonts, package), then the in-page collectors, then wiring them into `pptx-export.cjs`, then the UI, then the real-browser checks.

### Same-file sequencing (no [P] between these)

- `server/pptx-export.cjs`: T005 → T008 → T019 → T020 → T021 → T028 → T029 → T030 → T031 → T032 → T033 → T034 → T035 → T041 → T043 → T047
- `server/pptx/capture.cjs`: T016 → T017 → T031 → T032 → T034 → T035 → T040 → T042
- `app/storymotion/RichEditor.tsx`: T009 → T022 → T049
- `app/storymotion/__tests__/pptx-package.test.ts`: T012 → T026 → T027 → T039
- `app/storymotion/__tests__/pptx-export.test.ts`: T008 → T013 → T023 → T036 → T044

## Parallel Examples

### Phase 2

```text
Task: "T003 sizeReport tests in app/storymotion/__tests__/pptx-report.test.ts"
Task: "T007 route tests in app/storymotion/__tests__/pptx-export-route.test.ts"
Task: "T009 client exportPptx(mode) → { file, report } in app/storymotion/rich/client.ts"
```

### User Story 1

```text
# Tests together:
Task: "T010 DrawingML tests in app/storymotion/__tests__/pptx-drawingml.test.ts"
Task: "T011 font tests in app/storymotion/__tests__/pptx-fonts.test.ts"
Task: "T012 insertNative tests in app/storymotion/__tests__/pptx-package.test.ts"
Task: "T013 timing tests in app/storymotion/__tests__/pptx-export.test.ts"
# Pure modules together:
Task: "T014 textBoxXml in server/pptx/drawingml.cjs"
Task: "T015 exportFonts in server/pptx/fonts.cjs"
```

### User Story 2

```text
Task: "T026 dedupeMedia tests" then "T027 deck-parts tests" (same file, in order)
Task: "T028 compression" (pptx-export.cjs), at the same time as T029/T030's package.cjs code
```

### User Story 3 / 4

```text
Task: "T038 shapeXml tests in pptx-drawingml.test.ts"
Task: "T039 svgPictures tests in pptx-package.test.ts"
Task: "T045 buildReport tests in pptx-report.test.ts"
Task: "T046 migration 5 tests in admin-activity-calls.test.ts"
```

## Implementation Strategy

### MVP (User Story 1)

1. Phases 1–2: the baseline is recorded and the mode plumbing is in place.
2. Phase 3: editable text, with calibration (T024–T025).
3. **Stop and check**: quickstart steps 1–2 and 4–11 in PowerPoint.

### Release scope (US1 + US2, both P1)

4. Phase 4, with T026–T030 optionally first, since they ship size savings to today's export on their own.
5. Check SC-001 and SC-005 (T037).

### Then

6. US3 (P2): shapes and SVG.
7. US4 (P3): summary and recording.
8. Polish and the full quickstart (T053).

Commit after each phase (or logical group), on branch `008-editable-pptx`.

## Notes

- **Total**: 53 tasks.
- Real-browser tests must skip, not fail, without Chrome or Edge (as `pptx-export.test.ts` does today).
- No task adds an npm package (Constitution IV). If T037 shows PNG layers still dominate, raise `sharp` / pngquant with figures before adding anything.
- Logs never hold deck text, titles or file names (Constitution VI).
