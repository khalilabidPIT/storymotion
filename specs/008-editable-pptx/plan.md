# Implementation Plan: Editable, lighter PowerPoint export

**Branch**: `008-editable-pptx` | **Date**: 2026-11-18 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/008-editable-pptx/spec.md`

## Summary

The export gets a mode. **Editable** is the new default; **Pixel-exact** is today's export.
Both use the same headless-browser capture loop (research R2).

**Editable mode**:
- **Text.** After a slide settles, the page measures every text block that can be shown
  faithfully: position, runs, fonts, colours or gradients, spacing and bullets (R3). The
  pictures are then taken with that text transparent (R4). Text the slide covers, masks or
  draws with effects stays in the picture (R3).
- **Writing the file.** The server writes the text boxes as its own DrawingML (R5), with
  width slack and exact line spacing so that line breaks hold (R6). It inserts them between
  pictures in paint order, and gives them the same entrance effects as their layer (R8).
- **Fonts.** Text uses the template's fonts. An uploaded template's original PowerPoint font
  names are used rather than the web substitutes (R7).
- **The frame.** The frame common to every slide moves into the slide master once (R10).
- **Pictures.** Slide pictures become trimmed regions at 1920×1080 (R11). Original pictures
  are placed as their own bytes. Demo slides keep their demo pictures, with a finished-state
  picture limited to the demo area (R9).
- **P2.** Plain cards become native shapes (R15). Inline SVG becomes vector pictures, with
  animated strokes split out so they still draw in (R16).

**Both modes**:
- Identical media are stored once (R12).
- The embedded deck data points to binary parts instead of base64 copies (R13).
- The zip is compressed (R14).
- The finished file reports a summary of what wasn't kept exactly (R17).
- The export's mode and size are recorded (migration 5, R18).

**First task**: measure today's file sizes per part on the reference decks (R1). That gives
the SC-001 baseline and confirms where the bytes are.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (server, CommonJS `.cjs`); TypeScript 5.9 + React 19
(app, Vite 8)

**Primary Dependencies**: existing `puppeteer-core` (capture), `pptxgenjs` 4.0.1 (package,
pictures, masters, notes, video), `adm-zip` (post-processing), `node:crypto` (media hashes),
`node:sqlite` (migration 5). **No new packages.** Images are encoded by the browser's own
screenshot encoder.

**Storage**:
- **Migration 5**: two nullable columns on `activity_calls` (`export_mode`, `file_bytes`).
- No deck format change: `DECK_DOC_VERSION` stays 1, and the binary parts inside the .pptx
  are undone on read.

**Testing**: `node --test` (`npm test`).
- **Pure modules, string and buffer tests**:
  - `drawingml.cjs`: text and shape XML, unit conversions, gradient angle;
  - `package.cjs`: insertion order, ids, media dedupe, deck parts round trip, missing part,
    old files;
  - `fonts.cjs`: resolution order, metric pairs;
  - `report.cjs`;
  - `size.cjs`;
  - the extended `slideSteps` / `slideTimingXml`.
- **Migration 5 test.**
- **Real-browser fixture** (skipped without Chrome or Edge), on a synthetic deck: text
  exported, pictures without text, entrances shared, size budget Editable ≤ 1/3 of
  Pixel-exact.
- **Route tests**: `mode` validation, `file` event with `bytes` and `report`, activity row
  columns.
- **Manual and scripted checks**: the quickstart in PowerPoint, and the LibreOffice fidelity
  script (R19).

**Target Platform**: developer machine (Windows 11), API `127.0.0.1:3019`, Vite
`127.0.0.1:3018`. The export runs where the API runs (hosted container later, unchanged
needs: Chrome or Edge).

**Project Type**: web application (SPA + API server)

**Performance Goals**: An Editable export takes ≤ +25% of today's time (SC-005), about 22 s
for the 14-slide deck today. The extra in-page work (text and shape walk, region boxes) is
measured in milliseconds per slide. The screenshots get smaller (1.2× instead of 2×), which
offsets the extra region captures.

**Constraints**:
- Pixel-exact keeps its look, pixel for pixel (FR-002).
- No text is doubled in Editable (FR-009).
- Text boxes never autofit (FR-008).
- No font embedding.
- No new dependency (Constitution IV).
- No deck content in logs (Constitution VI).
- Old .pptx files re-open as today (FR-019).

**Scale/Scope**:
- Decks up to about 80 slides.
- One changed route (`export-pptx`); one route with changed behaviour (`open-pptx`).
- `server/pptx-export.cjs` is split: the in-page collectors and pure writers move into a new
  `server/pptx/` folder.
- One migration.
- The export dialog gains the mode choice, and the progress card gains a summary.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Check | Status |
|-----------|-------|--------|
| I. Secure by Default | No new route or allow-list change. `mode` is validated (400). `open-pptx` follows only `deck-media` relationships to parts inside the package, with a reference cap and the existing size limit. Nothing leaves the server. The headless page runs the deck as today. | Pass |
| II. Pluggable Boundaries | No new external concern. Template fonts are read through the existing `store.templates` interface. The browser binary is still found by `findBrowser` / `STORYMOTION_BROWSER`. | Pass |
| III. Test-First Server Logic | Every new server module is pure or nearly so, with `node --test` tests written first: XML writers, package post-processing, fonts, report, size, migration 5. The real-browser fixture covers capture. No authorization rule changes; the existing session tests cover the route. | Pass |
| IV. Lean Stack | No new npm package or system tool. `sharp` / pngquant were rejected (R11); revisit only with R1 figures and a justification. | Pass |
| V. User Work Is Never Lost | Migration 5 is additive, tested, and keeps rows and triggers. Exported files remain re-openable: the old format is still read, and a missing part degrades to an empty figure instead of failing. Pixel-exact stays available. | Pass |
| VI. Observability & Audit | The `pptx_exported` structured log line has sizes and timing only. `activity_calls` gains mode and size for the admin back-office. No admin action is added. | Pass |

**Post-design re-check (after Phase 1)**: still passes. The contracts add no route, no
secret and no admin action. The data model adds two nullable columns through a tested
migration. There are no deviations, so Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/008-editable-pptx/
├── plan.md              # This file
├── research.md          # Phase 0 (R1–R19, baseline appendix)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── http-api.md      # Phase 1: export-pptx mode/report, open-pptx parts
│   └── pptx-package.md  # Phase 1: what the exported file contains
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── pptx-export.cjs          # entry: exportPptx({ html, title, mode }); capture loop shared by both modes;
│                            # Editable steps call server/pptx/*; findBrowser, slideTimingXml/slideSteps
│                            # (extended to several shape ids per layer) stay here
├── pptx-timeline.cjs        # unchanged, except that units are excluded from text collection (R9)
├── pptx/
│   ├── capture.cjs          # NEW in-page functions: collectText, collectShapes (P2), collectSvgs (P2),
│   │                        # artRegions, captureFrame; the capture CSS (ipx-notext / ipx-noframe / ipx-noshape)
│   ├── drawingml.cjs        # NEW pure: textBoxXml, shapeXml, units (px→EMU/pt), gradient → gradFill, bullets
│   ├── package.cjs          # NEW pure on the zip: insertNative (z-order, ids, names), dedupeMedia,
│   │                        # svgPictures (P2), embedDeck / readEmbeddedDeck with deck-media parts
│   ├── fonts.cjs            # NEW exportFonts(doc, tokens, templateLook): names + notes; metric-compatible table
│   ├── report.cjs           # NEW buildReport(notes) → ExportReport
│   └── size.cjs             # NEW sizeReport(buffer) + CLI (baseline, log line, budget test)
├── routes/ai.cjs            # export-pptx: validate mode, pass a template-look lookup, emit bytes + report,
│                            # tracker.done(outcome, { exportMode, fileBytes })
├── store/migrations.cjs     # migration 5: activity_calls.export_mode, file_bytes
├── store/activity.cjs       # record() writes the two columns
└── log.cjs                  # (existing) pptx_exported line

app/storymotion/
├── rich/client.ts           # exportPptx(…, mode) → { file, report }; ExportReport type
├── RichEditor.tsx           # dialog: Editable (default) / Pixel-exact choice; progress card summary
├── editor.css               # mode choice + summary styles
└── __tests__/
    ├── pptx-drawingml.test.ts   # NEW
    ├── pptx-package.test.ts     # NEW (dedupe, insert order, deck parts round trip, old file, missing part)
    ├── pptx-fonts.test.ts       # NEW
    ├── pptx-report.test.ts      # NEW (+ size.cjs)
    ├── pptx-export.test.ts      # extended: timing with several ids per layer; real-browser Editable fixture + budget
    ├── migrations.test.ts / admin tests  # migration 5
    └── (route test file for ai routes)   # mode validation, file event, activity columns

scripts/
└── pptx-fidelity.mjs        # NEW dev script (R19): Editable export → LibreOffice PDF → line/offset comparison

docs/STATUS.md, docs/ROADMAP.md   # done items; hosted storage must carry migration 5
```

