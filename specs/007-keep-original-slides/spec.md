# Feature Specification: Keep original slides on import

**Feature Branch**: `007-keep-original-slides`

**Created**: 2026-11-16

**Status**: Draft

**Input**: User description: "007-keep-original-slides: when importing a PowerPoint (.pptx) or a PDF slide deck, people can exclude slides from being generated. After the upload and before generation starts, a slide picker lists the source slides (with a preview of each) and a checkbox per slide; slides left unticked are not sent to the AI. An excluded slide appears in the deck exactly as the original: a pixel-exact picture of the original slide (PDF: the page render we already have; PowerPoint: a rendering of the original slide, which needs a slide renderer we don't have today — LibreOffice was rejected in 005, so the plan must choose how to render .pptx slides). Kept slides stay in their original position in the deck, are shown, presented and exported like other slides, but are not editable by AI as generated slides are. Generating everything stays the default."

## Context

Today, "Import a PowerPoint or PDF" rebuilds **every** slide of the uploaded file with the AI:
the person picks a template, presses "Rebuild in …", and each source slide becomes a new,
animated slide. There is no way to say "this slide is fine as it is". Some slides must stay
untouched: a legal or disclaimer page, an approved org chart, a complex chart, a customer
logo wall or a slide signed off by someone else. People then have to fix or replace the
rebuilt version by hand, and every unwanted rebuild costs AI time.

A PDF slide deck already gives a full picture of each page when it is read. A PowerPoint
does not: today the app reads only a slide's contents (text, pictures, shape positions), not
how the slide looks. Showing a PowerPoint slide "exactly as the original" therefore needs a
way to render the slide as a picture. That choice belongs to the plan; this spec only
requires that the result is faithful to the original.

This applies to the two imports that rebuild slide by slide: PowerPoint files and PDF files
read as slide decks. A PDF read as a document (whose text is outlined into a new story) has no
one-to-one link between pages and slides, so it is out of scope.

## Clarifications

### Session 2026-11-16

- Q: Which way of drawing a PowerPoint slide as a picture is acceptable for company files? → A: A converter program running on the StoryMotion server itself (LibreOffice, locally and later in the Azure container); the file never leaves StoryMotion. This reverses the 005 "no LibreOffice" decision for this purpose; the plan records the justification (Constitution IV).
- Q: Should the AI see anything of the kept slides (titles, text) when rebuilding the others? → A: Nothing at all. Kept slides are invisible to the AI; the outline it receives lists only the slides being rebuilt.
- Q: How should the slide picker treat slides hidden in a PowerPoint? → A: Not listed, as today: hidden slides are left out of the import entirely.
- Q: What does a kept slide become in a PowerPoint export? → A: A full-slide picture of the original, like every other exported slide; the uploaded file is not stored with the deck.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Choose which slides to rebuild (Priority: P1)

A person imports a PDF slide deck. Before the rebuild starts, they see every page as a
preview, each with a tick box, all ticked. They untick the disclaimer page and the org chart,
pick a template and press "Rebuild". Only the ticked pages are rebuilt by the AI. The two
unticked pages appear in the new deck at their original places, exactly as they looked in the
PDF.

**Why this priority**: This is the whole feature. PDF slide decks already have the page
pictures, so it delivers value without the PowerPoint renderer and proves the picker, the
mixed deck and the downstream behaviour (save, present, export).

**Independent Test**: Import a 6-page PDF slide deck, untick pages 2 and 5, rebuild. The
deck has 6 slides in the original order; slides 2 and 5 are pictures matching the PDF pages;
the AI is asked for 4 slides only.

**Acceptance Scenarios**:

1. **Given** a PDF slide deck has been chosen for import, **When** the import dialog opens,
   **Then** it lists every page in order with a preview, its number and title (when one can be
   read), and a tick box that starts ticked.
2. **Given** pages are unticked, **When** the person starts the rebuild, **Then** only the
   ticked pages are sent to the AI, and the progress shown counts only those pages.
3. **Given** the rebuild has finished, **When** the person looks at the deck, **Then** every
   unticked page is a slide at its original position showing the original page, and the
   ticked pages are rebuilt as today.
4. **Given** the person does not touch the tick boxes, **When** they start the rebuild,
   **Then** every page is rebuilt, exactly as before this feature.
5. **Given** the person unticks every page, **When** they start, **Then** the dialog says that
   no slide will be rebuilt, and confirming creates a deck made only of original slides with no
   AI call.
6. **Given** a long file, **When** the picker opens, **Then** the person can tick or untick all
   slides at once, and see how many will be rebuilt and how many kept.

---

### User Story 2 - Keep original PowerPoint slides (Priority: P1)

A person imports a PowerPoint that has no StoryMotion editing data. The same picker shows each
slide as a picture of how it looks in PowerPoint. Unticked slides appear in the deck as that
picture: same layout, fonts, colours, charts and images as the original.

**Why this priority**: PowerPoint is the main import format. It depends on a slide renderer
that does not exist yet, so it is separated from Story 1 to let the PDF path ship first.

