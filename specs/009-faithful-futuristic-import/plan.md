# Implementation Plan: Faithful and better PowerPoint imports

**Branch**: `009-faithful-futuristic-import` | **Date**: 2026-11-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/009-faithful-futuristic-import/spec.md`

## Summary

Each imported PowerPoint slide (or PDF slide deck page) is rebuilt in one of two tiers:

- **Tier A**, a faithful conversion with one signature animation;
- **Tier B**, a redesign keeping 100% of the content.

A shared rule pre-sets the tier, and the person can change it per slide in the import dialog.

**The AI sees the original slide.** The browser already holds the outline's PDF. It sends each
page's picture with the request, so the AI sees the original look.

**Shape-drawn artwork is kept.** The server builds an "artwork copy" of the deck (only icons,
freeforms and gradient shapes, with no text or background) and converts it in the same
LibreOffice run. The browser draws it with transparency and sends the cut-outs, which the AI
places as original pictures.

**Prompt and template changes:**

- Motion rules are added to the prompt and checked statically, with one fix call.
- The Capgemini design language and animation catalogue move into the Capgemini template's
  guide.
- Built-in guides become editable in the back-office (migration 6, audited).

**Lighter pictures**: they are re-encoded to at most 1.5 × their shown size, as JPEG or WebP,
in the headless browser already used for crops.

**Slide check**: each generated slide is drawn and checked in the browser for overlapping,
clipped or missing text, with one fix through the single-slide route.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (tests on 24) with CommonJS on the server; TypeScript
plus React 19 in the app. There is one shared plain ES module (`slide-tier.mjs`), loaded by
`require()` on the server.

**Primary Dependencies**: existing only. adm-zip (artwork copy), pdfjs-dist (browser drawing),
puppeteer-core (re-encoding), and LibreOffice as the external renderer. **No new dependency.**

**Storage**: SQLite (`node:sqlite`). Migration 6 adds `builtin_template_settings.guide` and
rebuilds `template_events` with two new actions. Deck formats are unchanged: assets keep
`{ mediaType, data }`, and `image/webp` is newly possible.

**Testing**: `node --test` (`npm test`) with unit tests for every new server function and
route. TypeScript is checked with `tsc --noEmit`. The browser-only parts (drawing pages,
cut-outs, slide check) are split so that their logic is plain functions over numbers and
boxes: box maths, alpha trimming, and `checkSlide` over a list of measured text boxes. Those
functions are unit-tested. The drawing itself is checked by walking through
[quickstart.md](quickstart.md).

**Target Platform**: a local server (127.0.0.1) and Chromium-based browsers.

**Project Type**: web application (`server/` Node API plus `app/` React/Vite).

**Performance Goals**:

- An import takes at most 1.5 × the time of the same import without slide pictures (FR-030).
- The slide check takes about 1 s per slide, in parallel with generation.
- The deck runs at about 60 fps, with a p95 frame time under 34 ms (SC-009).

**Constraints**:

- The reference deck weighs at most 4 MB (SC-007).
- No deck content in logs, and nothing kept beyond the request (FR-029).
- One soffice run per outline.
- At most one extra AI call per slide for motion, and one for the slide check.

**Scale/Scope**: decks of up to 80 rebuilt slides (the existing caps), 40 cut-outs per slide,
and 400 cut-outs per deck.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|---|---|---|
| I. Secure by Default | The new admin routes are admin-only, CSRF-protected, and tested for `403`. The new generate fields are validated with caps on size and count. Pages and cut-outs are the user's own deck content, shown only to the AI for that user. | ✅ |
| II. Pluggable Boundaries | The renderer interface gains `toPdfs`, which `none` rejects. The AI is still called through `runClaudeText` / the LLM boundary. The guide override sits behind the templates store. | ✅ |
| III. Test-First Server Logic | Tests come first for: the tier rule, artwork detection and copy, `toPdfs`, body validation, prompt blocks, `motionLint`, `shrinkPictures`, migration 6, guide routes (including the wrong role), and `checkSlide`. | ✅ |
| IV. Lean Stack | No new dependency. Browser canvas encoders through the existing puppeteer. The shared `.mjs` module is justified in research R1. | ✅ |
| V. User Work Is Never Lost | Migration 6 preserves every row and is tested. Deck formats are unchanged. A failed fix or check keeps the generated slide. | ✅ |
| VI. Observability & Audit | Logs hold counts only (`artwork`, tier counts, check counts). Guide edits are written to `template_events`. The guide text is never logged. | ✅ |

**Post-design re-check (after Phase 1)**: still passes. The table rebuild in migration 6 follows
the pattern of migration 5. Its append-only triggers are recreated, and a test checks them.

## Project Structure

### Documentation (this feature)

```text
specs/009-faithful-futuristic-import/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R10 decisions
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-api.md      # outline / generate / slide / builtin-guide routes, renderer interface
│   └── slide-prompt.md  # prompt blocks and post-generation checks
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
app/storymotion/rich/
├── slide-tier.mjs          # NEW  slideTier(summary) shared rule (R1)
├── slideCheck.ts           # NEW  checkSlide(geometry, texts) + drawing in a hidden frame (R8)
├── slidePictures.ts        # NEW  draw pages → JPEG; artwork pages → transparent cut-outs (R2, R3)
├── sourceSlides.ts         # tier fields, setTier, requestParts → tiers
├── SlidePicker.tsx         # Faithful / Redesign switch per slide
├── client.ts               # streamPptxOutline: artwork event; generate: tiers, pages, artwork; slide: problems
├── useRichGeneration.ts    # run the slide check + one fix per slide; review notes
└── deck.ts                 # plan event: tier, texts
app/storymotion/StoryMotionApp.tsx   # passes tiers / pictures from the picker to the request
app/storymotion/references/capgemini-group-style.md   # design language + "Signature animations"
app/storymotion/admin/templates/
├── TemplateEditor.tsx / TemplatesList.tsx   # built-in "Style guide" editor + Restore default
└── api.ts                                   # get/put builtin guide

