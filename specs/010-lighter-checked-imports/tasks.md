---

description: "Task list for 010-lighter-checked-imports"
---

# Tasks: Lighter, checked PowerPoint imports

**Input**: Design documents from `specs/010-lighter-checked-imports/`

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/http-api.md](contracts/http-api.md),
[quickstart.md](quickstart.md)

**Tests**: required. The constitution (III) makes server logic test-first. Browser-bound logic is
split into pure functions with unit tests; drawing is checked through the quickstart.

**Organization**: by user story (US1 lighter decks, US2 slide check, US3 proof).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1, US2, US3 (spec.md)
- Paths are from the repository root. Tests live in `app/storymotion/__tests__/` and run with
  `npm test` (node --test). Browser tests use `findBrowser` from `server/pptx-export.cjs` and are
  skipped when it returns nothing, as `icon-crop.test.ts` does.

---

## Phase 1: Setup

**Done 2026-11-23**: base `main` b5ca229 + spec commit c8131cb; baseline `npm test` 589/589, `tsc` clean. `export-fixes` is NOT merged (uncommitted in `D:\ipresent-export`), so T010 writes the shared `toPngDataUrl` helper itself; `export-fixes` rebases on it.

**Purpose**: start from the right base.

- [X] T001 Confirm the branch `010-lighter-checked-imports` starts from `main` (b5ca229 or later)
  and that `npm test` and `npx tsc --noEmit` pass before any change. Record the base commit at the
  top of this file.
- [X] T002 Check whether branch `export-fixes` (worktree `D:\ipresent-export`, the export work of
  another session: inline WebP → PNG in `server/pptx/capture.cjs`) is merged into `main`. If it
  is, `git merge main` into this branch. If not, US2 can proceed; T010 waits for it, or writes
  the shared helper itself and tells the person so `export-fixes` rebases on it. Note the
  outcome here.

---

## Phase 2: Foundational

**Purpose**: nothing blocks all stories. US1 and US2 touch different files and can run in
either order. (Kept empty on purpose.)

---

## Phase 3: User Story 1 - Lighter decks (Priority: P1) 🎯 MVP

**Goal**: pictures taken from a PowerPoint are stored at most about 1.5 × their largest shown
size, in a compact format, transparency kept, with no visible loss, also in the PowerPoint export.

**Independent test**: import the reference PowerPoint; the saved deck weighs ≤ 4 MB (aim 2 to
3 MB), no picture looks blurrier, and the editable PowerPoint export shows every picture as a
movable picture (quickstart §2).

### Tests for US1 (write first, see them fail)

- [X] T003 [P] [US1] In `app/storymotion/__tests__/icon-crop.test.ts`, add pure tests for
  `targetSize({ width, height }, frames)` and `pictureFormat({ alpha, colours, animated })`,
  to be exported from `server/icon-crop.cjs` (research R1):
  - a 2000×2000 picture with largest frame w 20% h 35.6% (320×320 px on the 1600×900 stage)
    targets 480×480;
  - two frames on different slides: the larger wins;
  - clamps: long side never under 256 px nor over 2400 px; never larger than the original;
  - format: alpha → `image/webp`; opaque with ≤ 256 colours → `image/png`; opaque photo →
    `image/jpeg`; animated GIF → `keep`.
- [X] T004 [P] [US1] In `app/storymotion/__tests__/icon-crop.test.ts`, add browser tests for
  `shrinkPictures(figures)` (skipped without a browser):
  - a 2000×2000 opaque photo-like PNG (noise) shown at 20%×35.6% comes back JPEG, long side
    ≤ 480;
  - a transparent PNG logo comes back WebP, and decoding it shows alpha < 255 in a corner;
  - a 300×300 picture shown at 320 px keeps its bytes and type;
  - a re-encode that is not ≥ 10% lighter keeps the original bytes;
  - figures with `page: true` are returned untouched; figures with `artwork: true` are not
    resized, only re-encoded under the 10% rule;
  - the same figure id on two slides is handled once;
  - a figure already cropped by `cropPictures` (its data is the visible part only) gets its
    target from its frame and its own, cropped, size.
