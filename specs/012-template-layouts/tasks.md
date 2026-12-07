---

description: "Task list for 012-template-layouts"
---

# Tasks: Template layout library

**Input**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/http-api.md](contracts/http-api.md),
[quickstart.md](quickstart.md)

**Tests**: required (Constitution III): tests first for server logic and for every
library-changing action as a regular user (SC-006). Paths are from the repository root. Tests live
in `app/storymotion/__tests__/` and run with `npm test`; browser tests use `findBrowser` and are
skipped when none is found; renderer tests use `helpers/fake-soffice.cjs` where the real
LibreOffice is not needed.

**Organization**: Setup → Foundation → US2 (build and curate, P1) → US1 (generation, P1) → US3
(outline review, P2) → US4 (Change layout, P2) → Polish. US1 and US2 are the MVP. US1 needs a
library to exist, so US2's build comes first even though both are P1.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Confirm the branch `012-template-layouts` starts from `main` (b8a13ef or later), and that
  `npm test` and `npx tsc --noEmit` pass. Record the base and counts here.
- [X] T002 [P] Extend `app/storymotion/__tests__/helpers/template-fixtures.ts` `makePptx` with
  `layouts?: Array<{ name: string; shapes?: string; picture?: Buffer }>` (several slideLayouts
  under the one master, each with its own `cSld name`, optional shapes and an optional
  decorative picture) and `slides[].layout` (which layout a slide uses, default the first),
  `slides[].shapes` (extra spTree XML) and `slides[].chart` (a doughnut chart part, as in
  `import-charts.test.ts`). Keep every existing caller working.

---

## Phase 2: Foundation (blocks US1–US4)

- [X] T003 [P] Test first, in `app/storymotion/__tests__/templates-store.test.ts`: migration 7 on a
  database at migration 6 with rows in every touched table:
  - `template_drafts` gains `layouts` (null) and `layouts_status` ('none');
  - `template_versions` gains `layouts` (null) and stays append-only (UPDATE and DELETE still
    refused);
  - `template_files` accepts roles `layout-full` / `layout-plain` and keeps every row;
  - `template_events` accepts `layouts_build` / `layouts_edit` and keeps rows and triggers;
  - `activity_calls` accepts kind `outline`;
  - `usage_events` accepts type `layout_changed`;
  - all old values are still accepted.
- [X] T004 Implement migration 7 in `server/store/migrations.cjs`:
  - `ALTER TABLE … ADD COLUMN` for drafts and versions;
  - table rebuilds (create `_new` → copy every column → drop → rename → recreate indexes and
    append-only triggers) for `template_files`, `template_events`, `activity_calls` and
    `usage_events`, following migrations 4 and 6 (`TEMPLATE_ACTIONS`, kind and type lists).

  Run T003.
- [X] T005 [P] Test first, in `templates-store.test.ts`:
  - `saveDraft` stores and returns `layouts` and `layoutsStatus`;
  - `publish` copies `layouts` into the new version and `version(id, v)` returns it;
  - `isPublicFile` is true for a `layout-plain` file of any published version (also after
    unpublish) and false for `layout-full`;
  - `allReferencedShas` includes layout preview files, so the orphan purge keeps them.
- [X] T006 In `server/store/templates.cjs`:
  - read and write `layouts` and `layouts_status` on drafts;
  - `layouts` on versions (`create`, `saveDraft`, `publish`, `get`, `version`);
  - a `setLayoutsStatus(id, status, layouts?)` for the background job;
  - `isPublicFile` / `allReferencedShas` per T005.

  Run T005.

**Done 2026-11-23**: base `main` b8a13ef (614/614, tsc clean); after the foundation 616/616, tsc clean. Migration 7 also keeps each older migration on its own value lists (USAGE_TYPES_V2, CALL_KINDS_V4, TEMPLATE_ACTIONS_V6), so a fresh database accepts the 012 values only from migration 7. Store: `setLayouts(id, {status, layouts, by, at})` for the background build (bumps the revision).

**Checkpoint**: the database holds libraries; nothing uses them yet.

---

## Phase 3: User Story 2 — Admins build and curate a library (P1) 🎯 MVP part 1

**Goal**: an uploaded PowerPoint template gets a proposed library (exact previews, proposed
names, purposes and kinds, guidance pages hidden) that admins curate and publish under 005's
rules.

**Independent test**: quickstart §2 on BU Germany – Bright.

