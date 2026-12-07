# Feature Specification: Faithful and better PowerPoint imports

**Feature Branch**: `009-faithful-futuristic-import`

**Created**: 2026-11-19

**Status**: Draft

**Input**: User description: "PowerPoint imports produce a deck that is faithful to the original AND better than it (more modern, animated, polished), following the reference deck the user made with Claude Code desktop and its guidance. A pixel copy is a failure; a redesign that drops or invents content is also a failure."

## Context

Someone imports a PowerPoint into StoryMotion to get an animated deck from it. Today the result
swings between two failures:

- **Too far from the original.** The template's design used to replace the original's look:
  text colours changed, words were recoloured for effect, illustrations were invented. (Fixed
  on 2026-11-19 by making every slide a strict copy.)
- **A dull copy.** Since that fix, every slide copies the original's positions and adds
  nothing but entrances. The deck is faithful but not better than the PowerPoint.

Two gaps remain in both cases:

- **Artwork drawn with PowerPoint shapes is lost.** Icons, freeform drawings and gradient or
  picture-filled shapes are not pictures in the file. They come out as dark empty squares, or
  a logo is redrawn as rectangles.
- **The AI never sees the original slide.** It gets the text, the positions and the stored
  pictures, not what the slide looks like.

The person who asked for this feature made a deck from the same PowerPoint with another tool
and a written guidance, and is satisfied with it. That deck is the **reference**:
`gp-plm-portfolio-em-community.html`, made from `261119_GP PLM Portfolio_EM Community.pptx`. Its
guidance (`ipresent-deck-guidance.md`) gives the approach:

- simple slides converted faithfully, plus one signature animation each;
- dense slides redesigned around one hero idea, keeping 100% of their content;
- the rendered slide used as the visual truth;
- every icon kept as the original artwork;
- a dark futuristic Capgemini design language;
- a short catalogue of signature animations.

## Clarifications

### Session 2026-11-19

- Q: Who chooses whether a slide is converted faithfully (tier A) or redesigned (tier B)? → A:
  Automatic, and the person can change it per slide in the import dialog's slide list (Faithful
  or Redesign, pre-set automatically) before the rebuild.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Faithful slides stay faithful, dense slides are redesigned (Priority: P1)

Someone imports a PowerPoint. Each slide is rebuilt in one of two ways:

- **Tier A, faithful conversion** (the default, for simple slides). Every text, colour, bold or
  regular run, highlighted word, logo and picture is kept at its place. The slide gets its
  entrance animation and **one signature animation** from the template's catalogue, for
  example a photo that slowly zooms, a sheen across a card, or a line drawing itself.
- **Tier B, redesign** (for dense or flat slides: "at a glance" dashboards, org charts,
  multi-column content, text tables). The slide keeps 100% of its content: every name,
  number, link, logo and picture, the same words, and the same link between each figure and
  its label. But the layout is rebuilt around one hero idea, such as counter rings for key
  figures, an orbit for a cycle, a network, or a rail.

**Why this priority**: it is the difference between a deck the person can present as it is and
one they rework by hand. The reference deck shows the target.

**Independent Test**: import the reference PowerPoint. The cover, section and quote slides are
tier A: they look like the original and each has a signature animation. "GP PLM @ a glance"
and the organisation chart are tier B: redesigned, with every name, number and logo of the
original present.

**Acceptance Scenarios**:

1. **Given** a simple slide (a title, a short paragraph, a photo), **When** it is rebuilt,
   **Then** its texts keep the original's words, colours and places, its pictures are the
   originals, and it has its entrance plus exactly one signature animation.
2. **Given** a dashboard slide with figures, logos and boxes, **When** it is rebuilt, **Then**
   every text, number and logo of the original is on the slide, each figure still sits with its
   label, and the layout is a new composition with one hero element.
3. **Given** any slide, **When** it is rebuilt, **Then** nothing is on it that the original does
   not say: no invented claim, label, figure or caption.
4. **Given** a slide whose original highlights words (a coloured run, a yellow note), **When** it
   is rebuilt in either tier, **Then** the same words are highlighted in the same colour.
5. **Given** the import dialog's slide list, **When** the file is read, **Then** each slide shows
   Faithful or Redesign, pre-set automatically; **When** the person switches a slide, **Then**
   the rebuild uses that choice for that slide.

---

### User Story 2 - The original slide is the visual truth; its artwork is kept (Priority: P1)

The AI rebuilds each slide while looking at a picture of the original slide, as well as its
text and layout. Artwork the original draws with PowerPoint shapes is cut out of that picture
at the shapes' place and kept as the original artwork. This covers line icons, freeform
drawings, a logo made of shapes, and gradient or picture-filled shapes.

**Why this priority**: without it, icons become empty squares and logos are redrawn wrongly.
These are the most visible defects in the person's tests.

