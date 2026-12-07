# Implementation Plan: Template layout library

**Branch**: `012-template-layouts` | **Date**: 2026-11-23 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/012-template-layouts/spec.md` (drafted 2026-11-16
as 006, clarified 2026-11-23)

## Summary

An uploaded PowerPoint template gets a **layout library** built from its own file. That library is
used for generation, for the wizard's outline review, and for "Change layout" in the editor.

- **Build** (US2, [research R1–R3, R11](research.md)):
  - candidates: the source's example slides plus its unused layouts;
  - each gets an arrangement from 009's slide-geometry reader;
  - one AI call proposes names, purposes, kinds and which to hide;
  - two exact renders through 007's renderer, drawn to pictures with pdf.js: the file as it is
    (admins) and a text- and photo-free copy (everyone);
  - it runs in the background, into the template's draft, and is curated and published with
    005's draft/publish rules.
- **Generate** (US1, R5, R8):
  - the server attaches the version's visible layouts;
  - the plan picks one per slide by purpose and role;
  - each slide request carries the layout's text-free picture and its arrangement;
  - 010's slide check also runs on these slides.
- **Review** (US3, R6): a plan-only route, then generation from the reviewed plan.
- **Change layout** (US4, R7): a one-slide redraw from the slide's current HTML into another
  layout, with undo, autosave and the slide check.
- **Decks keep their library** (FR-012): a snapshot on the deck next to its look.

## Technical Context

**Language/Version**: Node.js ≥ 22.13 (run on 24.13), CommonJS server; TypeScript + React 19 app.

**Primary Dependencies**: existing only. adm-zip, the LibreOffice slide renderer (007),
pdfjs-dist, puppeteer-core, and the LLM boundary (`runClaudeText`). **No new dependency.**

**Storage**: SQLite (`node:sqlite`). **Migration 7**:
- library and status columns on drafts and versions;
- `template_files`, `template_events`, `activity_calls` and `usage_events` rebuilt for new roles,
  actions, kind and type ([data-model](data-model.md)).

Preview pictures are content-addressed blobs. Decks gain an optional `layouts` snapshot and
`layoutId`/`layoutBy` per slide.

**Testing**: `node --test` (`npm test`) and `tsc --noEmit`.
- Unit tests for candidate extraction, merging, the plain copy, validation and prompt blocks.
- Route tests, including a 403 for every library-changing action (SC-006).
- The migration test.
- A BU Germany-like fixture built with `makePptx`: several layouts, example slides on "Title
  Only", a chart.
- Rendering and generation checked through [quickstart.md](quickstart.md) in a copy of the app.

**Target Platform**: local API on 127.0.0.1, Chromium-based browsers.

**Project Type**: web application (`server/` + `app/storymotion/`).

**Performance Goals**:
- library build about 1–2 min, in the background;
- skipping the outline review adds no wait (SC-005);
- Change layout ≤ 30 s, ≤ 60 s with a fix (SC-004).

**Constraints**:
- users never receive the example text, photos or full previews (FR-017);
- at most 60 entries;
- a library edit never changes existing decks (FR-012).

**Scale/Scope**: templates up to about 150 slides and 60 layouts; decks of up to 30 planned
slides.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Assessment | Status |
|---|---|---|
| I. Secure by Default | Library build and edit are admin-only routes: refused before the body is read, recorded in access_events and in template_events. Users get a reduced public view (R10). A test covers each action as a regular user | ✅ |
| II. Pluggable Boundaries | The AI goes through `runClaudeText`, rendering through the slide-renderer interface (`none` gives shape-drawn previews), storage through the templates store and blobs | ✅ |
| III. Test-First Server Logic | Tests come first for extraction, merging, the plain copy, library validation, migration 7, routes (incl. wrong role), the plan/prompt blocks, outline and relayout bodies | ✅ |
| IV. Lean Stack | No new dependency (R12) | ✅ |
| V. User Work Is Never Lost | Migration 7 keeps every row and trigger and is tested. Decks keep their library snapshot. Change layout is undoable and saved in version history; a failed change leaves the slide as it was | ✅ |
| VI. Observability & Audit | Build, edit and refused events go in template_events. Usage records `layout_changed` (ids only) and per-deck layout counts. Logs carry counts only, never example text | ✅ |

**Post-design re-check (after Phase 1)**: still passes. The four table rebuilds follow the
pattern of migrations 4 and 6, with their append-only triggers recreated.

## Project Structure

### Documentation (this feature)

```text
specs/012-template-layouts/
├── spec.md, checklists/requirements.md
├── plan.md            # this file
├── research.md        # R1–R12
├── data-model.md      # migration 7, library JSON, deck fields
├── contracts/http-api.md
├── quickstart.md
└── tasks.md           # /speckit-tasks
```

### Source Code (repository root)

```text
server/
├── store/migrations.cjs        # + migration 7
├── store/templates.cjs         # layouts on drafts/versions; layout file roles; isPublicFile
├── templates/layouts.cjs       # NEW: candidates, arrangement, merge, plainCopy, derived deck,
│                               #      renders → pictures, AI proposal, validation
├── templates/service.cjs       # buildLayouts (background), saveDraft layouts, publish warning,
│                               #      layoutsFor(id, version), publicOf + layouts
├── routes/templates.cjs        # POST …/draft/layouts; GET version adds layouts; files route
├── routes/ai.cjs               # attach layouts; POST /api/rich/outline; generate with plan;
│                               #      slide with layoutId / relayout; usage layout_changed
├── rich-deck.cjs               # plan prompt with the library; TEMPLATE LAYOUT block + image;
│                               #      parsePlan checks; relayout prompt
└── app.cjs                     # pass the slide renderer to the templates service