### Tests for US2 (write first)

- [X] T007 [P] [US2] Create `app/storymotion/__tests__/template-layouts.test.ts` for
  `server/templates/layouts.cjs` pure parts, on a `makePptx` fixture (3 layouts incl. "Title Only
  (Bright theme)" and "Title Only (Dark theme)", 5 example slides, one with a chart, one an
  instruction slide "Please note: …", one layout unused):
  - `candidates(buffer)`:
    - one per example slide plus one per unused layout;
    - a file with layouts and no example slides gives one entry per layout (edge case);
    - each with `from`, `theme` ("Bright"/"Dark"), `areas` (kinds and % boxes) and `arrangement`;
    - the arrangement contains no example text;
    - a chart area carries its kind and not its data;
  - `mergeNearIdentical`: two slides with the same layout and rounded areas become one; theme
    variants stay separate;
  - the cap: 70 candidates → 60 entries and `leftOut: 10`, example slides first;
  - `validateLayouts(next, current)`:
    - names 1–60 and unique;
    - kinds from the list;
    - ids unchanged and none missing;
    - order kept;
    - each failure gives its `field`;
  - `layoutsWarning(entries)`: `["opening"]` when no visible opening, `["content"]` when no
    visible text/comparison/figures/statement, `[]` otherwise.
- [X] T008 [P] [US2] In the same file:
  - `plainCopy(buffer)`:
    - every `<a:t>` on slides, layouts and masters is empty;
    - slide pictures point to a stand-in;
    - layout and master pictures are kept;
    - chart frames become empty frames;
    - the zip still opens and has the same slide count;
  - `derivedDeck(buffer, unusedLayouts)` appends one empty slide per unused layout, with valid
    rels and content types.
- [X] T009 [P] [US2] In the same file: `proposeEntries(candidates, runText)`:
  - with a fake `runText` returning JSON, names, purposes, kinds and `hide` + `reason` are
    applied;
  - with an invalid answer or a throwing `runText`, entries keep the file's names, have no
    purpose and are all visible;
  - the prompt holds at most 120 characters of each example's text and no picture.
- [X] T010 [P] [US2] Create `app/storymotion/__tests__/template-layouts-routes.test.ts` (harness
  `startApp`, admin and user cookies, a fake renderer and a fake AI injected through the
  templates service):
  - `POST /api/admin/templates/:id/draft/layouts` answers 202 with `layoutsStatus: "building"`,
    then the admin view shows `ready` with entries and preview URLs;
  - an HTML template gives `400 not_pptx`;
  - `PUT …/draft` with `layouts` renames, hides and reorders; `400 invalid_layouts` for a duplicate
    name; `409` on a stale `baseRevision`;
  - `publish` without a visible opening gives `409 layouts_incomplete`; with `confirmLayouts:
    true` it publishes;
  - `GET /api/templates/:id/versions/:v` lists visible entries only, without arrangement, `from`,
    hidden reasons or full previews;
  - `GET /api/templates/:id/files/:sha` serves a `layout-plain` file and refuses a `layout-full`
    one to users;
  - **SC-006**: as a regular user, every library-changing call (build, PUT with layouts, publish,
    sample with `layoutId`) gets 403, is recorded in `access_events`, and the library is
    unchanged;
  - `template_events` holds `layouts_build` and `layouts_edit` (ok) and the refused attempts.

### Implementation for US2

- [X] T011 [US2] Create `server/templates/layouts.cjs` with the pure parts (research R1):
  - `candidates(buffer)`, using `pptx-layout.cjs` `slideLayout`/`layoutText` on each slide, its
    layout and its master, plus `readChart` from `server/pptx-chart.cjs` for the chart kind;
  - `mergeNearIdentical`;
  - the 60 cap;
  - `validateLayouts` and `layoutsWarning`;
  - `plainCopy(buffer)` and `derivedDeck(buffer, unused)` (research R3), adm-zip in memory.

  Run T007–T008.
- [X] T012 [US2] In `server/templates/layouts.cjs`, `proposeEntries(candidates, runText)`
  (research R2): one text call, strict JSON parse, the fallback names. Run T009.
