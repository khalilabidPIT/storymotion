# Feature Specification: Lighter, checked PowerPoint imports

**Feature Branch**: `010-lighter-checked-imports`

**Created**: 2026-11-23

**Status**: Draft

**Input**: User description: "010-lighter-checked-imports: follow-up of 009-faithful-futuristic-import
(its US5, US6 and polish phase, moved here). Builds on main 1adbff3, which also has
011-import-charts-logos. US1 Lighter decks; US2 each slide is checked after it is generated, also
for the editor's per-slide rebuild; polish: counts-only logs, timing check, roadmap, quickstart
walkthrough, the person rates the reference import. Nothing kept beyond the import, no deck
content in server logs; the chosen template decides the look."

## Context

009 made PowerPoint imports faithful (tiers A Faithful / B Redesign, slide pictures, cut-out
artwork). Its last two stories and its polish phase did not ship and move here. Since then,
011 (on `main`) added: charts read with their data, chart and coloured-card slides suggested
Faithful, an import that never waits for slide previews, a per-slide "Rebuild as original" /
"Redesign" in the editor, and drawn artwork laid over faithful slides.

The reference deck is the 14-slide PowerPoint used for 009 (reference saved deck: 2.2 MB).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Lighter decks (Priority: P1)

Pictures taken from a PowerPoint are stored no larger than needed: at most about 1.5 times the
largest size they are shown at on the slides, in a compact format, with transparency kept where
the picture has it. An imported deck opens, saves, shares and exports faster, and looks the same.

**Why this priority**: every imported deck is saved, re-opened, shared and exported. Today it
carries every picture at its full original size, which makes decks heavy and slow for every
later step. It is also the simplest story and does not depend on the AI.

**Independent Test**: import the reference PowerPoint; compare the saved deck's size with the
reference (2.2 MB) and its slides side by side with the original, at normal size and in the
PowerPoint export.

**Acceptance Scenarios**:

1. **Given** a photo shown at 300 × 300 on a slide, **When** the deck is imported, **Then** the
   stored photo is at most about 450 × 450.
2. **Given** the same picture shown on two slides at different sizes, **When** the deck is
   imported, **Then** it is stored once, sized for its largest use.
3. **Given** a logo with transparency, **When** the deck is imported, **Then** it keeps its
   transparency (no white or black box around it).
4. **Given** an imported deck with reduced pictures, **When** it is exported to PowerPoint,
   **Then** every picture appears in the export, at its place, with no visible loss, and the
   export opens in PowerPoint without a repair prompt.
5. **Given** a picture already smaller than 1.5 times its shown size, **When** the deck is
   imported, **Then** it is not enlarged or re-saved at a lower quality.

---

### User Story 2 - Each slide is checked after it is generated (Priority: P2)

After a slide is generated, StoryMotion draws it and checks it for three faults: text
overlapping other text, text cut off by its box or the slide edge, and text of the original
missing from the slide. A slide with faults is sent back to the AI once, with the faults
described, to fix that slide. Faults that remain are listed to the person at the end of the
import, by slide; the slide stays as generated. The same check runs when the person rebuilds
one slide in the editor ("Rebuild as original" / "Redesign").

**Why this priority**: the AI makes these mistakes now and then, and today the person finds them
only by looking at every slide. It depends on the AI and costs time, so it comes after US1.

**Independent Test**: import the reference PowerPoint. No slide has overlapping or clipped text,
and any slide still faulty after the fix attempt is named, with its fault, at the end of the
import.

**Acceptance Scenarios**:

1. **Given** a generated slide where two texts overlap, **When** it is checked, **Then** it is
   regenerated once with the overlap described, and afterwards the overlap is gone or reported.
2. **Given** a generated slide whose text runs past its box or the slide edge, **When** it is
   checked, **Then** it is regenerated once with that described.
3. **Given** a generated slide missing a text of the original, **When** it is checked, **Then**
   the missing text is quoted to the AI for the fix.
4. **Given** a slide still faulty after the fix attempt, **When** the import ends, **Then** the
   person is told which slide and which fault, and the slide stays as generated.