**Independent Test**: import the reference PowerPoint. The icons beside "Partnerships", "IA
Powered PLM" and "Accelerators Off the Shelf", the industry icon row and the infinity logo
appear as the original artwork. None is an empty square or a redrawn shape.

**Acceptance Scenarios**:

1. **Given** a slide with an icon made of PowerPoint shapes, **When** it is rebuilt, **Then**
   the icon shows as the original artwork, at a sensible size, next to its label.
2. **Given** a slide with a logo made of several shapes, **When** it is rebuilt, **Then** the
   logo is one picture, not shapes redrawn by the AI.
3. **Given** a server where slides cannot be drawn (no slide renderer), **When** a PowerPoint
   is imported, **Then** the import works as it does today, without the slide pictures.
4. **Given** an icon that is dark on the original's light card and will sit on a dark card,
   **When** it is placed, **Then** it is tinted so that it reads on its new background.

---

### User Story 3 - Slides that animate smoothly and never break each other (Priority: P2)

Every generated slide follows motion rules:

- its names cannot clash with the deck's or with other slides';
- every animation it uses is defined in the slide itself;
- moving things move smoothly (no animated sizes, positions or blurs on large areas);
- large dot or particle fields are one picture;
- endless loops are slow and subtle;
- entrances are done in about two seconds;
- a viewer who asks for reduced motion gets it.

**Why this priority**: the person's tests showed slides with missing animations (an animation
named but defined on another slide), a slide that froze the export (1,800 animated dots), and
stray stripes from endless sweeps.

**Independent Test**: import the reference PowerPoint. In the deck, every slide's animations
play, no slide shows a stray stripe, scrolling through slides stays smooth, and the PowerPoint
export of the deck succeeds.

**Acceptance Scenarios**:

1. **Given** a rebuilt slide, **When** it is shown, **Then** every animation it uses plays.
2. **Given** any slide of the deck, **When** it plays, **Then** it stays smooth: no visible
   stutter on a normal laptop.
3. **Given** a viewer whose system asks for reduced motion, **When** they open the deck,
   **Then** endless animations are off and entrances are short.
4. **Given** a rebuilt deck, **When** it is exported to PowerPoint, **Then** the export
   finishes without a timeout.

---

### User Story 4 - The Capgemini design language lives in the Capgemini template (Priority: P2)

The dark futuristic Capgemini design language and the signature animation catalogue are part
of the Capgemini template's guide. An admin can read and change them in the back-office, like
any template guide. The design language covers the palette, glass cards with corner brackets,
title weights, tinted line icons, portrait rings, logos inverted on dark cards, and the logo and
footer places. Other templates keep their own look and catalogue.

**Why this priority**: the look belongs to the brand, not to the app. Hard-coding it would
force the Capgemini look on every template, and every change would need a release.

**Independent Test**: import the same PowerPoint once with the Capgemini template and once with
another template. Only the Capgemini import shows the Capgemini language. After an admin edits
the Capgemini guide, the next import follows the edit.

**Acceptance Scenarios**:

1. **Given** the Capgemini template, **When** a PowerPoint is imported, **Then** the slides use
   its palette, card style, icon tint and signature animations.
2. **Given** another template, **When** the same PowerPoint is imported, **Then** the slides use
   that template's look, still with tier A / tier B and the motion rules.
3. **Given** an admin changes the Capgemini guide in the back-office, **When** a PowerPoint is
   imported next, **Then** the rebuild follows the changed guide.

---

### User Story 5 - Lighter decks (Priority: P3)

Pictures taken from the PowerPoint are stored at most about 1.5 times the size they are shown
at, in a compact format (with transparency where the picture has it). A 14-slide deck like the
reference weighs about 2 to 3 MB.

**Why this priority**: decks are saved, opened, shared and exported. Today an imported deck
carries every picture at its full original size.

**Independent Test**: import the reference PowerPoint and compare the saved deck's size with
the reference deck (2.2 MB).

**Acceptance Scenarios**:

1. **Given** a photo shown at 300 × 300 on a slide, **When** it is imported, **Then** it is
   stored at most about 450 × 450.
2. **Given** a logo with transparency, **When** it is imported, **Then** it keeps its
   transparency.
3. **Given** the deck is later exported to PowerPoint, **When** the export runs, **Then** the
   stored pictures are used as they are, with no visible loss.

---

### User Story 6 - Each slide is checked after it is generated (Priority: P3)

After a slide is generated, StoryMotion draws it and checks it. It looks for text that overlaps
other text, text cut off by its box or the slide edge, and text of the original that is missing.
Problems found are sent back to the AI once, to fix that slide.

**Why this priority**: the AI makes these mistakes now and then, and the person finds them only
by looking at every slide.