**Independent Test**: Import a 10-slide PowerPoint with a chart, a table, a picture and
company fonts; untick slides 3 and 7; rebuild. Slides 3 and 7 in the deck match the slides as
shown in PowerPoint side by side, with no visible difference in content, position or colour.

**Acceptance Scenarios**:

1. **Given** a PowerPoint without editing data has been chosen for import, **When** the
   picker opens, **Then** each slide's preview is a picture of the slide as it looks in the
   original file.
2. **Given** a slide is unticked, **When** the deck is built, **Then** that slide is the
   picture of the original slide, at the slide's original position.
3. **Given** a slide is hidden in the PowerPoint, **When** the picker opens, **Then** it is
   not listed and does not appear in the deck, as today; slide numbers in the picker are the
   source file's own numbers, so a gap shows where a hidden slide was.
4. **Given** the slide pictures are still being prepared, **When** the picker is open,
   **Then** each slide shows a placeholder (its number and title) until its picture is ready,
   and the person can already tick, untick and start.

---

### User Story 3 - Kept slides behave like any other slide (Priority: P2)

After the rebuild, the person works on the mixed deck. Kept slides are saved with the deck,
shown in the slide list and in presenting mode, and included in every export (HTML,
PowerPoint). They are clearly labelled "Original" in the editor. The person can move or delete
a kept slide, but AI actions (regenerate, AI edit, redraw) are not offered for it.

**Why this priority**: Without it, kept slides would be lost on save or in an export. It is
needed before release but is tested after the picker and the rendering.

**Independent Test**: Build a mixed deck, reload the page, present it, export it to HTML and
to PowerPoint. The kept slides are present and unchanged at every step, and no AI action is
offered on them.

**Acceptance Scenarios**:

1. **Given** a deck with kept slides, **When** it is saved and reopened from the dashboard,
   **Then** the kept slides are still there, unchanged, at the same positions.
2. **Given** a kept slide is selected in the editor, **When** the person looks at the slide
   actions, **Then** it is labelled "Original", and regenerate, AI edit and redraw are not
   available for it; move and delete are.
3. **Given** a deck with kept slides, **When** it is presented, **Then** kept slides fill the
   slide area like other slides, keeping the original proportions (letterboxed if the original
   proportions differ), without animation.
4. **Given** a deck with kept slides, **When** it is exported to HTML or PowerPoint and that
   export is reopened in StoryMotion, **Then** the kept slides are still there and still marked
   as originals.
5. **Given** a deck with kept slides, **When** the person changes the deck's template or
   colours, **Then** kept slides do not change.

---

### Edge Cases

- **A PowerPoint slide cannot be rendered** (renderer unavailable or failed for that slide):
  the picker shows it with its number and title and the note "Preview not available — this
  slide can only be rebuilt"; its tick box stays ticked and cannot be unticked. If no slide can
  be rendered, the picker says so and works as before this feature (rebuild everything).
- **A rebuilt slide fails** (as today, after a retry): it shows as a failed slide, as today;
  kept slides are not affected.
- **The rebuild is cancelled**: kept slides already placed are kept with the partial deck, the
  same as rebuilt slides that were ready.
- **The first slide is kept**: the deck title is normally read from the first slide and given
  to the AI. When that slide is kept, the deck title comes from the file name instead, so
  nothing of the kept slide reaches the AI (FR-006).
- **"Regenerate deck" in the same session**: it reuses the same choice of kept slides.
- **Different slide proportions**: an original in 4:3 (or any other shape) is shown whole,
  centred, never stretched or cropped.
- **Very large files**: pictures of kept slides are sharp enough to read small print when
  presented full screen, without making the saved deck too large to open (see SC-005).
- **A PowerPoint that has StoryMotion editing data**: it reopens as an editable deck, as
  today; no picker is shown.
- **An HTML presentation not made with StoryMotion**: out of scope; it is rebuilt as today.
- **Sign-in and permissions**: rendering and import stay behind the signed-in session; a
  person only ever sees pictures of the file they uploaded.

## Requirements *(mandatory)*

### Functional Requirements

**Slide picker**

- **FR-001**: When a PowerPoint without editing data or a PDF read as a slide deck is chosen
  for rebuild, the import dialog MUST list every source slide in order, with a preview, its
  number and its title when one can be read, alongside the existing template choice.
- **FR-002**: Each listed slide MUST have a tick box meaning "rebuild with AI"; all slides MUST
  start ticked. Slides hidden in the PowerPoint MUST NOT be listed (as today, they are left out
  of the import).
- **FR-003**: The picker MUST offer "tick all" and "untick all", and MUST show how many slides
  will be rebuilt and how many kept as originals.
- **FR-004**: A person MUST be able to see a larger preview of a slide before deciding.
- **FR-005**: The picker MUST be usable while previews are still being prepared; a slide
  without a preview yet shows a placeholder with its number and title.

**Building the deck**