- [X] T013 [US2] In `server/templates/layouts.cjs`, `renderPreviews({ derived, plain }, { renderer,
  browser })`:
  - `renderer.toPdfs([derived, plain])`;
  - draw both PDFs page by page with pdf.js in one puppeteer page (the `withPage` pattern of
    `server/icon-crop.cjs`; load `pdfjs-dist` from `node_modules` into the page);
  - 1280 px JPEG, quality 0.85;
  - first try pdf.js inside the page (an ES module from `node_modules`, served to the page as a
    script); if it cannot load, the build goes on without pictures (previews drawn from areas,
    `built.renderer: false`), never a failed build; record in this task which path worked;
  - return `[{ full, plain }]` per page;
  - no renderer or a failure → `null` (previews drawn from areas in the app).

  A browser test, skipped without Chrome and LibreOffice, renders the fixture and gets one
  picture pair per slide.
- [X] T014 [US2] In `server/templates/service.cjs`:
  - **`buildLayouts(user, id, { baseRevision })`**:
    - checks admin, conflict and pptx;
    - sets `layouts_status` to `building` and returns at once;
    - in the background: reads the source (`sourceFile` + blobs), then `candidates` → merge/cap
      → `proposeEntries` → `renderPreviews`;
    - stores the pictures with `putBlob` and `linkFile` (roles `layout-full`/`layout-plain`);
    - saves `layouts` with status `ready`, or `failed` and the reason;
    - appends a `layouts_build` event (ok/failed, counts only).
  - **`saveDraft`** accepts `layouts` edits through `validateLayouts`, records `layouts_edit`.
  - **`publish`** checks `layoutsWarning` unless `confirmLayouts`.
  - **`replaceSource`** rebuilds the library.
  - **`upload`** of a pptx starts a build.
  - **`publicOf`** adds the public layouts (data-model "What regular users receive").
  - **`layoutsFor(id, version)`** returns the visible entries with arrangement and plain preview
    sha, for generation.

  Pass the slide renderer and browser to `createTemplatesService` in `server/app.cjs`.
- [X] T015 [US2] In `server/routes/templates.cjs`:
  - `POST /api/admin/templates/:id/draft/layouts` (admin);
  - `PUT …/draft` and `publish` pass `layouts` / `confirmLayouts` through;
  - the version route returns `layouts`;
  - the files route serves `layout-plain` per `isPublicFile`.

  In `server/routes/ai.cjs` the admin sample route accepts `layoutId` (1 slide). Run T010.
- [X] T016 [P] [US2] In `app/storymotion/admin/api.ts`: `buildLayouts(id, baseRevision)`;
  `saveDraft` accepts `layouts`; `publish(…, { confirmLayouts })`; `streamSample(…, { layoutId })`.
- [X] T017 [P] [US2] Create `app/storymotion/rich/LayoutPicker.tsx`:
  - a preview card: the plain picture, or a drawing from `areas` in the template's palette when
    there is none, with labelled stand-ins (Title, Text, Picture, Figure) drawn from `areas`
    over it;
  - a grid with selection, used by US2, US3 and US4;
  - keyboard and screen-reader labels.
- [X] T018 [US2] Create `app/storymotion/admin/templates/LayoutLibrary.tsx`:
  - **Build** "Build layout library" (or "Rebuild from the file") and the building/failed state,
    polling the template every 3 s while it builds;
  - **Entries**: the full picture next to the plain preview (T017), name and purpose fields, kind
    chips, a Visible toggle with the hidden reason, and Up/Down order;
  - **Header**: "n entries · m hidden · k left out", and when `built.renderer` is false: "Previews
    are drawn approximately: the slide renderer was not available";
  - **Sample**: "Try this layout with AI" (one sample slide);
  - **Saving**: edits saved through `saveDraft` with `baseRevision`; conflicts use the editor's
    existing conflict dialog.

  Mount it in `TemplateEditor.tsx` for PowerPoint templates only. On publish, show the
  `layouts_incomplete` warning with "Publish anyway".
- [X] T019 [US2] Run `npm test` and `npx tsc --noEmit`. In a separate app copy with a copy of the
  person's data, build and curate BU Germany – Bright (quickstart §2), record the time and the
  entry counts, and commit ("012 US2: layout library built and curated in the back-office").

**Done 2026-11-23** (T015 open: the admin's "Try this layout with AI" sample needs generation in a
layout, so it comes with US1; the refusal for users is already tested). `npm test` 629/629, `tsc`
clean. Changes from the plan:
- **Arrangement text.** It is built from the areas, not with `layoutText`: that writes the shapes'
  example text, which FR-017 forbids.