**Independent Test**: import the reference PowerPoint. No slide has overlapping or clipped
text, and the import summary lists any slide that still had a problem after the fix attempt.

**Acceptance Scenarios**:

1. **Given** a generated slide where two texts overlap, **When** it is checked, **Then** it is
   regenerated once with the problem described, and the overlap is gone or reported.
2. **Given** a generated slide missing a text of the original, **When** it is checked, **Then**
   the missing text is reported to the AI for the fix.
3. **Given** a slide still faulty after the fix attempt, **When** the import ends, **Then** the
   person is told which slide and what problem, and the slide stays as generated.

---

### Edge Cases

- **A slide that is only a photo with a title**: tier A. The photo keeps its place; the
  signature animation is a slow zoom or a reveal, not a new layout.
- **A slide the person keeps as an original picture** (feature 007): unchanged, never rebuilt.
- **A slide whose rendered picture fails**: that slide is rebuilt as today, without cut-out
  artwork. The others are unaffected.
- **Artwork overlapping text in the original** (an icon behind a label): the cut-out keeps the
  artwork only, so the label is not baked into the picture.
- **A shape with a pattern or texture fill**: treated as artwork and cut out.
- **Dense slides with more content than a redesign can fit**: tier B may shrink type, but never
  drops content. If it cannot fit, the slide falls back to tier A.
- **Hidden slides**: not imported, as today.
- **Very long decks (50+ slides)**: rendering the slides must not make an import fail. A slow
  render shows progress, and a render that takes too long falls back to the import without
  slide pictures.
- **A PDF import**: PDF decks already send each page's picture. Tiers and motion rules apply to
  PDF slide decks too.

## Requirements *(mandatory)*

### Functional Requirements

**Tiers (US1)**

- **FR-001**: Each slide of a PowerPoint or PDF slide deck MUST be rebuilt in one of two tiers:
  A, faithful conversion, or B, redesign.
- **FR-002**: The tier MUST be chosen per slide, from the slide's density and structure.
  Dashboards, org charts, multi-column content and text tables are tier B; titles, short
  paragraphs, quotes and photo slides are tier A. The automatic choice MUST be shown in the
  import dialog's slide list, where the person can switch any slide between Faithful and
  Redesign before the rebuild; the rebuild MUST use the person's choice.
- **FR-003**: In tier A, every text MUST keep its words, its colour, its bold or regular runs
  and its place. Every picture and logo MUST be the original, at its place.
- **FR-004**: In tier B, every text, number, name, link, logo and picture of the original MUST
  be present, each figure MUST stay with its label, and the layout MUST be built around one
  hero element.
- **FR-005**: In both tiers, nothing MUST appear that the original does not have: no invented
  claim, label, figure, caption or illustration that carries meaning. Decorative motion from
  the template's catalogue is allowed.
- **FR-006**: In both tiers, the words the original highlights MUST stay highlighted in the same
  colour, and only those words.
- **FR-007**: Each rebuilt slide MUST have an entrance animation and exactly one signature
  animation from the template's catalogue.
- **FR-008**: Slides kept as original pictures (feature 007) MUST stay unchanged.

**Visual truth and artwork (US2)**

- **FR-009**: When slide pictures can be drawn, the AI MUST receive each PowerPoint slide's
  picture together with its text and layout.
- **FR-010**: Artwork drawn with PowerPoint shapes MUST be cut out of the slide's picture at
  the shapes' place and given to the AI as original artwork to place. This covers line icons,
  freeform drawings, groups of shapes making one drawing, and gradient, pattern or
  picture-filled shapes.
- **FR-011**: A cut-out MUST contain the artwork, not the text the original places on or next
  to it.
- **FR-012**: The AI MUST NOT redraw artwork it was given as a cut-out or picture; it MAY tint it
  so that it reads on its new background.
- **FR-013**: When slide pictures cannot be drawn, for a whole deck or for one slide, the import
  MUST still succeed, as it does today, for the slides concerned.

**Motion rules (US3)**

- **FR-014**: The style names a slide defines MUST be unique to that slide, so that no slide's
  styles affect another slide or the deck frame.
- **FR-015**: Every animation a slide uses MUST be defined by that slide (or by the deck frame).
- **FR-016**: Endless animations MUST move things only by moving, turning, scaling or fading
  them. They MUST NOT change sizes or positions in layout, or animate blurs or large shadows.
- **FR-017**: A slide MUST NOT animate large numbers of separate small elements (for example
  hundreds of dots). Such fields MUST be one picture, or a few.
- **FR-018**: Endless animations MUST be slow (cycles of about 6 to 40 seconds) and subtle.
  Entrances MUST finish within about 2 seconds of entering the slide.
- **FR-019**: When the viewer's system asks for reduced motion, endless animations MUST stop
  and entrances MUST be short.