- **FR-006**: Only ticked slides MUST be sent to the AI. Nothing of an unticked slide (title,
  text, pictures, notes) MUST be part of any AI request: neither as content to rebuild nor as
  context. The deck outline given to the AI lists only the slides being rebuilt.
- **FR-007**: Each unticked slide MUST appear in the deck as a picture of the original slide,
  at its original position among the other slides.
- **FR-008**: Each kept slide MUST record where it came from (source file name and slide or
  page number) so the person can tell which original it is.
- **FR-009**: The picture of a kept slide MUST be faithful to the original: same content,
  positions, fonts, colours, charts and images as the source file shows. For PDF, this is
  the page as rendered from the PDF; for PowerPoint, the slide as drawn by the server's
  converter, which must match PowerPoint to the level set in SC-003. The file MUST NOT be sent
  to any outside service to make these pictures.
- **FR-010**: A slide whose picture could not be made MUST NOT be keepable; it is rebuilt.
- **FR-011**: With every slide ticked, the import MUST behave exactly as before this
  feature.
- **FR-012**: With no slide ticked, the deck MUST be built without any AI request.
- **FR-013**: Rebuild progress MUST count only the slides being rebuilt.

**Kept slides in the deck**

- **FR-014**: Kept slides MUST be saved with the deck and survive reload, reopening from the
  dashboard, like any other slide.
- **FR-015**: Kept slides MUST be shown in the slide list, the editor and presenting mode,
  and included in HTML and PowerPoint exports; reopening such an export in StoryMotion MUST
  keep them as kept slides. In a PowerPoint export, a kept slide is a full-slide picture of
  the original (not an editable copy of the source slide).
- **FR-016**: Kept slides MUST be labelled "Original" in the editor. AI actions (regenerate,
  AI edit, redraw) MUST NOT be offered for them; moving and deleting MUST be.
- **FR-017**: Changing the deck's template, colours, fonts or logo MUST NOT change kept
  slides.
- **FR-018**: A kept slide MUST be shown whole and centred in the slide area, never
  stretched or cropped, when its proportions differ from the deck's.

**Usage and audit**

- **FR-019**: The deck-generation usage event MUST record how many slides were rebuilt and
  how many kept, so admin statistics count only real AI work.
- **FR-020**: Server logs MUST NOT contain slide pictures or slide content.

### Key Entities

- **Source slide**: one slide (PowerPoint) or page (PDF slide deck) of the uploaded file:
  position (the source file's own number), title, preview picture (when available), and the
  person's choice: rebuild or keep. Slides hidden in a PowerPoint are not source slides.
- **Kept slide**: a slide of the deck that shows the picture of a source slide instead of
  generated content. It has a position in the deck like any slide, is marked as original,
  and records the source file name and slide number it came from.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person can untick the slides to keep and start the rebuild in under 30
  seconds for a 20-slide file, without leaving the import dialog.
- **SC-002**: For a deck where k of n slides are unticked, the AI is asked for n − k slides,
  and the rebuild takes no longer than rebuilding n − k slides does today.
- **SC-003**: Side by side with the source file, a reviewer finds no difference in content,
  position, colour or legibility on kept slides, for at least 9 out of 10 slides of a test
  set covering text, tables, charts, pictures and company fonts.
- **SC-004**: Kept slides are present and unchanged after saving, reloading, presenting, and
  exporting to HTML and PowerPoint, in 100% of the walkthrough checks.
- **SC-005**: Keeping every slide of a 30-slide file produces a deck that opens in the editor
  in under 5 seconds, with text readable at full-screen presenting size.
- **SC-006**: Imports where nobody unticks a slide behave exactly as before (same slides,
  same steps, same result) as checked by re-running earlier import checks.

## Assumptions

- Applies to the two slide-by-slide imports only: PowerPoint files without StoryMotion
  editing data, and PDFs read as slide decks. PDFs read as documents and HTML presentations
  are out of scope.
- The choice is made only before the rebuild. Turning a rebuilt slide back into its original,
  or rebuilding a kept slide later in the editor, is out of scope for this feature (a natural
  follow-up).
- Kept slides are pictures: their text cannot be edited or searched in StoryMotion, and they
  are not animated. This is the trade-off the person chooses by unticking a slide.
- PowerPoint slides are drawn as pictures by a converter program (LibreOffice) running on the
  StoryMotion server; uploaded files are never sent to an outside service for this. The plan
  justifies the new tool (Constitution IV), puts it behind a replaceable boundary (Constitution
  II) and covers installing it locally and in the hosted container. If the converter is
  missing, PowerPoint imports keep working and simply cannot keep slides (edge case above).
- The converter is very close to PowerPoint but can differ in rare details (an uncommon font
  or effect); SC-003 sets the accepted level.
- PDF page pictures already produced when reading a PDF slide deck are good enough for kept
  slides, possibly at a higher resolution than the preview used today.
- Kept slides are stored with the deck like other deck pictures (002 saved presentations);
  existing saved decks do not change. The uploaded source file itself is not stored with the
  deck.
- Built-in, uploaded (005) and HTML templates are all supported: a kept slide ignores the
  template.