server/
├── pptx-artwork.cjs        # NEW  artworkShapes(slideXml…) + artworkCopy(buffer) → { buffer, boxes }
├── motion-lint.cjs         # NEW  motionLint(html) (R5)
├── rich-deck.cjs           # tiers, pages, artwork figures, TIER_A/B, HIGHLIGHT, SLIDE_PICTURE rules,
│                           # checkGenerateBody, generateOneSlide(problems), motion fix uses motionLint
├── pptx-layout.cjs         # expose shape kinds needed by pptx-artwork (fill kind, group leaves)
├── icon-crop.cjs           # shrinkPictures(figures) (R7)
├── pptx-export.cjs         # WebP → PNG before native placement
├── slide-render/
│   ├── libreoffice.cjs     # toPdfs(buffers) in one run; toPdf wraps it
│   └── index.cjs           # none renderer: toPdfs rejects
├── routes/ai.cjs           # outline: tier per slide, artwork event; withTemplateGuide for built-ins
├── routes/templates.cjs    # GET/PUT /api/admin/templates/:id/builtin-guide
├── templates/service.cjs   # guideFor(builtin), setBuiltinGuide (audited)
└── store/
    ├── migrations.cjs      # migration 6
    └── templates.cjs       # builtinSettings: guide

app/storymotion/__tests__/
├── slide-tier.test.ts      # NEW
├── pptx-artwork.test.ts    # NEW
├── motion-lint.test.ts     # NEW
├── slide-check.test.ts     # NEW
├── rich.test.ts            # prompt blocks, body validation, figures
├── slide-render.test.ts    # toPdfs
├── pptx-outline-route.test.ts  # tier + artwork events
├── icon-crop.test.ts       # shrinkPictures
├── templates-*.test.ts     # migration 6, builtin guide routes and service
└── kept-slides-client.test.ts  # setTier / requestParts tiers
```

**Structure Decision**: the existing web-application layout. Server logic goes in `server/`
(CommonJS) and the app in `app/storymotion/`. The only cross-side module is
`slide-tier.mjs` (research R1).

## Delivery order (maps to user stories)

1. **US1 (P1), tiers**:
   - the rule;
   - the tier in the outline and the picker;
   - `tiers` in the request;
   - TIER_A, TIER_B and HIGHLIGHT rules.

   This is independently testable: import and check the tiers. It is the MVP.
2. **US2 (P1), visual truth**:
   - `pages` from the browser plus SLIDE_PICTURE_RULES;
   - then the artwork copy, `toPdfs`, the `artwork` event, the browser cut-outs and the
     artwork figures.
3. **US3 (P2), motion**: MOTION_RULES and `motionLint` in the fix call.
4. **US4 (P2), the template guide**:
   - the Capgemini guide content;
   - migration 6;
   - the service and routes;
   - the back-office editor.
5. **US5 (P3), lighter decks**: `shrinkPictures` and WebP in the export.
6. **US6 (P3), slide check**: `checkSlide`, the problems sent to `/api/rich/slide`, and the
   summary.

Commit after each phase. 008 must be merged into `main` (after its T053 walkthrough) before 009
is merged.

## Complexity Tracking

No constitution violations.

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Table rebuild of `template_events` in migration 6 | Its CHECK lists the allowed actions, and SQLite cannot alter a CHECK | Logging guide edits elsewhere would split the audit trail (Constitution VI) |
| A shared `.mjs` module loaded by both sides | One tier rule for the picker (PDF, in the browser) and the server (PowerPoint) | Two copies would drift apart (research R1) |