app/storymotion/
├── admin/templates/LayoutLibrary.tsx   # NEW: Layouts section (build, previews, curate)
├── admin/templates/TemplateEditor.tsx  # mounts it; publish warning
├── admin/api.ts                        # buildLayouts; saveDraft layouts
├── templates.ts                        # template layouts from the version route
├── rich/shell.ts, rich/deck.ts         # RichDeck.layouts, slide layoutId/layoutBy
├── rich/client.ts                      # outline, plan, layoutId, relayout
├── rich/useRichGeneration.ts           # check on library slides; changeLayout + undo
├── wizard/StoryMotionWizard.tsx        # Review outline step
├── wizard/OutlineReview.tsx            # NEW
├── RichEditor.tsx                      # Change layout menu + undo
└── rich/LayoutPicker.tsx               # NEW: previews with labelled stand-ins (shared)

app/storymotion/__tests__/
├── template-layouts.test.ts            # NEW: extraction, merge, plain copy, validation
├── template-layouts-routes.test.ts     # NEW: build/edit/publish/version/files, 403 for users
├── layouts-generation.test.ts          # NEW: plan prompt, parsePlan, slide block, outline, relayout
├── templates-store.test.ts             # + migration 7
└── helpers/template-fixtures.ts        # + several layouts, example slides on Title Only, chart
```

**Structure Decision**: the existing web-app layout. Two new server modules
(`templates/layouts.cjs`, and the outline route inside `routes/ai.cjs`) and three new UI
components; everything else extends the 005, 009 and 010 files.

## Delivery order (maps to user stories)

1. **Foundation**: migration 7, the store, and test fixtures.
2. **US2 Build and curate (P1)**:
   - extraction and plain copy;
   - renders and pictures;
   - AI proposal;
   - background build;
   - admin routes;
   - Layouts section;
   - publish warning;
   - audit and tests.
3. **US1 Generation (P1)**:
   - layouts reach the plan and slide prompts;
   - deck snapshot and slide fields;
   - slide check on library slides;
   - statistics.

   US1 + US2 are the MVP, checked on BU Germany.
4. **US3 Outline review (P2)**: plan-only route, generate from plan, wizard step.
5. **US4 Change layout (P2)**: relayout route, editor menu, undo, check.
6. **Polish**: quickstart walkthrough, blind review (SC-002), roadmap.

## Complexity Tracking

No violations to justify.