- [X] T005 [P] [US1] In `app/storymotion/__tests__/rich.test.ts`, add a test that
  `generateRichStream` on a PowerPoint fixture with one large picture emits an `asset` event
  whose `data` is smaller than the original and whose `mediaType` follows T003, and that one
  `pictures_shrunk` log line carries only `pictures, reduced, kept, bytesBefore, bytesAfter, ms`
  (inject `shrinkPictures` / capture `log` the way the existing stream tests inject their fakes).
- [X] T006 [P] [US1] In `app/storymotion/__tests__/pptx-editable.test.ts`, add: a deck whose
  asset is `data:image/webp` (a small transparent WebP made in the test's browser page) exports
  with that picture placed natively as a `.png` part in `ppt/media/`, not baked into the slide
  art; and a deck with only PNG/JPEG assets exports byte-identical media to before (FR-006).

### Implementation for US1

- [X] T007 [US1] In `server/icon-crop.cjs`, add and export `targetSize` and `pictureFormat`
  (pure, per T003) and `shrinkPictures(figures, { browser } = {})`:
  - group figures by `id`; frames from each figure's `frame` (% of the slide) on the 1600×900
    stage; a figure with no frame uses `share` (√share × 1600 by √share × 900);
  - one puppeteer page for the whole deck (reuse the page helper `cropPictures` uses); per
    picture: draw on a canvas, sample 64×64 for alpha and distinct colours, scale to
    `targetSize`, encode per `pictureFormat` (WebP 0.9, JPEG 0.85, PNG);
  - keep the original when already within target or when the result is not ≥ 10% lighter;
    skip `page`, animated GIFs; `artwork` only re-encoded;
  - return `{ figures, stats: { pictures, reduced, kept, bytesBefore, bytesAfter } }`;
  - no browser → return the figures unchanged with `reduced: 0`.
- [X] T008 [US1] In `server/rich-deck.cjs` `generateRichStream`, call `shrinkPictures` once on
  the PowerPoint path, after the artwork figures are added and before the `plan` / `asset`
  events (around the `const sent = new Set()` loop), applying results to every slide's figures
  by id. Abort on `signal`. Accept an injectable `shrink` in the options for tests. Log
  `pictures_shrunk` with the stats and `ms` (counts only). PDF imports are not shrunk.
- [X] T009 [US1] WebP figures on the way back to the AI (retries and edits send stored pictures
  through `/api/rich/slide` and `/api/rich/edit-slide`):
  - test first, in `app/storymotion/__tests__/rich.test.ts`: `generateOneSlide` with a figure
    `{ mediaType: "image/webp", data }` and a fake `runText` that records its `images` → the
    figure reaches `runText` with `mediaType` `image/webp` (or `image/png` if converted), and is
    not dropped by `normFigures`;
  - make `normFigures` / `IMAGE_TYPES` in `server/rich-deck.cjs` accept `image/webp`;
  - check how `server/llm.cjs` passes images for each provider (Claude CLI file attachments and
    the API's base64 image blocks both accept `image/webp`); only if one does not, convert to
    PNG there for the AI call, never for storage.
- [X] T010 [US1] Export (research R2), after T002: in `server/pptx/capture.cjs` move the inline
  WebP canvas redraw into one helper `toPngDataUrl(img)` (cap 2400 px long side) used for inline
  WebP `<img>` and for `data-ipx-asset` pictures whose asset is WebP; in
  `server/pptx-export.cjs` let `usable` include `image/webp` assets and write the PNG data the
  capture page returns as the native picture part. `NATIVE_PICTURE` keeps its meaning for the
  package. Run T006.
- [X] T011 [US1] Run `npm test` and `npx tsc --noEmit`. Import the reference deck in a separate
  app copy (storymotion-run skill), record the saved size and the `pictures_shrunk` line in
  quickstart.md Results, export PPTX and check it in PowerPoint. Commit
  ("010 US1: lighter pictures from PowerPoint imports").

**Done 2026-11-23**: `npm test` 597/597, `tsc` clean. T005 and the T009 test live in
`app/storymotion/__tests__/pictures-shrink.test.ts` (a server-stream file) rather than
`rich.test.ts`. T009 needed no code change: `IMAGE_TYPES` already accepts WebP and the Claude CLI
/ API paths send it as a base64 image block; the optional `ollama` dev backend sends bare base64
and may not decode WebP (known limit, dev only). T011 measured the reference deck's stored
pictures with no AI call (the import stopped after its plan): **16.92 MB → 2.60 MB** (60 pictures,
25 reduced, 35 kept; 28 JPEG, 25 PNG, 7 WebP; shrinking 6 s). Still open from T011, moved to the
US3 walkthrough: the full saved-deck size after an AI import (T022), the side-by-side look
(SC-002) and opening the export in PowerPoint (T023).

**Checkpoint**: US1 is shippable alone.

---

## Phase 4: User Story 2 - Each slide is checked (Priority: P2)

**Goal**: each generated slide is drawn and checked for overlapping, cut-off and missing text;
one fix attempt; what remains is reported by slide. Also after the editor's per-slide rebuild.

**Independent test**: import the reference PowerPoint (and a test deck with a long title in a
small box): no unreported overlap or cut-off text; fix calls only for faulty slides; an
end-of-import notice names remaining faults (quickstart §3).

### Tests for US2 (write first, see them fail)

- [X] T012 [P] [US2] Create `app/storymotion/__tests__/layout-check.test.ts` for
  `checkLayout(measure, originalTexts)` from `app/storymotion/rich/layoutCheck.ts` (pure; input
  = stage `{ w: 1600, h: 900 }` and blocks `{ text, box: {x,y,w,h}, scroll: {w,h}, client:
  {w,h}, clips: boolean, parent?: index }`):
  - overlap above 25% of the smaller box → one `overlap` fault; 20% → none;
  - nested blocks (one inside the other's subtree) → no overlap;
  - `clips` with scroll height 3 px over client → `cut-off`; 1 px → none;
  - a block 10 px past the right edge → `cut-off` with `edge: true`;
  - missing text found after normalising case, spaces, punctuation and curly quotes; texts
    under 3 characters ignored;
  - each quoted text ≤ 60 characters; `faultText(fault)` gives
    `Layout: "A" overlaps "B"` / `Layout: "A" is cut off` / `Layout: "A" is missing`;
  - with `originalTexts` undefined (PDF decks), no `missing` fault is reported.
- [X] T012b [P] [US2] In the same file, test `checkAndFix({ html, measure, fix })` from
  `app/storymotion/rich/layoutCheck.ts`, the orchestration with its effects passed in
  (`measure(html) → Measure | null`, `fix(problems, previousHtml) → Promise<html>`):
  - clean slide → `fix` never called, result `{ html, faults: [] }` (FR-012, SC-004);
  - faulty slide → `fix` called exactly once with the fault sentences and the previous HTML;
    fixed HTML with fewer faults is kept;
  - fixed HTML with as many or more faults → the previous HTML is kept, its faults returned;
  - `measure` returns `null` → no fix, `{ html, faults: [], checked: false }` (FR-013);
  - `fix` throws → previous HTML kept with its faults;
  - an aborted signal → no `fix` call.
- [X] T013 [P] [US2] In `app/storymotion/__tests__/rich.test.ts`, add `generateOneSlide` tests
  (with the fake `runText`): `problems` + `previousHtml` add the "HAS THESE LAYOUT PROBLEMS"
  block with each problem and the previous HTML (contracts/http-api.md); without `problems` the
  prompt is unchanged.
- [X] T014 [P] [US2] Create `app/storymotion/__tests__/rich-slide-fix-route.test.ts`, using the
  same signed-in request harness as `app/storymotion/__tests__/templates-generation.test.ts`
  (`s.h.request("POST", "/api/rich/slide", { cookie, body })`, with a fake `generateOneSlide`
  through `impl`), and add: `problems` without `previousHtml` → `400 invalid_body`; 21 problems
  or one of 301 characters → `400`; `previousHtml` over 200 000 characters → `400`; a valid fix
  call logs `slide_fix { problems: n }` with no text.

### Implementation for US2

- [X] T015 [US2] Create `app/storymotion/rich/layoutCheck.ts`:
  - `checkLayout` and `faultText` (pure, per T012);
  - `checkAndFix` (per T012b), with no React and no network of its own;
  - `measureSlide(deck, slideId, { timeoutMs = 8000 })`: a hidden 1600×900 iframe from
    `buildDeckHtml(deck, { index })` (`app/storymotion/rich/shell.ts`), wait for
    `document.fonts.ready` and images, `ipx.go(index)`, then
    `document.getAnimations().forEach((a) => a.finish())`; collect visible text leaf blocks in
    stage coordinates (divide by the stage scale) with scroll/client sizes and whether an
    ancestor up to the slide clips (`overflow` hidden/clip); remove the iframe; on error or
    timeout return `null` (not checked, FR-013).
- [X] T016 [US2] In `server/rich-deck.cjs` `generateOneSlide`, accept `problems` (≤ 20 × 300
  chars) and `previousHtml` (≤ 200 000 chars) and add the fix block (contracts/http-api.md) to
  the slide prompt passed to `generateSlide`, keeping tier and template guide unchanged
  (FR-017). In `server/routes/ai.cjs`, validate the body for `/api/rich/slide` (`400
  invalid_body`) and log `slide_fix { problems }` when present.
- [X] T017 [US2] In `app/storymotion/rich/client.ts`, `generateRichSlide` takes an optional
  `fix?: { problems: string[]; previousHtml: string }` and sends it.
- [X] T018 [US2] In `app/storymotion/rich/useRichGeneration.ts`:
  - keep a session-only `Map<slideId, string[]>` of original texts from the `plan` event's
    `texts` (cleared on `start` and `load`); keep the page pictures of the last request
    (`lastRequest.current.pages`) for fixes;
  - per slide, call `checkAndFix` (T015) with `measure` = `measureSlide` + `checkLayout` and
    `fix` = one `generateRichSlide(deck, slide, signal, page, { problems, previousHtml })`;
    remaining faults appended to `review` via `faultText`;
  - only for imported slide decks: `deck.source.kind` is `"pptx"` or `"pdf"` (story and HTML
    decks are not checked). PDF decks have no original texts, so they are checked for overlap
    and cut-off only;
  - run it after each `slide` event of an import (queue, at most 2 at a time), after
    `retrySlide`, and after `rebuildSlide` (011, with `originals` page when present);
  - never for kept original slides (`slide.original`) or stopped slides; cancel stops the queue;
  - developer switch: skip all checks when `localStorage.ipxNoCheck === "1"` (try/catch);
  - `running` stays true until the queue is empty, so the import's end means checks are done.
- [X] T019 [US2] In `app/storymotion/RichEditor.tsx`, when an import (or rebuild) finishes with
  slides carrying `Layout:` review notes, show a dismissable notice listing each slide (number,
  title) and its faults, reusing the export summary's styles (`sl-export-summary`); clicking a
  line selects that slide. Session only, not saved (data-model: import notice).
- [X] T020 [US2] Run `npm test` and `npx tsc --noEmit`. Build a test deck in the scratchpad with
  `makePptx` from `app/storymotion/__tests__/helpers/template-fixtures.ts` (one slide with a
  long title in a small box, one with two overlapping text boxes, one clean). In a separate app
  copy, import that deck and the reference deck; check fix calls only on faulty
  slides and the notice; run "Redesign" / "Rebuild as original" on one slide and see it checked.
  Commit ("010 US2: slide check after generation, one fix, report").

**Done 2026-11-23**: `npm test` 608/608, `tsc` clean. The fix-prompt test (T013) lives in
`rich-slide-fix-route.test.ts` with the route tests. `checkAndFix` takes `check(html)` (faults or
null) rather than a separate measure step. `measureDocument` (the in-page measuring) is exported so
a browser script can run the check on the editor's own stage.

T020 in the real app (3-slide test deck: a clean slide, a long title in a small box, two
overlapping text boxes): every slide was drawn and checked during the import (3 check frames), and
the check ran again after an editor "Redesign". The AI produced clean slides for all three
originals (it wrapped the long title and moved the boxes apart), so no fault was found and no fix
call was made; the fix path itself is covered by the unit and route tests, not seen live.
Bug found and fixed: a queued check compared the slide's HTML before React had applied it, so the
check after a rebuild was skipped. Known limit: text running into the deck's own top bar (outside
the slide) is not checked.
Unrelated: `pptx-loops.test.ts` "demo recording waits through a pause" failed once under load (a
real import ran alongside) and passes alone.

**Checkpoint**: US1 and US2 both work alone.

---

## Phase 5: User Story 3 - Proven on the reference deck (Priority: P3)

**Goal**: timing, smoothness, size, export, logs and the person's rating recorded; roadmap
updated.

**Independent test**: quickstart §4 completed with results.

- [X] T021 [P] [US3] Add a privacy test in `app/storymotion/__tests__/rich.test.ts`: run a
  PowerPoint import through `generateRichStream` with a captured `log`, plus one
  `/api/rich/slide` fix call, and assert no log line contains any slide title, text or file name
  of the fixture (FR-015, SC-009).
- [X] T022 [US3] Timing (SC-005): import the reference deck with slide pictures and checks, then
  with `STORYMOTION_SLIDE_RENDERER=none` and `localStorage.ipxNoCheck = "1"`; record both times
  and the ratio in quickstart.md Results.
- [X] T023 [US3] Smoothness (SC-007) and PowerPoint export (SC-008): present the reference deck
  with DevTools Performance; export PPTX and open in PowerPoint (no repair prompt, pictures
  movable, animations play). Record in quickstart.md Results.
- [X] T024 [US3] Update `docs/ROADMAP.md`: 009 closed (US5/US6/polish delivered by 010), 011
  merged, 010 status, decisions (pictures sized at import to 1.5× shown size; WebP for
  transparency with PNG in the export; one layout fix per slide; faults saved as review notes,
  notice not saved).
- [ ] T025 [US3] SC-006: ask the person to rate the 14 reference slides ("presentable without
  rework" or not) and record the result in quickstart.md Results. Needs the person.

---

**Done 2026-11-23** (T025 pending, needs the person): the person chose not to run the 404 MB
009 reference deck; the walkthrough used an 8-slide copy of `AI_Enabled_Migration_Crosslync_updated
1.pptx` (results in [quickstart.md](quickstart.md)). T021's privacy test lives in
`pictures-shrink.test.ts`. The walkthrough found and fixed two US2 defects: text running into the
deck's own top bar was not checked (now measured as fixed "chrome"), and a check result was thrown
away when 011's drawn-artwork layer was laid over the slide meanwhile (`checkedHtml` now applies
the result over the layer and keeps it). Run D: 4 of 8 slides faulty, 4 fixes kept, 0 faults left.

---

## Phase 6: Polish & cross-cutting

- [X] T026 [P] Update `specs/009-faithful-futuristic-import/tasks.md`: mark T051–T066 as moved
  to and delivered by 010 (with the 010 task numbers).
- [X] T027 Run the whole quickstart once more on the final branch, `npm test`, `npx tsc
  --noEmit`; commit; ask the person before merging or pushing.

---

## Dependencies & execution order

- **Setup (T001–T002)** first. T002 only gates T010.
- **US1 (T003–T011)** and **US2 (T012–T020)** are independent (different files, except
  `server/rich-deck.cjs`: T008 touches `generateRichStream`, T016 `generateOneSlide`; do them
  one after the other, not at the same time).
- **US3 (T021–T025)** after US1 and US2. T025 needs the person.
- **Polish (T026–T027)** last.

Within each story: tests → pure functions → server → client → UI → walkthrough and commit.

## Parallel opportunities

- US1 tests T003, T004, T005, T006 together (different test blocks; T003/T004 share a file, so
  write them in one sitting).
- US2 tests T012, T012b, T013, T014 together.
- T015 (`layoutCheck.ts`) in parallel with T016 (server) and T017 (client).
- With two people: one on US1, one on US2 after T001.

```text
# US2 kick-off in parallel
T012 + T012b layout-check.test.ts   T013 rich.test.ts (prompt)   T014 route tests
then: T015 layoutCheck.ts  ||  T016 rich-deck + ai route  ||  T017 client.ts
then: T018 hook wiring → T019 notice → T020 walkthrough
```

## Implementation strategy

1. **MVP = US1** (T001–T011): lighter decks, no AI change, safe to ship alone.
2. **Then US2** (T012–T020): the check and one fix, also for the editor rebuild.
3. **Then US3** (T021–T025): proof on the reference deck and the person's rating.
4. Commit per phase; never merge or push without the person's OK.
