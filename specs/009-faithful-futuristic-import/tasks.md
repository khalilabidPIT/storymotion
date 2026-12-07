# Tasks: Faithful and better PowerPoint imports

**Status 2026-11-20:** US1–US4 (T001–T050) done and merged into `main`. US5, US6 and the polish
phase (T051–T066) are not done here: they move to a follow-up feature, `010-lighter-checked-imports`
(roadmap row 11), to re-plan from `main`.

**Update 2026-11-23:** delivered by `010-lighter-checked-imports`
([its tasks](../010-lighter-checked-imports/tasks.md)): T051–T055 (US5, lighter pictures) → 010
T003–T011; T056–T061 (US6, slide check) → 010 T012–T020; T062 (logs) → 010 T005, T014, T021;
T063 (roadmap) → 010 T024; T064 (timing) → 010 T022; T065 (walkthrough) → 010 T022–T023; T066
(the person's rating) → 010 T025. The unchecked boxes below are kept as written in 009.

Done on this branch beyond these tasks, after a review of the reference deck in PowerPoint:

- **Open deck** opens an HTML slide deck made elsewhere as it is, with no AI and no template. It
  keeps the deck's slides, styles, pictures, fonts and script animations
  (`app/storymotion/rich/foreignDeck.ts`, `foreign-deck.test.ts`).
- The PowerPoint export now keeps:
  - endless loops, CSS and SMIL;
  - colour changes, as crossfades;
  - colour flashes and chases;
  - width growth, as wipes;
  - outlined text;
  - script demos, recorded in full and replayed in step.

  It also no longer shows content before its entrance, or loses it at the end
  (`server/pptx-export.cjs`, `server/pptx-timeline.cjs`, `server/pptx/*`, `pptx-loops.test.ts`).
  How it was checked, and what is still static: `docs/html-deck-to-animated-pptx.md`.

**Input**: design documents in `specs/009-faithful-futuristic-import/`:

- [plan.md](plan.md)
- [spec.md](spec.md)
- [research.md](research.md)
- [data-model.md](data-model.md)
- [contracts/](contracts/)
- [quickstart.md](quickstart.md)

**Tests**: required for server logic (Constitution III). Each story's tests come first and must
fail before its implementation.

Run the tests with Node 24:

```sh
PATH=/c/Users/Khalil_ABID/AppData/Local/nvm/v24.13.0:$PATH npm test
```

Commit after each phase.

**Format**: `- [ ] T### [P?] [US?] description, with its file path`. `[P]` marks tasks that touch
different files and do not depend on unfinished tasks.

---

## Phase 1: Setup

- [X] T001 Create an anonymised fixture `app/storymotion/__tests__/fixtures/009-summaries.json`.
  - It holds the slide summary (`words`, `blocks`, `columns`, `pictures`, `smallPictures`,
    `table`) of each of the 14 reference slides, as computed from the reference PowerPoint by a
    scratch script, plus the expected tier.
  - It must hold no deck text, only counts and the expected tier.
- [X] T002 [P] Create a small synthetic PowerPoint builder in
  `app/storymotion/__tests__/helpers/pptx-fixture.ts`, using adm-zip. It builds 1-slide decks
  with a freeform icon, a group icon of 3 shapes, a gradient-filled shape, a text box over a
  card, and a picture. It is reused by the artwork tests. (Reuse any existing helper in
  `__tests__/helpers` if one already builds PowerPoint files.)

---

## Phase 2: Foundational (blocks the user stories)

- [X] T003 Extend the figure shape in `server/rich-deck.cjs` (`extractPptx`): every PowerPoint
  figure keeps `frame: { x, y, w, h }` (% of the slide), from its layout item. `normFigures`
  accepts and caps `artwork` (boolean) and `frame`. This adds the data-model fields; no
  behaviour changes.
- [X] T004 Add a slide-summary builder `slideSummary(slide)` in `server/rich-deck.cjs`, from the
  layout items of `extractPptx`, following [data-model.md](data-model.md) "Slide summary". Test
  it in `app/storymotion/__tests__/rich.test.ts` on a 3-column synthetic slide.

**Checkpoint**: `npm test` passes; imports behave as before.

---

## Phase 3: User Story 1, tiers (P1) 🎯 MVP

**Goal**:

- Each slide is pre-set to Faithful (A) or Redesign (B).
- The person can switch it in the picker.
- The rebuild uses tier-specific rules.

**Independent test**: import the reference PowerPoint.

- The picker shows the expected tiers.
- After switching one slide, the request carries that choice.
- Tier A slides keep their arrangement; tier B slides are recomposed with all their content.

### Tests for US1

- [X] T005 [P] [US1] Write `app/storymotion/__tests__/slide-tier.test.ts`. It checks:
  - `slideTier` on every fixture summary from T001 gives the expected tier;
  - the boundary cases of each rule in research R1;
  - `reason` is ≤ 80 characters.
- [X] T006 [P] [US1] Add to `app/storymotion/__tests__/rich.test.ts`:
  - `checkGenerateBody` refuses bad `tiers` with `invalid_tiers`: wrong length, a bad value,
    or a non-array;
  - `checkGenerateBody` accepts good ones;
  - `buildSlidePrompt` with `tier: "A"` contains TIER_A_RULES, the signature line and
    HIGHLIGHT_RULE;
  - `tier: "B"` contains TIER_B_RULES (hero element, verbatim, nothing invented) and
    HIGHLIGHT_RULE;
  - no tier gives today's text for a story;
  - the `plan` event carries `tier` and `texts`, with `texts` capped at 200 items of 300
    characters;
  - with the **Executive** template, the prompt still contains the tier A and tier B rules
    (FR-022);
  - `motionIssues(html, "A")` accepts a slide whose only bespoke effect is one signature (no
    separate loop), but still requires entrances; `motionIssues(html, "B")` keeps today's
    check.
- [X] T007 [P] [US1] Add to `app/storymotion/__tests__/pptx-outline-route.test.ts`: the
  `outline` event gives each slide `tier` and `tierReason`.
- [X] T008 [P] [US1] Add to `app/storymotion/__tests__/kept-slides-client.test.ts`:
  - `outlineSlides` keeps `tier` and `autoTier`;
  - `setTier` changes one slide;
  - `setAll` keeps the tiers;
  - `requestParts` returns `tiers` aligned with `rebuild`; kept slides have none;
  - `pdfSlideSummary(blocks)` counts words, blocks and columns (blocks sharing a left edge) and
    detects a table grid, on synthetic PDF page blocks.
- [X] T009 [P] [US1] Add to `app/storymotion/__tests__/rich.test.ts`: `generateOneSlide` with
  `tier` passes it to the prompt. `source: "pptx"` without a tier defaults to A.

### Implementation for US1

- [X] T010 [US1] Create `app/storymotion/rich/slide-tier.mjs`.
  - It exports `slideTier(summary) → { tier, reason }`, following research R1.
  - It is plain JavaScript with no imports.
  - The server loads it with `require()`: check that Node 22.13 and 24 load it without a flag.
    If they cannot, fall back to a `.cjs` copy generated by a build step, and record that in
    research.md.
  - Adjust the R1 thresholds until all 14 reference summaries from T001 give the target tiers,
    and record the final values in research.md R1.
- [X] T011 [US1] In `server/rich-deck.cjs`, `pptxOutline` adds `tier` and `tierReason` from
  `slideTier(slideSummary(s))` (depends on T004 and T010).
- [X] T012 [US1] In `server/rich-deck.cjs`:
  - write `TIER_A_RULES` (today's KEEP_LOOK_RULES plus the signature line), `TIER_B_RULES` and
    `HIGHLIGHT_RULE`, as in [contracts/slide-prompt.md](contracts/slide-prompt.md);
  - `buildSlidePrompt` takes `tier`;
  - `figureRules` adds the tier B wording for pictures: next to their label, not at their
    place;
  - keep `KEEP_LOOK_RULES` as an alias of TIER_A_RULES for existing callers and tests.
- [X] T013 [US1] In `server/rich-deck.cjs`, make the motion check tier-aware (research R4,
  "Motion check per tier"):
  - `motionIssues(html, tier)`: for tier A, one signature counts as both the bespoke visual and
    the loop;
  - `MOTION_RULES` gets tier A wording: entrances plus exactly one signature;
  - `generateSlide` passes the tier.
- [X] T014 [US1] In `server/rich-deck.cjs`:
  - `checkGenerateBody` validates `tiers`;
  - `generateRichStream` maps `tiers` onto the picked slides; the default is A for PowerPoint
    and PDF slide decks;
  - the plan event gains `tier` and `texts` (the original's runs from `extractPptx`, and the
    PDF page blocks);
  - `generateSlide` receives `tier`;
  - a tier B slide whose first answer fails takes its retry with the tier A prompt (edge case);
  - `generateOneSlide` accepts `tier`.
- [X] T015 [US1] In `app/storymotion/rich/sourceSlides.ts`, add `tier`, `autoTier` and
  `tierReason` to `SourceSlide`, plus `setTier`. `outlineSlides` reads them from the outline.
  `requestParts` returns `tiers`. For PDF slide decks, add `pdfSlideSummary(blocks)` (the same
  summary fields as data-model.md, from the page's text blocks), and `loadPdfSlides` computes
  the tiers with `slideTier(pdfSlideSummary(…))` in the browser.
- [X] T016 [US1] In `app/storymotion/rich/SlidePicker.tsx`, add a per-slide Faithful / Redesign
  switch on rebuilt slides (hidden on kept slides). The reason shows as its tooltip, and "Reset"
  restores the automatic choice. Style it in `app/storymotion/editor.css`.
- [X] T017 [US1] In `app/storymotion/rich/client.ts` and `app/storymotion/StoryMotionApp.tsx`:
  `RichRequest` gains `tiers`, sent in the generate body; the outline event type gains `tier`
  and `tierReason`.
- [X] T018 [US1] In `app/storymotion/rich/deck.ts` and `app/storymotion/rich/client.ts`:
  - each slide keeps its `tier` from the plan event (on `RichSlide`, optional);
  - `generateRichSlide` (retry) sends it, so a regenerated slide keeps its tier;
  - a deck saved before 009 (no `tier`) loads and regenerates as tier A. Test it in
    `app/storymotion/__tests__/kept-slides-client.test.ts` (data-model.md, "Saved slide").
- [X] T019 [US1] Run `npm test` and `tsc`. Import a synthetic deck through the storymotion-run
  skill: the picker shows the tiers, and the switch reaches the request. Commit.

**Checkpoint**: US1 works on its own (the MVP).

---

## Phase 4: User Story 2, the original slide as visual truth and its artwork kept (P1)

**Goal**:

- The AI sees each original slide's picture.
- Artwork drawn with shapes is kept as transparent original cut-outs.

**Independent test**: import the reference PowerPoint. The icons next to "Partnerships", "IA
Powered PLM" and "Accelerators Off the Shelf", the industry icon row and the infinity logo
show as original artwork, with no dark squares and no rectangles. With
`STORYMOTION_SLIDE_RENDERER=none` the import still succeeds.

### Tests for US2

- [X] T020 [P] [US2] Write `app/storymotion/__tests__/pptx-artwork.test.ts`, using the T002
  decks.
  - `artworkShapes` finds:
    - the freeform;
    - the group icon of 3 shapes holding no text, with a box ≤ 15%;
    - the gradient shape.
  - It does not mark:
    - the text box;
    - a card holding text;
    - a full-width band;
    - a plain line.
  - `artworkCopy`:
    - keeps only the artwork shapes;
    - empties `txBody`;
    - removes `<p:bg>` and pictures;
    - sets `showMasterSp="0"`;
    - keeps the slide count and order of the visible slides;
    - returns the boxes as % of the slide.
  - A deck with no artwork returns `null`.
- [X] T021 [P] [US2] Add to `app/storymotion/__tests__/slide-render.test.ts`:
  - `toPdfs([a, b])` makes one soffice run (fake spawn) and returns 2 buffers in order;
  - `toPdf` delegates to it;
  - the `none` renderer rejects `toPdfs` with `RenderUnavailable`;
  - timeouts and aborts behave as for `toPdf`.
- [X] T022 [P] [US2] Add to `app/storymotion/__tests__/pptx-outline-route.test.ts`, with a fake
  renderer:
  - with artwork: `pdf` and then `artwork { data, pages, boxes }`, from a single `toPdfs` call;
  - without artwork: no `artwork` event;
  - when the artwork drawing fails: `pdf` still arrives, with no `artwork`;
  - the log line has the `artwork` count and no content.
- [X] T023 [P] [US2] Add to `app/storymotion/__tests__/rich.test.ts`:
  - `checkGenerateBody` validates `pages` and `artwork` (caps, `n` among the rebuilt slides,
    id pattern, box range, PNG and JPEG signatures, a cut-out ≤ 300 KB), with the errors
    `invalid_pages` and `invalid_artwork`;
  - all pictures and cut-outs above 120 MB together give `too_large`;
  - `generateRichStream` with pages adds a `page` figure first and never emits it as an asset;
  - cut-outs become figures with `artwork: true`, `frame` and ids `<deck>-s<n>-a<k>`, and are
    emitted as assets;
  - the prompt has SLIDE_PICTURE_RULES and the ARTWORK rule;
  - `missingOriginals` counts an artwork figure that is not shown, and the fix call follows;
  - without pages or artwork, the prompt is exactly as in US1.
- [X] T024 [P] [US2] Write `app/storymotion/__tests__/slide-pictures.test.ts` for the pure
  helpers in `app/storymotion/rich/slidePictures.ts`:
  - `boxToPixels(box, pageW, pageH)`;
  - `cutSize(box)` gives twice the stage size, capped at 1200;
  - `trimBounds(alpha, w, h)` returns the tight box of the non-transparent pixels, or null when
    the picture is empty;
  - `pageJpegSize()` gives 1280 wide.

### Implementation for US2

- [X] T025 [US2] In `server/pptx-layout.cjs`, expose what pptx-artwork needs: each item's fill
  kind (`solid`, `grad`, `patt`, `blip`, `none`), `custGeom`, group membership and leaf count,
  and whether it holds text. Do it without changing `slideLayout`'s existing output, so the
  existing tests still pass.
- [X] T026 [US2] Create `server/pptx-artwork.cjs` with `artworkShapes(slideXml, size, scheme)`
  and `artworkCopy(buffer) → { buffer, boxes } | null`, using adm-zip. Only visible slides, in
  outline order (research R3).
- [X] T027 [US2] In `server/slide-render/libreoffice.cjs`, `toPdfs(buffers, { signal })`
  converts every input in one soffice run (as `drawPictures` does), and `toPdf` wraps it. Add
  `toPdfs` to the none renderer in `server/slide-render/index.cjs`. Update the interface comment.
- [X] T028 [US2] In `server/routes/ai.cjs`, `streamPptxOutline` builds `artworkCopy`, calls
  `toPdfs([buffer, copy])`, emits `pdf` as today, then `artwork` when the copy's page count
  matches. Any artwork failure leaves `pdf` unaffected. Add the `artwork` count to the log line.
- [X] T029 [US2] Create `app/storymotion/rich/slidePictures.ts`:
  - `drawSlidePages(pdfData, ns)` returns JPEGs at 1280 px for the rebuilt slides;
  - `cutArtwork(pdfData, boxes)` draws the pages on a transparent background, cuts and trims
    each box, and returns PNG base64;
  - both use pdf.js, as in `pdfSource.ts`;
  - plus the pure helpers tested in T024.

  A page that fails is skipped (edge case).
- [X] T030 [US2] In `app/storymotion/rich/client.ts`:
  - `streamPptxOutline` handles the `artwork` event, which it passes to the caller;
  - `RichRequest` gains `pages` and `artwork`;
  - `streamRichDeck` sends them.
- [X] T031 [US2] In `app/storymotion/StoryMotionApp.tsx`:
  - when the person confirms the picker, draw the pages and cut the artwork for the rebuilt
    slides only (`slidePictures.ts`), with the progress message "Preparing slide pictures…",
    then send them;
  - when drawing fails, send nothing and import as today;
  - keep the request's pictures within 120 MB by leaving out the slide pictures of the slides
    furthest down the deck first.
- [X] T032 [US2] In `server/rich-deck.cjs`:
  - `checkGenerateBody` validates `pages` and `artwork`;
  - `generateRichStream` (PowerPoint path) adds the page figure and the artwork figures to each
    slide;
  - write SLIDE_PICTURE_RULES and the ARTWORK figure rule;
  - `mustKeep` (or `missingOriginals`) treats `artwork: true` as must-keep;
  - artwork figures skip `traceFigures`.
- [X] T033 [US2] Run `npm test` and `tsc`. Import the reference PowerPoint (or a synthetic deck
  when the reference is not available) through storymotion-run, and screenshot the icon
  slides. Check the `none` renderer path. Commit.

**Checkpoint**: US1 and US2 work on their own.

---

## Phase 5: User Story 3, motion rules (P2)

**Goal**: every slide's animations are defined in the slide, smooth, slow and scoped.

**Independent test**: import the reference PowerPoint. Every animation plays, there are no
stray stripes, and the PowerPoint export succeeds.

### Tests for US3

- [X] T034 [P] [US3] Write `app/storymotion/__tests__/motion-lint.test.ts`. `motionLint` flags:
  - an animation name with no `@keyframes` in the fragment, while the shell's `ipx-*`
    keyframes are allowed;
  - a selector without the `.ipx-IPXID` scope;
  - endless keyframes animating `width`, `left`, `filter` or `box-shadow`, while `transform`,
    `opacity`, `stroke-dashoffset`, `offset-distance` and `background-position` are fine;
  - an endless cycle under 6 s;
  - more than 120 animated elements;
  - an entrance ending after 2.5 s;
  - with tier A, more than one signature (FR-007).

  A clean fragment from the existing tests gives `[]`.
- [X] T035 [P] [US3] Add to `app/storymotion/__tests__/rich.test.ts`:
  - `MOTION_RULES` contains the new rules;
  - the motion fix call in `generateSlide` lists the `motionLint` problems;
  - the fix is kept only when the problems decrease;
  - there is still at most one motion fix call.

### Implementation for US3

- [X] T036 [US3] Create `server/motion-lint.cjs` with `motionLint(html, tier)`, following
  research R5 and the signature count of R4. It parses CSS with regular expressions and works with IPXID not yet replaced. Follow the
  lessons of 008: no `\b` inside template literals; use RegExp literals.
- [X] T037 [US3] In `server/rich-deck.cjs`, extend `MOTION_RULES` (FR-014 to FR-019). The motion
  fix in `generateSlide` uses `motionIssues(html)` and `motionLint(html)` together.
- [X] T038 [US3] Check `app/storymotion/rich/shell.ts`: the `prefers-reduced-motion` rule covers
  slide fragments, and the ipx keyframe names listed in `motion-lint.cjs` match the shell's.
  Add a test in `app/storymotion/__tests__/deck-url.test.ts` asserting that the rule is present.
- [X] T039 [US3] Run `npm test` and commit.

---

## Phase 6: User Story 4, the Capgemini design language in the template guide (P2)

**Goal**:

- The design language and the animation catalogue are in the Capgemini guide.
- Admins can edit built-in guides in the back-office.

**Independent test**:

- Import with Capgemini and then with Executive: only Capgemini shows the language.
- After an admin edits the Capgemini guide, the next import follows the edit.

### Tests for US4

- [X] T040 [P] [US4] Add to `app/storymotion/__tests__/templates-store.test.ts`:
  - migration 6 on a version-5 database (a hidden built-in plus template events) keeps every
    row;
  - `guide` is NULL;
  - the new actions are accepted;
  - updates and deletes of `template_events` are still refused.
- [X] T041 [P] [US4] Add to `app/storymotion/__tests__/templates-service.test.ts`:
  - `setBuiltinGuide` stores the guide and appends `builtin_guide_edit`;
  - `null` resets it and appends `builtin_guide_reset`;
  - `guideFor(builtinId)` returns the stored guide, or nothing;
  - more than 14,000 characters or empty text gives `invalid_guide`;
  - an unknown built-in is refused.
- [X] T042 [P] [US4] Add to `app/storymotion/__tests__/templates-routes.test.ts`:
  - GET and PUT `/api/admin/templates/:id/builtin-guide` work for an admin;
  - a user gets `403`;
  - a missing CSRF token is refused;
  - an uploaded id or an unknown id gives `404`;
  - the log has no guide text.
- [X] T043 [P] [US4] Add to `app/storymotion/__tests__/rich.test.ts` (or `templates-generation`):
  - `withTemplateGuide` puts a built-in's stored guide into `style.guide`;
  - `styleBrief` uses it in place of the file and caps it at 14,000;
  - without a stored guide, the file is used;
  - the Capgemini file contains `## Signature animations`, and other built-in files do not get
    the Capgemini language.

### Implementation for US4

- [X] T044 [US4] Rewrite `app/storymotion/references/capgemini-group-style.md` with the design
  language and a `## Signature animations` catalogue, from reference guidance sections 3, 4 and
  6. Keep the existing structure the slide prompts read. Keep it at ≤ 14,000 characters and
  remove anything that contradicts the tier rules (for example "fix typos silently").
- [X] T045 [US4] In `server/store/migrations.cjs`, add migration 6 (data-model.md): add the
  `guide` column and rebuild `template_events` with `builtin_guide_edit` and
  `builtin_guide_reset` added to `TEMPLATE_ACTIONS`.
- [X] T046 [US4] In `server/store/templates.cjs`, `builtinSettings` returns `guide`. Add
  `setBuiltinGuide(id, guide, actor)`, which upserts the row with `hidden` 0 when the row is
  new.
- [X] T047 [US4] In `server/templates/service.cjs`, add `setBuiltinGuide` with validation and an
  audit event, and `builtinGuide(id)` returning `{ id, guide, custom }`, read from the file when
  nothing is stored. `guideFor` covers built-ins.
- [X] T048 [US4] Add the GET and PUT routes in `server/routes/templates.cjs`. In
  `server/routes/ai.cjs`, `withTemplateGuide` fills built-in guides too. In
  `server/rich-deck.cjs`, raise the caps for `styleBrief` and `payload.guide` to 14,000.
- [X] T049 [US4] In the back-office, `app/storymotion/admin/templates/api.ts` gets get and put
  calls for the built-in guide. In a new `BuiltinGuideEditor.tsx`, opened from
  `TemplatesList.tsx`, each built-in gets a "Style guide" action with a text area, a
  character count, Save, and "Restore default" (confirmed with `ConfirmDialog`).
- [X] T050 [US4] Run `npm test` and `tsc`, check the back-office through storymotion-run, and
  commit.

---

## Phase 7: User Story 5, lighter decks (P3)

**Goal**: pictures are stored at most 1.5 × their shown size, as JPEG or WebP; the reference
deck weighs ≤ 4 MB.

**Independent test**: import the reference PowerPoint. The saved deck weighs ≤ 4 MB, and the
PowerPoint export shows every picture.

### Tests for US5

- [ ] T051 [P] [US5] Add to `app/storymotion/__tests__/icon-crop.test.ts` (headless browser,
  skipped when none is found, as the existing crop tests do):
  - a 2000×2000 opaque PNG shown at 20%×20% of the slide becomes a JPEG at most 480 px on its
    long side;
  - a transparent logo becomes WebP and keeps its alpha;
  - a small picture keeps its bytes;
  - a re-encode that is not 10% lighter keeps the original;
  - artwork figures are only re-encoded.
- [ ] T052 [P] [US5] Add to `app/storymotion/__tests__/pptx-editable.test.ts` (or
  `pptx-export.test.ts`): a WebP picture in a deck is placed natively as PNG in the editable
  export.

### Implementation for US5

- [ ] T053 [US5] In `server/icon-crop.cjs`, add `shrinkPictures(figures)` (research R7), in one
  puppeteer page for the whole deck. Call it in `server/rich-deck.cjs` `generateRichStream`
  after `cropPictures` and before the `asset` events. When no browser is available, keep the
  originals.
- [ ] T054 [US5] In `server/pptx-export.cjs`, convert `data:image/webp` pictures to PNG in the
  capture page before native placement. `NATIVE_PICTURE` stays as it is.
- [ ] T055 [US5] Run `npm test`, import the reference deck, measure the saved size, and commit.

---

## Phase 8: User Story 6, slide check (P3)

**Goal**:

- Each generated slide is checked for overlapping, clipped or missing text.
- One fix is attempted, and what remains is reported.

**Independent test**: import the reference PowerPoint. No overlapping or clipped text is left
unreported, and the summary lists the slides that remain faulty.

### Tests for US6

- [ ] T056 [P] [US6] Write `app/storymotion/__tests__/slide-check.test.ts`. `checkSlide` over
  plain inputs (measured boxes with text, scroll sizes, overflow, the stage size, and the
  original texts):
  - detects an overlap above 25%;
  - ignores nested boxes;
  - detects clipped text and text past the edge;
  - normalises the missing-text comparison (case, spaces, punctuation);
  - reports quoted text of at most 60 characters per problem.
- [ ] T057 [P] [US6] Add to `app/storymotion/__tests__/rich.test.ts`:
  - `generateOneSlide` with `problems` and `previousHtml` builds the fix prompt;
  - `problems` without `previousHtml` gives `invalid_body`;
  - the caps hold: 20 items of 300 characters.

### Implementation for US6

- [ ] T058 [US6] Create `app/storymotion/rich/slideCheck.ts`:
  - `checkSlide(measure, texts)` as a pure function;
  - `measureSlide(html, deck)`, which draws one slide in a hidden 1600×900 iframe through
    `buildDeckHtml`, waits for fonts and images, finishes the entrances (`getAnimations()`
    finish), and collects the text leaf boxes.
- [ ] T059 [US6] In `server/rich-deck.cjs` and `server/routes/ai.cjs`, `/api/rich/slide` accepts
  `problems` and `previousHtml`, and `generateOneSlide` adds the "previous version had these
  problems" block.
- [ ] T060 [US6] In `app/storymotion/rich/useRichGeneration.ts` and
  `app/storymotion/rich/client.ts`:
  - after each `slide` event, run `measureSlide` and `checkSlide`;
  - on problems, make one `generateRichSlide` call with them, and keep the new HTML only when
    it has fewer problems;
  - add the remaining problems to the slide's `review`;
  - limit to 2 checks in parallel;
  - stop on cancel.
- [ ] T061 [US6] Show the slides with remaining problems in the import summary
  (`app/storymotion/RichEditor.tsx`, where review notes are shown), by slide (FR-028). Each
  slide's line also shows its tier (Faithful or Redesign). Run
  `npm test` and `tsc`, and commit.

---

## Phase 9: Polish and cross-cutting

- [ ] T062 [P] Check the logs: new log lines (`slides_rendered.artwork`, tier and check counts in
  the import usage event) carry counts only. Add assertions in the existing
  `pptx-outline-route` and generate tests.
- [ ] T063 [P] Update `docs/ROADMAP.md`: 009 status, decisions (tiers editable per slide;
  built-in guides editable), and the dependency on merging 008.
- [ ] T064 Timing check (FR-030): time the reference import with and without the renderer, and
  record the result in quickstart.md.
- [ ] T065 Walk through the whole of [quickstart.md](quickstart.md), including the frame-time
  check (SC-009), the PowerPoint export (SC-010) and the 4 MB size (SC-007), and write the
  results in this file.
- [ ] T066 SC-008: the person rates the reference import (needs the person).

---

## Dependencies

**Between phases**:

- Setup (P1) comes before Foundational (P2).
- Foundational comes before US1, US2 and US5, which use `frame` and `slideSummary`.
- US1 comes first: the MVP.
- US2 depends on US1 for the request fields and picker plumbing (T017), but its server parts
  (T025 to T028) can start right after Phase 2.
- US3 is independent of US1 and US2; it can run in parallel after Phase 2.
- US4 is independent; it can run in parallel after Phase 2.
- US5 depends on T003 (`frame`) and on US2's artwork figures (T032) only for the case where
  cut-outs are only re-encoded.
- US6 depends on US1 for `texts` in the plan event (T014).
- Polish comes last.

**Within a story**: tests come first and must fail. Then server code, client code, and the
checkpoint commit.

**Merging**: 008 must be merged into `main` after its T054 walkthrough, before 009 is merged,
and only with the person's approval.

## Parallel examples

- **US1 tests**: T005, T006, T007, T008 and T009 together (different files).
- **US2 tests**: T020, T021, T022, T023 and T024 together. Then T025 → T026, while T027 runs in
  parallel with T029.
- **After Phase 2**: US3 (T034 to T038) and US4 (T040 to T049) can run beside US1 and US2.
- **US4 tests**: T040, T041, T042 and T043 together.

## Implementation strategy

1. **MVP**: Phases 1 to 3 (tiers). Stop and check with the reference PowerPoint.
2. **The biggest visible fix**: Phase 4 (slide picture and artwork). This is what removes the
   dark squares.
3. **Then**:
   - Phase 5 (motion);
   - Phase 6 (template guide);
   - Phase 7 (size);
   - Phase 8 (check);
   - Phase 9 (polish).

   Commit after each phase, and keep the full suite green (the 3 known timing tests pass when
   run on their own).