5. **Given** the person uses "Rebuild as original" or "Redesign" on one slide in the editor,
   **When** the rebuilt slide is ready, **Then** it is checked the same way, and any remaining
   fault is shown on that slide.
6. **Given** a slide with no fault, **When** it is checked, **Then** nothing more happens and no
   extra AI call is made.
7. **Given** a slide kept as the original picture (feature 007), **When** the import runs,
   **Then** it is not checked.

---

### User Story 3 - The import is proven on the reference deck (Priority: P3)

The whole import (009 and 011 features, plus US1 and US2) is walked through on the reference
deck: timing, smoothness, size, PowerPoint export, logs, and the person's own rating. The
roadmap records the result and the decisions taken.

**Why this priority**: it closes 009 and 011 for good. It needs US1 and US2 to be done, and the
rating needs the person.

**Independent Test**: follow the quickstart on the reference deck and record each result.

**Acceptance Scenarios**:

1. **Given** the reference deck, **When** it is imported with slide pictures and checks, and
   again without them, **Then** the first takes no more than about 1.5 times as long.
2. **Given** an import, **When** the server logs are read, **Then** the import's lines carry
   counts (slides, tiers, faults found, faults fixed, pictures reduced, sizes) and no deck text,
   picture or file name.
3. **Given** the imported reference deck, **When** the person reviews it slide by slide,
   **Then** they rate at least 12 of the 14 slides "presentable without rework".
4. **Given** the walkthrough is done, **When** the roadmap is read, **Then** it shows 009, 011
   and 010 status and the decisions taken.

---

### Edge Cases

- **A picture shown cropped** (only part of it visible): the stored picture keeps the visible
  part's sharpness; the crop still works in the editor and the export.
- **A picture shown very small** (an icon at 24 × 24): stored at about 1.5 times its size, but
  never so small that it is blurry on a high-resolution screen at normal deck size.
- **An animated GIF**: kept as it is (reducing it would drop the animation).
- **A picture the compact format cannot hold well** (sharp line art, screenshots of text): it
  keeps a lossless format if the compact one would blur it.
- **A slide the check cannot draw** (the drawing fails or times out): the slide is kept as
  generated, not reported as faulty, and the import goes on.
- **A fault the AI cannot fix** (the original's own text overflows, or two labels overlap on
  purpose in the original): reported once, never retried more than once.
- **Text that is meant to be hidden at first** (it appears with an animation): checked in the
  slide's finished state, not at its first frame.
- **A slide stopped by the person** (Stop during the import): not checked, not retried.
- **Many faulty slides**: each is retried once; the import's total time stays within the US3
  limit, and the end-of-import list names all of them.
- **A deck opened again later**: the end-of-import list is not kept; a fault left on a slide stays
  in that slide's "check this slide" notes, like the editor's other check notes, until the slide
  is edited or rebuilt.

## Requirements *(mandatory)*

### Functional Requirements

**Lighter decks (US1)**

- **FR-001**: Pictures taken from a PowerPoint MUST be stored at most about 1.5 times their
  largest shown size on the slides.
- **FR-002**: Stored pictures MUST use a compact format, keeping transparency where the picture
  has it, and keeping a lossless format where the compact one would visibly blur it.
- **FR-003**: A picture MUST NOT be enlarged, and a picture already small enough MUST NOT be
  re-saved at a lower quality.
- **FR-004**: Picture reduction MUST NOT be visible at the deck's normal size, in the editor, in
  presenting, nor in the PowerPoint export.
- **FR-005**: The PowerPoint export MUST handle every stored picture format, so that every
  picture appears in the export and the file opens in PowerPoint without a repair prompt. It
  MUST reuse the export's existing handling of compact inline pictures rather than add a second
  one.
- **FR-006**: Decks imported before this feature MUST keep opening and exporting unchanged.

**Slide check (US2)**

- **FR-007**: After a slide is generated during an import, it MUST be drawn and checked for:
  text overlapping other text, text cut off by its box or the slide edge, and text of the
  original missing from the slide.
- **FR-008**: Text MUST be checked in the slide's finished state (after its entrance
  animations).
