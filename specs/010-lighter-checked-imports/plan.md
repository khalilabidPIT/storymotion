# Implementation Plan: Lighter, checked PowerPoint imports

**Branch**: `010-lighter-checked-imports` | **Date**: 2026-11-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/010-lighter-checked-imports/spec.md`

## Summary

Finish what 009 left (its US5, US6 and polish), on top of `main` (009 + 011):

1. **Lighter decks**: the import re-encodes each PowerPoint picture in the headless browser it
   already uses for crops, at most 1.5 × its largest frame. Transparent pictures become WebP,
   line art PNG, photos JPEG. The editable PowerPoint export learns to place WebP assets natively
   by redrawing them as PNG, extending the uncommitted inline-WebP work rather than repeating it
   ([research R1, R2](research.md)).
2. **Slide check**: the browser draws each generated slide in a hidden frame, measures its text
   boxes in their finished state, and runs a pure `checkLayout` for overlap, cut-off and missing
   text. Faults go back to `/api/rich/slide` once, with `problems` and `previousHtml`. What
   remains becomes "Layout:" review notes and an end-of-import notice. The same runs after the
   editor's per-slide rebuild from 011 ([research R3](research.md)).
3. **Proof**: tests, the timing check, counts-only logs, the quickstart on the reference deck,
   the person's rating, and the roadmap update.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (run on 24.13), CommonJS on the server; TypeScript +
React 19 in `app/`.

**Primary Dependencies**: existing only: puppeteer-core (re-encoding, export capture), adm-zip,
pdfjs-dist. **No new dependency.**

**Storage**: SQLite (`node:sqlite`), unchanged, no migration. Deck assets stay `data:` URLs;
`image/webp` becomes possible ([data-model](data-model.md)).

**Testing**: `node --test` (`npm test`), `tsc --noEmit`. Browser-bound parts are split into pure
functions that get unit tests (target sizes and format choice; `checkLayout` over measured boxes;
the fix-prompt builder and body validation). Browser tests run headless and are skipped when no
browser is found, as the existing crop tests are. The drawing itself is checked through
[quickstart.md](quickstart.md) in the real app.

**Target Platform**: local API on 127.0.0.1, Chromium-based browsers.

**Project Type**: web application (`server/` Node API + `app/` React/Vite).

**Performance Goals**: an import with slide pictures and checks takes ≤ 1.5 × one without
(FR-016). The check takes about 1 s per slide, in parallel with generation. Shrinking takes about
50 ms per picture.

**Constraints**: reference deck ≤ 4 MB (aim 2 to 3 MB). At most one fix call per faulty slide
and none for a clean slide. Nothing kept beyond the import. Logs hold counts only. The template
and tier decide the look; the fix keeps them.

**Scale/Scope**: decks up to the existing caps (80 rebuilt slides); at most 2 checks at a time.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|---|---|---|
| I. Secure by Default | One changed route (`/api/rich/slide`), still behind session and CSRF. The new fields are validated with caps (20 × 300 chars; 200 000 chars HTML); invalid input gets a `400` test. No new route. | ✅ |
| II. Pluggable Boundaries | The AI fix goes through the existing LLM boundary (`runClaudeText`). Re-encoding uses the browser the crop step already uses, through the same helper module. No storage change. | ✅ |
| III. Test-First Server Logic | Tests come first for `shrinkPictures` (sizes, formats, keep rules), the WebP export path, `/api/rich/slide` validation and fix prompt, `checkLayout`, and the log lines (counts only). | ✅ |
| IV. Lean Stack | No new dependency. Canvas encoders through existing puppeteer-core (R1); no sharp. | ✅ |
| V. User Work Is Never Lost | No format break: old decks open and export unchanged (FR-006, with a test). A failed check or fix keeps the generated slide. | ✅ |
| VI. Observability & Audit | New log lines `pictures_shrunk` and `slide_fix` carry counts only, with a test asserting no titles or file names. Fix calls are recorded as `slide` activity, as today. | ✅ |

**Post-design re-check (after Phase 1)**: still passes. No migration, no new route, no new
dependency.

## Project Structure

### Documentation (this feature)

```text
specs/010-lighter-checked-imports/
├── plan.md              # This file
├── research.md          # Phase 0: R1-R5
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1: validation walkthrough + results table
├── contracts/
│   └── http-api.md      # /api/rich/slide additions, new log lines
├── checklists/
│   └── requirements.md  # spec quality checklist
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
server/
├── icon-crop.cjs            # + shrinkPictures(figures) (R1)
├── rich-deck.cjs            # call shrinkPictures before `asset` events; frames per figure;
│                            #   generateOneSlide: problems + previousHtml fix block (R3)
├── routes/ai.cjs            # /api/rich/slide body validation; log pictures_shrunk / slide_fix
├── pptx-export.cjs          # `usable` accepts image/webp assets (R2)
└── pptx/capture.cjs         # shared toPngDataUrl(img) for inline and asset WebP (R2)

app/storymotion/
├── rich/layoutCheck.ts       # NEW: checkLayout (pure) + measureSlide (hidden iframe)
├── rich/useRichGeneration.ts# texts map; check after slide / retry / rebuild; one fix; notice
├── rich/client.ts           # generateRichSlide({ problems, previousHtml })
└── RichEditor.tsx           # end-of-import notice (slides with Layout: faults)

app/storymotion/__tests__/
├── icon-crop.test.ts        # + shrinkPictures cases
├── pptx-editable.test.ts    # + WebP asset placed natively as PNG
├── layout-check.test.ts     # NEW: checkLayout + checkAndFix cases
├── rich-slide-fix-route.test.ts # NEW: /api/rich/slide validation, slide_fix log
└── rich.test.ts             # + fix prompt, WebP figures to the AI, log counts
```

**Structure Decision**: the existing web-app layout (`server/` + `app/storymotion/`). One new
module in the app (`layoutCheck.ts`); everything else extends files 009 and 011 already own.

## Delivery order (maps to user stories)

0. **Prerequisite**: the uncommitted export work (`server/pptx-export.cjs`,
   `server/pptx/capture.cjs`: inline WebP → PNG, mild filters, picture stacking) is committed to
   `main` by its author. Then branch `010-lighter-checked-imports` from `main`.
1. **US1 Lighter decks (P1)**: tests, then `shrinkPictures`, then the WebP export path, then
   measure the reference deck. Shippable alone.
2. **US2 Slide check (P2)**: `checkLayout` tests, then the route and fix prompt, then
   `measureSlide` and hook wiring (import, retry, rebuild), then the notice. Shippable alone.
3. **US3 Proof (P3)**: logs test, timing, quickstart walkthrough with results, roadmap; the
   person's rating.

A developer switch, `localStorage.ipxNoCheck = "1"`, turns the check off for the timing
comparison (quickstart §4). It is not shown in the UI.

## Complexity Tracking

No violations to justify.