- **Placeholders.** Empty placeholders are read by `placeholdersOf`: the slide reader skips
  shapes with no text, fill or line, which dropped a layout's picture prompts.
- **Hidden shapes.** `server/pptx-layout.cjs` now skips hidden shapes and hidden groups. BU
  Germany's master has a hidden 150-rectangle alignment grid and hidden SEC stamps that showed
  up as decorations, in 009 imports too.
- **Charts in the plain copy.** They keep their shapes and lose their labels, instead of being
  removed: the AI's visual target needs the arrangement.
- **pdf.js.** It loads in the headless page through request interception (no fallback needed).
- **Auto-build.** It is opt-in (`layouts.auto`): on in the app, off in the test harness, so tests
  never start a real AI build.

BU Germany – Bright in the app (copy of the person's data):
- 52 entries (48 example slides + 4 unused layouts), built in about 2.5 min (renders 35 s).
- Proposals are readable, with fitting kinds; the theme variant is in each name.
- The title page and the icon sheet were proposed hidden, with their reasons.

**Checkpoint**: libraries can be built, curated and published; generation does not use them yet.

---

## Phase 4: User Story 1 — Generated slides follow the template's layouts (P1) 🎯 MVP part 2

**Goal**: with a published library, every generated slide uses one of its visible layouts,
picked by role, built from the layout's picture and arrangement, and checked by 010's slide
check. Decks keep their library.

**Independent test**: quickstart §3.

### Tests for US1 (write first)

- [X] T020 [P] [US1] Create `app/storymotion/__tests__/layouts-generation.test.ts`:
  - `buildPlanPrompt` with layouts lists ids, names, purposes and kinds and the role rules, and
    not the ten generic names; without layouts it is unchanged;
  - `parsePlan` with layouts: an unknown id is replaced by a visible layout fitting the slide's
    role (opening for slide 1, closing for the last); the same layout on two slides in a row is
    swapped for the next visible layout fitting the second slide's role (kept when nothing else
    fits, FR-007); with nothing fitting it falls back to
    "list"; hidden ids never survive;
  - `buildSlidePrompt` with a `layout`: a "TEMPLATE LAYOUT" block with its name and arrangement,
    no "Suggested layout" line, the rule "use no text of the example", and the rule that a
    picture area with no picture of the deck gets a placeholder in the template's colours (photo
    dividers);
  - `generateSlide` attaches the plain preview as the **first** image and never the full one.
- [X] T021 [P] [US1] In the same file, through the harness (fake AI):
  - generating with a library template makes `applyTemplateGuide` attach the version's layouts;
  - the `plan` event carries `layoutId` and `layoutBy: "ai"` per slide and the deck's `layouts`
    snapshot;
  - a built-in template's generation is unchanged (FR-013);
  - the browser cannot inject a library (a `layouts` field in the body is ignored).
- [X] T022 [P] [US1] In `app/storymotion/__tests__/rich.test.ts`:
  - `applyRichEvent` keeps `layouts`, `layoutId` and `layoutBy` on the deck and slides;
  - a deck saved and re-opened keeps them;
  - an old deck without them behaves as today.

### Implementation for US1

- [X] T023 [US1] In `server/routes/ai.cjs` `applyTemplateGuide`: for an uploaded template with a
  library, set `style.layouts = templates.layoutsFor(id, version)` (server-side only; delete any
  `layouts` the browser sent).
- [X] T024 [US1] In `server/rich-deck.cjs` (research R5):
  - `buildPlanPrompt(story, count, extra, layouts?)`;
  - `parsePlan(raw, count, max, layouts?)` with the role fallback;
  - the story branch of `generateRichStream` passes the layouts, emits `layoutId`/`layoutBy` and a
    `layouts` snapshot (the public fields) on the plan event;
  - `buildSlidePrompt` takes `layout` (the TEMPLATE LAYOUT block);
  - `generateSlide` prepends the layout's plain preview, read from blobs by sha, as the first image;
  - `generateOneSlide` takes `layoutId` (look it up in `style.layouts`).

  Run T020–T021.
- [X] T025 [US1] In `app/storymotion/rich/shell.ts`, `rich/deck.ts` and `rich/client.ts`:
  - `RichDeck.layouts`, `RichSlide.layoutId` / `layoutBy`;
  - `applyRichEvent` stores them;
  - `generateRichSlide` sends `layoutId`;
  - `templates.ts` keeps a template's public `layouts` from the version route.

  Run T022.
