# Feature Specification: Editable, lighter PowerPoint export

**Feature Branch**: `008-editable-pptx`

**Created**: 2026-11-18

**Status**: Draft

**Input**: User description: "008-editable-pptx: The PowerPoint export becomes editable and much smaller. Today every slide is exported as pictures (a 2x JPEG background plus a transparent PNG per animated element, plus a finished-state JPEG on demo slides, plus the deck HTML embedded for "Continue editing"), so nothing can be edited in PowerPoint and files are heavy. Decisions: two export modes, "Editable" (the new default) and "Pixel-exact" (today's behaviour, kept); editable text always uses the template's fonts, a safe default font when the deck has no template, no font embedding. US1 (P1) editable text; US2 (P1) smaller files, at least 3x smaller; US3 (P2) native shapes and SVG; US4 (P3) export report. Out of scope: font embedding, re-creating blur / masks / blend modes natively, changes to the Pixel-exact look. Main risk: PowerPoint line breaking and font metrics differ from the browser."

## Context

"Export PPTX" gives a PowerPoint file that looks and animates exactly like the StoryMotion
deck, but every slide is made only of pictures: a full-slide picture, one picture per element
that animates in, and on demo slides a second full-slide picture of the finished state. The
deck's own data also travels inside the file so StoryMotion can re-open it ("Continue
editing").

Two problems follow:

- **Nothing can be edited in PowerPoint.** People who receive the file cannot fix a typo,
  change a number, translate a slide or reuse a title without going back to StoryMotion.
  For a tool whose output is handed to colleagues and customers, that blocks the most common
  last-minute change.
- **Files are heavy.** High-resolution pictures for every slide (and the same shared frame
  repeated on each one), pictures stored more than once, and the embedded deck data
  duplicating images already in the file make exports large. They are slow to send and are
  refused by mail size limits.

Slides are free-form designs (gradient text, blur, masks, drawn illustrations, scripted
demos) that PowerPoint cannot reproduce in full. This feature therefore does not try to
rebuild slides natively in their entirety. It makes the parts people actually edit native
(text first, then simple shapes and illustrations) and keeps the rest as pictures, made much
lighter.

## Clarifications

### Session 2026-11-18

- Q: Which export should people get by default? → A: **Editable** is the default. The
  current export stays available as **Pixel-exact** and remains supported.
- Q: Which fonts does editable text use? → A: **Always the template's fonts** (the
  template's heading and body fonts). For a template made from an uploaded PowerPoint,
  these are its original font names. A deck whose fonts can't be determined uses a safe
  default font. Fonts are not embedded in the file.
- Q: What if the person chose a font in the Brand panel? → A: The **Brand panel font
  wins**. It is the person's explicit choice for that deck (confirmed during analysis). Like in
  the deck itself, it replaces the heading and body fonts; code (monospace) text keeps the
  template's monospace font (found during implementation, T044).
- Q: Built-in templates use web fonts that Office doesn't include (for example Inter).
  Which name goes into the file? → A: The template's font as it is. The export summary says
  that PowerPoint will substitute it unless it is installed.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Edit the exported text in PowerPoint (Priority: P1)

A person exports their deck and sends it to a colleague. The colleague opens it in
PowerPoint, clicks a headline and corrects a word, changes a figure in a card and rewrites a
bullet, as in any presentation. The text is where it was in StoryMotion, at the same size,
weight, colour and alignment, in the template's fonts. It still animates in as it did, and
no ghost copy of the old text shows behind it.

**Why this priority**: Being able to edit text is the reason for the request. Without it the
export is a slideshow of pictures, and every change goes back through StoryMotion.

**Independent Test**: Export a reference deck in Editable mode, open it in PowerPoint, and
edit the headline, a paragraph, a bullet, a card label and a table cell on several slides.
Then play the slideshow and check that the text animates in like the HTML deck.

**Acceptance Scenarios**:

1. **Given** a generated slide with a headline, paragraphs, a bulleted list and labelled
   cards, **When** it is exported in Editable mode and opened in PowerPoint, **Then** each of
   those texts is a text box that can be selected and edited, placed where it was on the
   slide, with matching size, weight, colour, alignment and bullets.
2. **Given** an exported slide, **When** a text box is moved or its text deleted in
   PowerPoint, **Then** nothing of the original text is left visible underneath (the slide's
   pictures do not contain the text).
3. **Given** a deck made with a template, **When** it is exported in Editable mode, **Then**
   headings use the template's heading font and other text uses its body font.
4. **Given** a deck whose Brand panel sets a font, **When** it is exported in Editable
   mode, **Then** headings and body text use that font, and code text keeps its
   monospace font. **Given** a deck whose fonts can't be determined
   (for example, its template no longer exists), **When** it is exported, **Then** all
   text uses the safe default font.