- **FR-009**: A slide with faults MUST be regenerated once, with each fault described (which
  texts overlap, which text is cut off, which original text is missing).
- **FR-010**: Faults remaining after that MUST be listed to the person at the end of the import,
  by slide, and shown on the slide in the editor. The slide MUST stay as generated.
- **FR-011**: The same check and single fix attempt MUST apply when the person rebuilds one
  slide in the editor ("Rebuild as original" / "Redesign").
- **FR-012**: A slide with no fault MUST cost no extra AI call. Slides kept as the original
  picture, and slides stopped by the person, MUST NOT be checked.
- **FR-013**: A slide that cannot be drawn for the check MUST be kept as generated, without a
  fault reported, and MUST NOT stop the import.

**Reporting and limits**

- **FR-014**: Drawing slides, reducing pictures and checking slides MUST NOT keep any content
  beyond the import.
- **FR-015**: Server log lines and usage events for the import MUST carry counts only (slides,
  tiers, faults found and fixed, pictures reduced, sizes before and after), never deck text,
  pictures or file names.
- **FR-016**: An import with slide pictures and checks MUST take no more than about 1.5 times as
  long as an import of the same deck without them.
- **FR-017**: The fix attempt MUST keep the slide's look as the chosen template and its tier
  define it; the check MUST NOT impose another design language.

### Key Entities

- **Stored picture**: a picture of the imported deck. Has the size it is stored at, its largest
  shown size on the slides, its format, and whether it has transparency.
- **Slide fault**: a problem found on a generated slide. Has its slide, its kind (overlap,
  cut off, missing text), and the texts involved. Lives only during the import or the editor
  session.
- **Import summary**: what the person sees at the end of an import: the slides that still have
  faults after the fix attempt, each with its faults.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The saved reference deck weighs at most 4 MB, aiming at about 2 to 3 MB.
- **SC-002**: Side by side with the original at normal size, the person sees no picture that
  looks blurrier, on any of the 14 slides, in the deck and in its PowerPoint export.
- **SC-003**: After the import of the reference deck, no slide has overlapping or cut-off text
  that is not named in the end-of-import list.
- **SC-004**: Slides with no fault add no AI call: an import where every slide passes the check
  makes as many AI calls as before this feature.
- **SC-005**: The reference import with slide pictures and checks takes no more than about 1.5
  times as long as without them.
- **SC-006**: The person rates the imported reference deck "presentable without rework" for at
  least 12 of the 14 slides.
- **SC-007**: Every slide plays smoothly on a standard laptop: no slide drops below about 30
  frames per second for more than a moment.
- **SC-008**: The reference deck exports to PowerPoint without error or timeout, and the export
  opens without a repair prompt.
- **SC-009**: The server logs of a full reference import contain no deck text, picture or file
  name.

## Assumptions

- The reference deck and its reference saved deck (2.2 MB) from 009 are still available for the
  walkthrough.
- "About 1.5 times the shown size" is measured on the deck's 1600×900 stage, so a
  picture stays sharp on a high-resolution screen and in PowerPoint at full screen.
- The compact format is one the browsers the person uses and the PowerPoint export can all
  handle; where PowerPoint cannot read it, the export converts it (FR-005).
- The end-of-import list of remaining faults is shown for the import session only and is not
  saved with the deck (consistent with "nothing kept beyond the import").
- The fix attempt is limited to one per slide, to keep time and AI cost bounded.
- The check covers text faults only; picture placement and colour faults are out of scope.
- The slide check applies to imported slide decks only (PowerPoint and PDF), not to decks made
  from a story or rebuilt from HTML. PDF slide-deck imports get the overlap and cut-off checks
  (they share the rebuild path) but not the missing-text check, as a PDF gives no list of the
  original's texts; picture
  reduction applies to pictures taken from a PowerPoint only, as PDF pages are already drawn at
  slide size.
- The person's rating (SC-006) needs the person and is recorded when they give it.
- Uncommitted export work in progress (inline WebP pictures redrawn as PNG in the export, mild
  photo filters, picture stacking) is expected to be committed to `main` first; FR-005 builds on
  it.