- [X] T026 [US1] In `app/storymotion/rich/useRichGeneration.ts`: `queueCheck` also runs for
  slides with a `layoutId` (research R8), with no original texts for a story slide, and the end
  report includes them.
- [X] T027 [US1] Statistics (research R9):
  - `server/routes/decks.cjs` adds `layouts` and `chosenBy` counts to the `deck_generated` detail,
    from the saved content;
  - `server/store/admin.cjs` adds a per-template "Layouts used" query;
  - the admin statistics screen shows it per template (count per layout, % chosen by a person).

  Test in `admin-stats` style: counts only, no names of decks.
- [X] T028 [US1] Run `npm test` and `tsc`. In the app copy, generate 2 decks of 10 slides with BU
  Germany – Bright and one with a built-in template; check quickstart §3. Commit ("012 US1:
  generated slides follow the template's layouts").

**Done 2026-11-24.** `npm test` 636/637 (the one failure, a WebP export test, passes alone: load
timing), `tsc` clean, layout and template tests 130/130. In the app copy (BU Germany – Bright, 52
entries, published as v3 with "Publish anyway"): a 10-slide story deck in 177 s, plan = cover,
agenda, divider, key message, divider, three categories, divider, milestones, two columns, end
slide; no layout twice in a row; all chosen by the AI; the deck keeps a 50-entry snapshot; the
`deck_generated` detail carries the layout counts. A built-in deck (Executive, 199 s) is
unchanged: the ten generic layouts, no snapshot. Changes from the plan:
- **T022.** The deck snapshot test is in `layouts-generation.test.ts`, not `rich.test.ts`.
- **T027.** "Layouts used" shows in the template's Layouts section (published templates), from
  `GET /api/admin/templates/:id/layout-usage`; `deck_generated` also carries `templateId`.
- **T015.** "Try this layout with AI" on each library entry streams one sample slide in that
  entry (hidden ones too) into the editor's AI sample.
- **Seen.** The milestones slide placed one label away from its dot; the slide check (overlap,
  cut-off) does not catch that kind of fault.

**Checkpoint (MVP)**: US1 + US2 work on BU Germany.

---

## Phase 5: User Story 3 — Outline review (P2)

**Goal**: an optional review of the planned slides with their layouts before generating.

**Independent test**: quickstart §4.

- [X] T029 [P] [US3] Tests in `layouts-generation.test.ts`:
  - `POST /api/rich/outline` returns the plan with layouts and `templateVersion`, recorded as
    activity `outline`;
  - `POST /api/rich/generate` with a `plan` skips the plan call (the fake AI is asked only for
    slides) and keeps `layoutBy: "person"` where given;
  - `400 invalid_plan` for 0 or 31 slides or an unknown layout;
  - a plan made with version 1 still generates in version 1 after version 2 is published;
  - without a library, the plan's layouts are generic names.
- [X] T030 [US3] In `server/routes/ai.cjs` and `server/rich-deck.cjs`:
  - `/api/rich/outline` (the story plan call only);
  - `generateRichStream` accepts `payload.plan` (checked, then used in place of the plan call);
  - the generate body check (`checkGenerateBody`) validates it.

  Run T029.
- [X] T031 [US3] Create `app/storymotion/wizard/OutlineReview.tsx`:
  - the planned slides (number, title, chapter, one-line summary) with a small layout preview
    (T017) and a picker: the template's visible layouts, or the ten generic ones, plus "Let AI
    choose";
  - Back and Generate buttons.

  In `StoryMotionWizard.tsx`, a "Review outline" button on the story step (Generate stays as
  today), which calls `rich/client.ts` `planOutline`. Generate from the review sends the `plan`.
- [X] T032 [US3] Run tests and `tsc`; check quickstart §4 in the app copy; commit.

**Done 2026-11-24.** Outline in 20–28 s on BU Germany – Bright; a layout set by hand is kept
(`layoutBy: "person"`) and the AI's picks around it follow the role rules with no repeat
(`assignLayouts` keeps person picks while it walks the slides). Changes from the plan: the
outline reply also carries the `layouts` snapshot (for the previews); `generateRichStream`
takes a `runText` option (tests); the generate route pins `style.templateVersion` to the plan's.

---

## Phase 6: User Story 4 — Change layout in the editor (P2)

**Goal**: redraw a slide in another layout with the same content, undoable and checked.

**Independent test**: quickstart §5.

- [X] T033 [P] [US4] Tests in `layouts-generation.test.ts`:
  - `/api/rich/slide` with `relayout: { layoutId, html }` builds a prompt holding the current HTML
    as content, the target layout block and its preview image, and the rule "keep every text;
    report what was shortened";
  - `400 invalid_body` for an unknown layout or html over 200 000 characters;
  - a success records a `layout_changed` usage event with ids only;
  - for a template without a library, a generic layout name is accepted.
- [X] T034 [US4] In `server/rich-deck.cjs` and `server/routes/ai.cjs`: `relayout` in
  `generateOneSlide` (the relayout prompt block, the review notes) and the `layout_changed` usage
  event. Run T033.
- [X] T035 [US4] In `app/storymotion/rich/useRichGeneration.ts`, `changeLayout(id, layoutId)`:
  - keep the slide as it was;
  - call `generateRichSlide` with `relayout` (the deck's own `layouts` snapshot for previews);
  - set `layoutId`, `layoutBy: "person"`, the html and the review notes;
  - queue the slide check, with the previous version's texts as the original texts;
  - on failure, the slide is unchanged and the error is shown.

  Return an `undoLayout(id)` that restores the kept slide exactly.
- [X] T036 [US4] In `app/storymotion/RichEditor.tsx`:
  - a "Change layout" button in the slide panel opens the picker (T017), with the deck's
    `layouts` (or the ten generic ones) and the current one marked;
  - while it runs, the slide shows "Redrawing…";
  - afterwards a note "Layout changed · Undo" (Undo calls `undoLayout`) and the review notes.

  The change is saved by autosave as an edit (version history).
- [X] T037 [US4] Run tests and `tsc`; check quickstart §5 (20 changes, undo) in the app copy;
  commit.

**Done 2026-11-24, partly checked.** 3 changes in the app copy (not 20): 43–55 s each (target
30 s); "Redrawing…", saved by autosave, Undo restores the slide exactly. What the AI shortened
comes back in a closing `<!-- CHANGED: … -->` comment, turned into review notes. The slide check
runs on every change with the previous version's texts. `layout_changed` carries
`{ templateId, from, to }`.

---

## Phase 7: Polish

- [X] T038 [P] Privacy test in `template-layouts-routes.test.ts`: build a library from a fixture
  whose slides hold a unique marker text, then:
  - the marker appears in no user-facing route reply, in no log line, and in no generated slide
    prompt;
  - only the admin view's full previews may show it (FR-017).
- [X] T039 Walk through the whole of [quickstart.md](quickstart.md) in the app copy and fill in
  its Results; the blind review of SC-002 needs a reviewer (the person).
  Results filled 2026-11-24. 20 layout changes done later that day (0 silent losses, median 50 s;
  about 50 s accepted for now). Blind review: round 1 74%, fixes A–C, round 2 **96%** (SC-002 met).
  Not done: §6 in the app (covered by tests), curate + publish timed with a person.
- [X] T040 [P] Update `docs/ROADMAP.md` row 13 (status, decisions) and
  `specs/005-admin-templates/spec.md` "out of scope" notes where 012 now covers them.
- [X] T041 Run `npm test` and `tsc`; commit; ask the person before merging or pushing.

---

## Dependencies & execution order

- **Setup (T001–T002)** first.
- **Foundation (T003–T006)** blocks everything.
- **US2 (T007–T019)** before US1: generation needs a library.
- **US1 (T020–T028)** after US2.
- **US3 (T029–T032)** and **US4 (T033–T037)** after US1; they are independent of each other
  except for the shared `LayoutPicker` (T017, in US2).
- **Polish (T038–T041)** last.
- Shared files, so do these one after the other:
  - `server/rich-deck.cjs` (T024, T030, T034);
  - `server/routes/ai.cjs` (T015, T023, T030, T034);
  - `useRichGeneration.ts` (T026, T035).

## Parallel opportunities

- T002 with T003.
- US2 tests T007–T010 together, then T016 and T017 alongside T011–T015.
- US1 tests T020–T022 together.
- US3 and US4 with two people.

```text
US2: T007 T008 T009 T010 (tests)  →  T011 → T012 → T013 → T014 → T015
                                     T016 ‖ T017  →  T018  →  T019
```

## Implementation strategy

1. **MVP** = Setup + Foundation + US2 + US1 (T001–T028), checked on BU Germany.
2. Then US3 and US4.
3. Commit per phase; never merge or push without the person's OK.
