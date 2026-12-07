# Quickstart: validate the template layout library

## Prerequisites

- Node 24, `npm install`, Chrome, LibreOffice (the 007 slide renderer), and the Claude CLI signed
  in.
- The BU Germany templates published in the app; their source `BU Germany Template.pptx` is kept
  on the server.
- A separate app copy on 3028/3029 (the `storymotion-run` skill). Copy `data/` to a scratch
  folder first, so the person's templates are there and their data is never changed.

## 1. Tests

```bash
npm test
npx tsc --noEmit
```

## 2. Build and curate the library (US2)

1. As Alex Admin, open **BU Germany – Bright** in the back-office and choose **Build layout
   library**.
   **Expected**: "Building…", then a Layouts section with about 40–60 entries, each with its exact
   picture and its text-free preview with labelled stand-ins.
2. Check the proposals:
   - readable names ("Timeline – 4 milestones");
   - purposes and kinds;
   - guidance pages ("Please note:", icon sheets) proposed hidden, with the reason;
   - the Blue and Dark variants named with their theme.
3. Hide the Blue and Dark variants, rename one entry, reorder two, then **Publish changes**.
   **Expected**: no warning (a cover and content layouts are visible); the activity trail shows
   the build and the edit.
4. As Dana Developer, call the library routes directly. **Expected**: 403, recorded (SC-006).
5. **Timing**: from Build to a curated, published library, under 15 minutes (SC-001).

## 3. Generation follows the library (US1)

1. As Dana, generate a 10-slide deck from a story with an agenda, two chapters, a schedule and
   figures, with BU Germany – Bright.
   **Expected**:
   - every slide has a layout from the library;
   - slide 1 is a cover;
   - the chapter starts that carry only a section title are dividers; a chapter start with
     content of its own is on a content layout (amended 2026-12-07);
   - the last slide is the end slide;
   - no layout twice in a row;
   - no hidden layout used (SC-003).
2. Look at each slide next to its layout preview: same areas, background and decorations, and no
   example text or photo (FR-017).
3. The slide check ran on every slide; faults left are listed (SC-008).
4. Generate the same story with a built-in template. **Expected**: as before, with the ten
   generic layouts (FR-013).

## 4. Outline review (US3)

1. In the wizard, choose **Review outline**: the planned slides with their proposed layouts and
   small previews, in the time a plan takes today.
2. Set slide 4 to the timeline and slide 7 to a statement, then generate.
   **Expected**: those two slides use those layouts; the others use the AI's pick.
3. Skip the review. **Expected**: no extra step or wait (SC-005).

## 5. Change layout (US4)

1. In the generated deck, change a "list" slide to "4 text boxes".
   **Expected**: the same points are in the four boxes and anything shortened is reported; it
   takes under 30 s, or 60 s with a fix.
2. Undo. **Expected**: the slide is back exactly as it was.
3. Do 20 changes over several slides. **Expected**: no text silently lost (SC-004).

## 6. Decks keep their library (FR-012, SC-007)

1. Hide a layout the deck uses, publish, and re-open the deck.
   **Expected**: it looks the same, and Change layout still offers the deck's own library.

## 7. Blind review (SC-002)

5 decks of 8–12 slides; a reviewer matches each slide to its intended layout: at least 80%.

## Results

| Check | Result | Date |
|---|---|---|
| Library built (entries, time) | BU Germany – Bright: 52 entries (48 visible slides + 4 unused layouts), ~2.5 min, renders ~35 s; title page and icon sheet proposed hidden | 2026-11-23 |
| Curate + publish time | Not timed with a person. Published in the app copy with "Publish anyway" (no curation) | 2026-11-24 |
| Non-admin refused | Every library call refused, recorded, nothing changed (routes test, SC-006) | 2026-11-23 |
| Opening / dividers / closing | 10-slide story deck in 177 s: cover, agenda, a divider at each chapter, end slide; no repeat; no hidden layout. Executive (built-in) unchanged, generic layouts, 199 s | 2026-11-24 |
| Slide check on library decks | Runs and reports. 2026-11-24 later (branch `fix-timeline-labels`): the zigzag timelines (dates alternating above and below the line) are now flagged ("timeline-sides"); over 323 finished slides only the 2 known ones; the slide prompt keeps each milestone's date and text together | 2026-11-24 |
| Outline review | 8-slide outline in 20–28 s with layout previews; slide 4 set by hand kept its layout ("person"); the others the AI's pick | 2026-11-24 |
| Change layout ×20 | 20 changes over 2 BU decks (dividers, covers, charts, tables, 3 into timelines): 0 errors, **0 texts lost silently** (every text missing afterwards was reported in a note, e.g. "4 boxes into 3 columns: the takeaway merged"), median 50 s, 25–72 s (the 30 s target is met only by simple changes; about 50 s accepted for now, 2026-11-24); the slide check fixed 1 slide and left 1 cut-off label reported. Timeline layouts: each milestone's date and text together | 2026-11-24 |
| Old deck unchanged | Tests only (the deck's snapshot); not re-checked in the app after a library change | 2026-11-24 |
| Privacy (FR-017) | No example text in user replies, logs or slide prompts; full previews admin-only (test) | 2026-11-24 |
| Blind review | **Met: 96%** (48/50, round 2). Round 1: 74% (37/50); misses were photo layouts the AI could not honour, near-identical "cut sec" copies of layouts, and end slides drawn as an inset card without their icons. Fixed (photo layouts no longer AI picks, copies merged, full-slide geometry and the template's small pictures laid over), then round 2 with 5 new decks: 2 misses (a probable misclick; an end slide taken for "Key figure with three points", both with a blue right panel). Review page: one reviewer, slides shuffled, answer key kept outside the page | 2026-11-24 |