**Design language in the template (US4)**

- **FR-020**: The Capgemini design language and its signature animation catalogue MUST be part
  of the Capgemini template's guide, readable and editable in the back-office like other
  template guides.
- **FR-021**: The app MUST NOT apply the Capgemini design language to other templates.
- **FR-022**: Tiers (FR-001 to FR-008) and motion rules (FR-014 to FR-019) MUST apply whatever
  the template.
- **FR-023**: A change an admin makes to a template's guide MUST apply to the next import with
  that template. Decks already made are not changed.

**Lighter decks (US5)**

- **FR-024**: Pictures taken from a PowerPoint MUST be stored at most about 1.5 times their
  largest shown size on the slides, in a compact format, keeping transparency where the
  picture has it.
- **FR-025**: Picture reduction MUST NOT be visible at the deck's normal size, nor in its
  PowerPoint export.

**Slide check (US6)**

- **FR-026**: After a slide is generated, it MUST be checked for overlapping text, text cut off
  by its box or the slide edge, and original text missing from it.
- **FR-027**: A slide with problems MUST be regenerated once, with the problems described.
- **FR-028**: Problems remaining after that MUST be reported to the person at the end of the
  import, by slide. The slide stays as generated.

**Reporting and limits**

- **FR-029**: Rendering slides, cutting out artwork and checking slides MUST NOT keep any
  content beyond the import, and MUST NOT write deck content to the server logs.
- **FR-030**: An import with slide pictures MUST take no more than about 1.5 times as long as
  an import of the same deck without them.

### Key Entities

- **Slide tier**: A or B, decided per slide, with the reason (density, structure). Kept with
  the slide's plan for the rebuild and for the import summary.
- **Slide picture**: the rendered original slide, used during the import only.
- **Artwork cut-out**: a picture cut out of the slide picture at a shape's place, with that
  place. Treated like the slide's other original pictures.
- **Template guide**: existing. It now also carries the design language and signature
  animation catalogue for templates that have one.
- **Slide check result**: per slide, the problems found (overlap, clipped, missing text) and
  whether the fix attempt resolved them. Shown in the import summary.

## Success Criteria *(mandatory)*

Measured on the reference PowerPoint (`261119_GP PLM Portfolio_EM Community.pptx`, 14 slides),
comparing the imported deck with the reference deck and the original slides.

### Measurable Outcomes

- **SC-001**: 100% of the original's texts, numbers, names and links appear in the imported deck.
- **SC-002**: 100% of the original's pictures, logos and icons appear as original artwork. None
  is an empty placeholder or redrawn.
- **SC-003**: 100% of the words the original highlights keep their highlight colour. No other
  word is recoloured for effect.
- **SC-004**: No slide has overlapping text or text cut off by its box or the slide edge.
- **SC-005**: Every rebuilt slide has at least one signature animation, and none uses an
  animation it does not define.
- **SC-006**: The tier B slides of the reference ("GP PLM @ a glance", the organisation chart,
  multi-column slides) are redesigned. The tier A slides keep the original's arrangement.
- **SC-007**: The saved deck weighs at most 4 MB (reference: 2.2 MB).
- **SC-008**: The person rates the imported deck "presentable without rework" for at least 12
  of the 14 slides.
- **SC-009**: Every slide plays smoothly on a standard laptop: no slide drops below about 30
  frames per second for more than a moment.
- **SC-010**: The deck exports to PowerPoint without error or timeout.

## Assumptions

- **Slide pictures come from the server's slide renderer** (LibreOffice, as in feature 007).
  When it is not available, imports work as today (FR-013).
- **The Capgemini design language and animation catalogue** start from the reference guidance
  (`ipresent-deck-guidance.md`, sections 3 and 4). They are written into the Capgemini
  template's guide as its initial content.
- **"Company Confidential" and other footer texts** are content, kept unless the template's
  guide says otherwise. The reference guidance drops "Company Confidential"; the Capgemini
  template's guide can say so.
- **Typos in the original** (for example "Partnership's", "realeased") are kept as written.
  Fixing them silently would conflict with keeping the original's words. Reporting them is
  out of scope.
- **The tier rules apply to PDF slide decks too.** PDF documents (portrait pages turned into a
  presentation) are unchanged.
- **The slide check uses the same drawing of the slide as the deck page.** Fonts and pictures
  must be loaded before checking.
- **Out of scope**: driving PowerPoint itself; generating slides with a fixed script instead of
  the AI; rebuilding a PowerPoint from the HTML; marking elements to keep on a slide in the
  import dialog (later).
- **Depends on**: feature 007 (slide renderer, slide picker), feature 008 branch (import fixes of
  2026-11-19: colours, inherited styles, EMF pictures, single photos), and template guides
  (feature 005).