**Structure Decision**: the existing web application layout (`app/` + `server/`). The new
`server/pptx/` folder holds the pieces of the export that can be tested on their own. This
keeps `pptx-export.cjs`, 734 lines today, as the orchestrator instead of growing it past
2 000 lines. `html-source.cjs` and `icon-crop.cjs` keep importing `findBrowser` from
`pptx-export.cjs`.

## Delivery order (for /speckit-tasks)

1. **Baseline** (R1): `size.cjs` plus the log line. Measure today's reference exports and
   fill in the research appendix.
2. **US2, lossless savings, both modes**: R14 compression, R12 dedupe, R13 deck parts and
   reading them back. These ship value on their own and are safe for Pixel-exact.
3. **US1 MVP**:
   - the mode in the route and dialog (default Editable);
   - fonts (R7);
   - `collectText` and `ipx-notext`;
   - DrawingML text and `insertNative`;
   - the timing for text in layers;
   - demo slides (R9);
   - kept slides on the `Original` master.
4. **US2, Editable savings**: the frame master (R10), 1.2× and regions (R11), original
   pictures as bytes, chrome text. Check the budget test and SC-001 against the baseline.
5. **Calibration**: the fidelity script (R19); tune R6's vertical factor and slack in
   PowerPoint.
6. **US3 (P2)**: shapes (R15), then SVG (R16).
7. **US4 (P3)**: report (R17), migration 5 (R18, needed for FR-026), progress card summary.
8. **Polish**: quickstart walkthrough in PowerPoint, STATUS and ROADMAP.

## Complexity Tracking

No Constitution deviations.