5. **Given** a headline with a gradient emphasis, **When** it is exported, **Then** the
   emphasised words keep a gradient colour (or, where a gradient cannot be shown, its first
   colour) and remain editable.
6. **Given** a slide whose cards fade or rise in one after another, **When** the slideshow
   plays in PowerPoint, **Then** each card's text enters together with its card, with the
   same delay and duration as before this feature.
7. **Given** a figure that counts up in the HTML deck, **When** exported, **Then** it is an
   editable text showing its final value.
8. **Given** a scripted demo slide (cursor, typing, panels appearing), **When** exported,
   **Then** the parts that change during the demo are pictures that play as today, and the
   slide's other text (title, captions, static labels) is editable.
9. **Given** a kept original slide (feature 007), **When** exported, **Then** it is a single
   picture of the original, as today.
10. **Given** the export dialog, **When** it opens, **Then** "Editable" is selected and
    "Pixel-exact" can be chosen instead. Pixel-exact produces the same result as today's
    export, apart from the lossless size savings of User Story 2 (FR-015, FR-017).

---

### User Story 2 - Smaller files (Priority: P1)

A person exports a 30-slide deck and attaches it to an email. The file is a fraction of
today's size, so it goes through mail and chat size limits and opens quickly. It still looks
sharp on a projector, and StoryMotion can still re-open it for further editing.

**Why this priority**: Heavy files are a daily obstacle to sharing the exports. Most of the
saving also comes from the change in User Story 1 (text is no longer pictures), so the two
ship together.

**Independent Test**: Export the reference decks in Editable mode before and after the
change and compare file sizes. Check that the slides look sharp at full screen, and that
"Continue editing" re-opens the deck with all its images.

**Acceptance Scenarios**:

1. **Given** a reference deck, **When** it is exported in Editable mode, **Then** the file is
   at most one third the size of today's export of the same deck.
2. **Given** an exported deck shown full screen on a 1920×1080 display, **When** the slides
   are viewed, **Then** pictures show no visible blur or compression artefacts at normal
   viewing distance.
3. **Given** a deck in which the same frame (background, top bar) appears on every slide,
   **When** exported in Editable mode, **Then** that frame is stored once in the file, not
   once per slide.
4. **Given** a deck in which the same image appears on several slides, **When** exported,
   **Then** the image is stored once in the file.
5. **Given** an exported file, **When** it is re-opened in StoryMotion with "Continue
   editing", **Then** the deck comes back with all its slides and images, as it does today.
6. **Given** a file exported before this feature, **When** it is re-opened with "Continue
   editing", **Then** it still opens as today.
7. **Given** a Pixel-exact export, **When** compared with today's export of the same deck,
   **Then** it looks the same and is not larger.

---

### User Story 3 - Edit shapes and illustrations (Priority: P2)

The colleague also wants to recolour a card, widen a divider and change a label in a
diagram. Plain cards, pills and dividers are PowerPoint shapes. Drawn illustrations and
diagrams arrive as vector graphics that PowerPoint can turn into editable shapes ("Convert to
Shape"), and they stay sharp at any zoom.

**Why this priority**: It goes beyond text and makes the slide fully reusable, but text
covers most edits. It also carries more risk to the look of the slide, so it comes second.

**Independent Test**: Export a slide with plain cards and a drawn diagram in Editable mode.
In PowerPoint, recolour a card, convert the diagram to shapes and edit one of its labels,
then play the slideshow and check that the diagram's lines still draw in.

**Acceptance Scenarios**:

1. **Given** a slide with plain cards (solid or gradient fill, border, rounded corners,
   simple shadow), **When** exported, **Then** each card is a native shape with that fill,
   border, corner rounding and shadow, behind its text.
2. **Given** a card with an effect PowerPoint cannot show (for example, blur of what is
   behind it), **When** exported, **Then** it stays a picture and looks as today.
3. **Given** a slide with a drawn illustration or diagram, **When** exported, **Then** it is
   a vector graphic that PowerPoint can convert to editable shapes, and its labels become
   editable after conversion.
4. **Given** a diagram whose lines draw in when the slide opens, **When** the slideshow
   plays, **Then** the lines still draw in in the same direction and at the same moments.

---

### User Story 4 - Know what was not kept exactly (Priority: P3)

After an Editable export, the person sees a short summary of what could not be carried over
exactly. For example: "Fonts replaced by the template's fonts", or "3 effects kept as
pictures (blur)". They know what to check before sending the file, and can choose
Pixel-exact for a slide that must look exactly like the original.

**Why this priority**: It builds trust in the default and points to Pixel-exact when it
matters, but the export is usable without it.

**Independent Test**: Export a deck that uses a non-template font and a blurred card, and
check that the summary names both. Then export a deck with neither and check that no summary
is shown.

**Acceptance Scenarios**:

1. **Given** a deck whose slides use fonts other than the template's, **When** an Editable
   export finishes, **Then** the summary says that the fonts were replaced and by which.
2. **Given** slides with text or effects that stayed pictures, **When** an Editable export
   finishes, **Then** the summary gives how many there are and on which slides.
3. **Given** an export with nothing to report, **When** it finishes, **Then** no summary is
   shown.

---

### Edge Cases

- **Text the slide covers or masks.** Text partly hidden by something drawn above it, or
  shown through a mask, would look different as a separate text box. It stays in the picture
  and counts in the export summary.
- **Text PowerPoint cannot show as text.** This includes text along a path, text with blur
  or glow, icon glyphs and emoji drawn with special fonts. It stays a picture.
- **Text inside drawn illustrations** stays part of the illustration: a picture under User
  Story 1, editable after "Convert to Shape" under User Story 3.
- **Different line breaking.** The template's fonts can measure differently from the fonts
  the slide was shown in, and PowerPoint breaks lines its own way. Text boxes must not wrap
  onto extra lines or overflow into neighbouring elements: they get enough width, and their
  size does not change automatically. When the template's font is known to measure
  differently from the font shown on the slide, the boxes get extra room and the export
  summary warns that line breaks may differ.
- **Template fonts not installed** on the computer opening the file. PowerPoint substitutes
  them; the file names the template's fonts so that computers that have them show them.
- **Placeholders for missing figures** ("figure") are exported as editable text, so they can
  be filled in in PowerPoint.
- **Changes made in PowerPoint are not brought back.** "Continue editing" re-opens the deck
  as it was exported, as today.
- **An image removed in PowerPoint and then re-opened in StoryMotion.** The deck still
  re-opens. A slide whose image can no longer be found shows a visible empty figure instead
  of failing.
- **Videos** are embedded and play as today in both modes.
- **Slide selection** (exporting only some slides) works the same in both modes.
- **Cancelling** an export works the same in both modes.

## Requirements *(mandatory)*

### Functional Requirements

**Export modes**

- **FR-001**: The export dialog MUST offer two modes, "Editable" and "Pixel-exact", with
  "Editable" selected by default.
- **FR-002**: Pixel-exact MUST produce the same visual result and animations as today's
  export. Only the lossless savings of FR-015 and FR-017 apply to it.
- **FR-003**: Both modes MUST keep today's slide selection, progress, cancellation,
  background export, speaker notes, slide transitions and video embedding.

**Editable text (User Story 1)**

- **FR-004**: In Editable mode, every visible text block of a generated slide MUST be
  exported as an editable PowerPoint text box. This covers headings, paragraphs, list items,
  card and badge labels, table cells, figures (count-ups at their final value) and
  placeholders. Exceptions are listed in FR-010.
- **FR-005**: Each text box MUST be at the position of its text on the slide and keep its
  size, weight, italics, colour, alignment, line spacing, letter spacing and bullets.
  Formatting that changes within a block (for example, one bold or coloured word) MUST be
  kept for those words.
- **FR-006**: Gradient-coloured text MUST keep a gradient, or its first colour where a
  gradient cannot be shown.
- **FR-007**: Headings MUST use the template's heading font and all other text the
  template's body font. For a template made from an uploaded PowerPoint, these are its
  original font names. Built-in templates' fonts are written as they are. When the deck's
  Brand panel sets a font, that font MUST be used for headings and body text; code (monospace)
  text keeps the template's monospace font, as it does in the deck. When the deck's fonts can't
  be determined, a single safe default font available in a standard PowerPoint
  installation MUST be used. Fonts MUST NOT be embedded in the file.
- **FR-008**: Text boxes MUST NOT change size automatically. They MUST leave enough room so
  that, with the fonts of FR-007, the text does not wrap onto more lines than on the slide.
- **FR-009**: The slide's pictures MUST NOT contain the text that is exported as text boxes.
- **FR-010**: Text that is covered or masked, drawn along a path, carries effects PowerPoint
  cannot show, or is part of a drawn illustration MUST stay part of the picture.
- **FR-011**: Text inside an element that animates in MUST enter with that element: same
  effect, delay and duration as the element's picture.
- **FR-012**: On scripted demo slides, the elements that change during the demo MUST stay
  pictures that play as today. All other text on the slide MUST follow FR-004 to FR-011.
- **FR-013**: Kept original slides (007) MUST be exported as a single picture of the
  original, in both modes.
- **FR-014**: The layering on the slide MUST be kept: text MUST appear above the card or
  picture it sits on, and below anything drawn on top of it.

**Smaller files (User Story 2)**

- **FR-015**: A picture used on several slides (the shared frame of the stage, a repeated
  image) MUST be stored in the file once.
- **FR-016**: In Editable mode, the frame shared by every slide (background and top bar)
  MUST be part of the file's slide master, not repeated on each slide.
- **FR-017**: The deck data embedded for "Continue editing" MUST NOT store a second copy of
  images that are already in the file.
- **FR-018**: In Editable mode, pictures MUST be stored at a resolution and compression that
  look sharp full screen at 1920×1080, and no higher. Picture areas that contain nothing
  visible MUST be trimmed. A picture that has no transparency MUST be stored in a format
  without transparency.
- **FR-019**: "Continue editing" MUST re-open files exported both before and after this
  feature, with all slides and images. If an image is missing from the file, the slide MUST
  show an empty figure instead of failing.
- **FR-020**: The export MUST NOT need any software beyond what today's export needs.

**Shapes and illustrations (User Story 3)**

- **FR-021**: In Editable mode, plain cards, pills and dividers (solid or gradient fill,
  border, rounded corners, simple shadow) MUST be exported as native shapes with those
  properties, behind their text.
- **FR-022**: Elements with effects PowerPoint cannot show (blur, masks, blend modes) MUST
  stay pictures and look as in Pixel-exact.
- **FR-023**: Drawn illustrations and diagrams MUST be exported as vector graphics that
  PowerPoint can convert to editable shapes, with a picture fallback for PowerPoint versions
  that cannot show them.
- **FR-024**: Shapes and illustrations MUST keep their entrance animations, including lines
  that draw in (direction, delay, duration).

**Export summary (User Story 4)**

- **FR-025**: After an Editable export, the export progress card MUST summarise what was not
  kept exactly: fonts replaced (which ones and by which), and text or effects kept as
  pictures (how many, on which slides). When there is nothing to report, it MUST show no
  summary.
- **FR-026**: Each export MUST record its mode, and for a finished export its file size,
  with the export's activity record (the record the admin back-office counts exports from).
  Showing these figures in an admin screen is not part of this feature.

### Key Entities

- **Export mode**: Editable or Pixel-exact. Chosen per export in the dialog; Editable by
  default.
- **Exported slide element**: one item placed on an exported slide. It is a text box, a
  shape, a vector illustration, a picture or a video, and has a position, a layer order and
  an optional entrance or demo animation.
- **Shared frame**: the background and top bar common to every slide, stored once in the
  slide master.
- **Export summary**: the list of things an Editable export could not keep exactly (font
  replacements; elements kept as pictures, with the reason and the slide numbers).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the reference decks (the 14-slide brake-disc deck and the 58-slide
  Crosslync deck), an Editable export is at most one third the size of today's export of
  the same deck.
- **SC-002**: On the reference decks, at least 95% of the visible text on generated slides
  can be selected and edited as text in PowerPoint.
- **SC-003**: On the reference decks opened in PowerPoint with the template's fonts
  installed, at least 95% of text blocks wrap into the same number of lines as on the
  slide, and no text box overlaps a neighbouring element it did not overlap on the slide.
- **SC-004**: Every entrance animation of today's export is still present in the Editable
  export, with the same timing. No text appears before or after the element it belongs to.
- **SC-005**: An Editable export takes at most 25% longer than today's export of the same
  deck.
- **SC-006**: In a review of the reference decks shown full screen, side by side with the
  HTML deck, reviewers find no slide where text is doubled, missing or visibly misplaced.
- **SC-007**: "Continue editing" re-opens 100% of files exported in either mode, and of
  files exported before this feature, with all their slides and images.

## Assumptions

- The reference decks used for the size and fidelity criteria are the 14-slide brake-disc
  deck and the 58-slide Crosslync deck already used to verify the current export. The
  baseline is today's export of those decks, measured before any change. If measurement
  shows that one third cannot be reached on a deck dominated by videos, the video size is
  left out of the comparison (videos are embedded unchanged).
- The safe default font, for decks whose fonts can't be determined, is a font that ships
  with Microsoft Office on Windows and macOS. The plan picks which one.
- "Template fonts" means the heading and body fonts recorded for the deck's template (feature
  005). The deck's text is assumed to have been designed for those fonts, so replacing the
  fonts changes their measurements only a little.
- Speaker notes keep the slide's text, as today, in both modes.
- Changes made to an exported file in PowerPoint are not imported back into StoryMotion. This
  is unchanged from today.
- Reproducing blur, masks and blend modes natively, and embedding fonts, are out of scope.
- The export keeps running on the StoryMotion server with the browser it uses today. No new
  external service is involved, and decks do not leave StoryMotion.
- Pixel-exact remains the choice for slides whose look must match exactly. It is not
  removed or deprecated by this feature.
