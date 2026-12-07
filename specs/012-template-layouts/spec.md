# Feature Specification: Template layout library

**Feature Branch**: `012-template-layouts`

**Created**: 2026-11-16

**Status**: Draft

**Input**: User description: "012-template-layouts (first drafted as 006): per-template layout library. When an admin uploads a PowerPoint template (feature 005), the slide layouts it contains (e.g. the BU Germany template's 33 layouts: title, agenda, section divider, timeline, charts, comparison, closing…) become a library of layouts for that template. In the wizard outline, people can pick a layout per slide (or let the AI choose one that fits the content). In the editor, a \"change layout\" action re-lays a slide's content into another layout of the same template. Admins can review the extracted layouts, rename them, hide the ones they don't want offered, and see a preview of each. Built-in templates and HTML templates keep working without a layout library."

## Context

Today every generated slide already gets a layout, but it is one of ten generic arrangements
(title, statement, split, cards, metrics, timeline, list, comparison, quote, closing), picked by the
AI and never shown to the person. An uploaded template (005) shapes slides only through its
colours, fonts, logo and written style guide, so a deck made with the BU Germany template does not
reuse its covers, dividers, timelines, chart pages or end slide.

A corporate PowerPoint shows its slide types in two ways: its layouts (BU Germany: 33, such as
"Cover1", "Agenda 2", "Divider Photo 1", "Statement1", "End Slide") and its example slides. Many
of the richest designs, such as timelines, pie charts, four-column tables, profile pages and
"4 text boxes with heading", are example slides drawn on a plain "Title Only" layout. The
library is therefore built from both.

## Clarifications

### Session 2026-11-23

Refresh against `main` after features 007–011 (this spec was first drafted on 2026-11-16 as 006).

- Q: How should a layout's preview be drawn now that StoryMotion can render PowerPoint slides exactly (007)? → A: Admins see the exact render of the example slide (or layout); regular users see an exact render of the same slide without the example's text and photos (its shapes, backgrounds and decorations only), with labelled stand-ins for the title, text, picture and figure areas.
- Q: Should 010's slide check also run on decks generated from a story when the template has a layout library? → A: Yes, for decks generated with a template's layout library and after "Change layout" (one fix per faulty slide, remaining faults reported, as for imports); decks in the ten generic layouts are unchanged.
- Q: When the AI builds a slide in one of the template's layouts, should it also see a picture of that layout? → A: Yes: every slide request carries the layout's text-free render (the same picture regular users see as its preview) together with the written arrangement read from the source file.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Generated slides follow the template's own layouts (Priority: P1)

A person generates a deck with an uploaded template that has a layout library. Without doing
anything new, each slide comes out in one of that template's layouts, picked by the AI to fit
the slide's content: the opening slide uses one of the template's covers, a new chapter uses its
divider, a schedule uses its timeline, and the deck ends on its end slide. Colours, fonts, logo
and style guide still apply as in 005.

**Why this priority**: This is the core value. Decks look like they were made in the company
template, not just in its colours. It works even if nobody ever picks a layout by hand.

**Independent Test**: Publish a template with a library from the BU Germany file; generate a
10-slide deck from a story with an agenda, two chapters, a schedule and figures; every slide
names a layout from that template's library and visibly follows its arrangement.

**Acceptance Scenarios**:

1. **Given** a published template with a layout library, **When** a person generates a deck,
   **Then** every slide is assigned one of the template's visible layouts and its content is
   arranged as that layout arranges it (positions of title, text, picture and figure areas,
   background and recurring decorations).
2. **Given** a deck outline with an opening, chapters and an ending, **When** the AI picks
   layouts, **Then** it uses the layout's purpose to choose (cover for the opening, divider for a
   chapter start, end slide for the closing) and does not repeat the same layout on two slides
   in a row unless no other layout fits. *(Amended 2026-12-07: a divider or an end slide with no
   text area only takes a slide that says little, a headline and at most a short line; a chapter
   start or a closing with content of its own goes on a layout with room for it.)*
3. **Given** a layout an admin has hidden, **When** any deck is generated with that template,
   **Then** that layout is never used.
4. **Given** a built-in template or an HTML template, **When** a deck is generated, **Then** it
   works exactly as before, using the ten generic layouts.

---

### User Story 2 - Admins build and curate a template's layout library (Priority: P1)

An admin opens an uploaded PowerPoint template in the back-office and finds a **Layouts** section.
StoryMotion has listed one entry per example slide and per layout no slide uses, each with a
preview, a proposed name (e.g. "Timeline – 4 milestones" rather than "Title Only (Bright
theme)"), a short purpose ("a schedule of 3–6 dated steps") and the kind of content it suits.
Entries that are not layouts, such as the instruction slide "Please note:" or the "Example
icons" sheet, are proposed as hidden. The admin renames entries, edits purposes, hides the ones
not wanted (for "BU Germany – Bright": the Blue and Dark theme variants), and publishes the
changes like any other template edit.

**Why this priority**: Without curation, the AI and people would be offered instruction pages,
icon sheets and theme variants that do not belong to this template. This story and Story 1
together are the MVP.

**Independent Test**: Upload the BU Germany file (or build the library for the existing
"BU Germany – Bright" template); the Layouts section lists its slide types with previews; hide
three, rename one, publish; a regular user's generation only uses the remaining layouts with the
new name.

**Acceptance Scenarios**:

1. **Given** an admin uploads a PowerPoint, **When** the draft is ready, **Then** it includes a
   proposed layout library: one entry per example slide that has a distinct arrangement, plus one
   per layout that no slide uses, with near-identical entries merged.
2. **Given** an uploaded PowerPoint template published before this feature (no library yet),
   **When** an admin chooses "Build layout library", **Then** the library is proposed from the
   template's kept source file into the template's draft.
3. **Given** a proposed library, **When** the admin renames an entry, edits its purpose, hides
   or shows it, or changes the order, **Then** the change is kept in the draft and users see it
   only after "Publish changes".
4. **Given** each entry, **When** the admin looks at it, **Then** they see the example slide (or
   layout) exactly as the file draws it, next to the text-free preview regular users will see,
   and may ask for a real AI sample slide in that layout.
5. **Given** a library, **When** the admin tries to publish with no visible layout that can open a
   deck and none that can carry ordinary content, **Then** they are warned that generation will
   fall back to the generic layouts for those slides, and may publish anyway.
6. **Given** a regular user, **When** they try to change a layout library (through the screen or
   by calling the server directly), **Then** they are refused and the attempt is recorded.

---

### User Story 3 - People pick the layout per slide before generating (Priority: P2)

Before generating, a person can choose **Review outline** in the wizard. StoryMotion shows the
planned slides (title, chapter, a one-line summary and the layout it proposes, with a small
preview), and the person can change any slide's layout from the template's library, or leave
"Let AI choose". They then generate. People who skip the review get the same result as Story 1.

**Why this priority**: Gives control to people who know what they want (e.g. "slide 5 must be the
timeline"), but the AI choice is good enough for most decks.

**Independent Test**: In the wizard, open the outline review, set slide 4 to "Timeline" and slide 7
to "Statement", generate; slides 4 and 7 use those layouts and the others use the AI's choice.

**Acceptance Scenarios**:

1. **Given** the story step of the wizard, **When** the person chooses Review outline, **Then** they
   see the planned slides with the proposed layout of each within the time an outline takes
   today, and can change any slide's layout or set it back to "Let AI choose".
2. **Given** a reviewed outline, **When** the person generates, **Then** each slide uses the
   layout they picked; slides left on "Let AI choose" use the AI's pick.
3. **Given** the person skips the review, **When** they generate, **Then** generation behaves as in
   Story 1 with no extra step or wait.
4. **Given** a template without a library (built-in or HTML), **When** the person reviews the
   outline, **Then** they can pick among the ten generic layouts.

---

### User Story 4 - Change a slide's layout in the editor (Priority: P2)

In the editor, a person selects a slide and chooses **Change layout**. They see the template's
layouts with previews, the current one marked, and pick another. The slide is redrawn in the new
arrangement with the same content: title, text, figures and pictures. If they don't like it,
they undo and get the slide back exactly as it was.

**Why this priority**: The most common fix after generation ("this should be a comparison, not a
list"). It is cheaper than regenerating and keeps the content the person may have edited.

**Independent Test**: In a generated deck, change a "list" slide to the template's "4 text boxes"
layout; the four points appear in the four boxes with the same wording; undo restores the
original slide.

**Acceptance Scenarios**:

1. **Given** a slide in a deck made with a template that has a library, **When** the person picks
   another layout, **Then** the slide is redrawn in that layout keeping its title, text, figures
   and pictures, and the slide records the new layout.
2. **Given** a layout change, **When** the person undoes it, **Then** the slide returns exactly to
   its previous state; the change is also saved in the deck's version history like other edits.
3. **Given** content that does not fit the chosen layout (e.g. eight points into a three-box
   layout), **When** the slide is redrawn, **Then** nothing is silently dropped: content is
   shortened or regrouped, and the person is told what changed.
4. **Given** a deck made with a built-in or HTML template, **When** the person uses Change layout,
   **Then** they can pick among the ten generic layouts.
5. **Given** the AI is unavailable or the redraw fails, **When** the person changes the layout,
   **Then** the slide stays as it was and the person is told.

---

### Edge Cases

- A template's source file has layouts but no example slides → the library is built from the
  layouts alone.
- An example slide is a guidance or reference page (instructions, colour swatches, icon sheets,
  "how to use this template") → proposed as hidden, with the reason shown to the admin.
- A file with many slides (e.g. 150) → at most 60 entries are proposed, near-identical ones
  merged; the admin is told how many were left out.
- Theme variants of the same layout (Bright / Blue / Dark) in one file → each is its own entry,
  named with its variant, so an admin can keep only the variants that match the template's look.
- A layout whose picture areas come from the file (e.g. a photo divider) → the preview and the
  generated slide use a stand-in in the template's colours unless the file's own picture is a
  decorative background, which is kept; real photos from the example slides are not reused on
  people's slides.
- An admin hides every layout → generation falls back to the generic layouts for that template,
  and the admin is warned before publishing.
- A deck made with a template whose library is later edited, a layout hidden or the template
  unpublished → the deck keeps the layouts it was made with: Change layout offers the deck's own
  saved library, and slides already in a hidden layout keep it.
- A person picked a layout in the outline review, then the admin publishes a library change before
  they generate → the generation uses the library version they reviewed.
- Change layout on a slide whose content the person heavily edited by hand → the redraw keeps the
  edited content, not the originally generated one.
- An uploaded HTML template → no library is proposed in this feature (Story 1 scenario 4).
- The slide renderer is not available (turned off, or it fails on the file) → previews are drawn
  from the slide's shapes in the template's look instead (close, not exact), and the admin is
  told; the library is still created.
- Two admins edit the same library at once → refused like other template edits (005 FR-012).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: When a PowerPoint template is uploaded or its source replaced, StoryMotion MUST propose
  a layout library from the file: one entry per example slide with a distinct arrangement and
  one per layout that no example slide uses, merging near-identical entries, at most 60 entries.
- **FR-002**: Admins MUST be able to build the library for an uploaded PowerPoint template that
  has none yet (including templates published before this feature) from its kept source file.
- **FR-003**: Each entry MUST hold a name (1–60 characters, unique within the template), a purpose
  (up to 300 characters), the kinds of content it suits (e.g. opening, agenda, chapter start,
  statement, text, comparison, figures, timeline, people, closing), whether it is visible, its
  position in the list, and a description of its arrangement precise enough to reproduce it:
  where the title, text, picture and figure areas sit, the background and the recurring
  decorations.
- **FR-004**: StoryMotion MUST propose a readable name, a purpose and suited content kinds for each
  entry, and MUST propose hiding entries that are not slide layouts (guidance pages, icon or
  colour sheets) with the reason. If the AI is unavailable, entries keep the file's own names
  and the admin fills in purposes; the library is still created.
- **FR-005**: Admins MUST be able to rename entries, edit purposes and content kinds, hide and show
  entries, and reorder them. Library changes MUST follow the template's draft / publish rules
  (005 FR-011a, FR-012): users see them only after "Publish changes".
- **FR-006**: Each entry MUST have two previews drawn exactly from the template's source file: for
  admins, the example slide (or layout) as it is; for everyone else, the same slide without the
  example's text and photos (its shapes, backgrounds and decorations only), with labelled
  stand-ins for the title, text, picture and figure areas. Admins MUST be able to ask for a real
  AI sample slide in that layout.
- **FR-007**: When generating a deck with a template that has visible layouts, the AI MUST assign
  every slide one of those layouts based on its purpose, suited content and the slide's role in
  the outline, MUST avoid the same layout on two consecutive slides unless no other fits, and
  each slide MUST be built following that layout's arrangement. The AI MUST receive, with each
  slide, the layout's text-free render (FR-006) as the visual target together with its written
  arrangement (FR-003); the example slide's own text and photos MUST NOT be sent.
- **FR-007a**: Each slide generated in a template layout, and each slide redrawn by Change layout,
  MUST go through the slide check of 010 (text overlapping, cut off, running into the top bar or
  sitting half on a shape, pictures in the top bar, missing text where the content is known): one
  fix per faulty slide, kept only when better, remaining faults reported as for imports. Decks in
  the ten generic layouts keep today's behaviour.
- **FR-008**: Hidden layouts MUST never be offered to people or used by the AI for new slides.
- **FR-009**: In the wizard, people MUST be able to open an optional outline review before generating
  that lists the planned slides with their proposed layouts, change any slide's layout among the
  template's visible layouts (or the ten generic ones for templates without a library), and set
  any slide back to "Let AI choose". Skipping the review MUST NOT add any step or wait.
- **FR-010**: In the editor, people MUST be able to change a slide's layout to another layout of the
  deck's library (or a generic layout for decks without one). The slide's current content (title,
  text, figures, pictures, including the person's own edits) MUST be kept; anything shortened
  or regrouped to fit MUST be reported to the person.
- **FR-011**: A layout change MUST be undoable to the exact previous slide, MUST be saved like any
  other edit (002 autosave and version history), and a failed change MUST leave the slide
  unchanged.
- **FR-012**: A deck MUST keep the layout library it was made with (extending 005 FR-009): later
  library edits, hidden layouts or an unpublished template MUST NOT change existing slides, and
  Change layout in that deck MUST offer the deck's own saved library.
- **FR-013**: Built-in templates and HTML templates MUST keep working as today without a library,
  using the ten generic layouts.
- **FR-014**: Only admins MUST be able to build or change a layout library; the server MUST enforce
  this on every request, and refused attempts MUST be recorded.
- **FR-015**: Building a library, publishing library changes, and each refused attempt MUST appear in
  the admin activity trail with the template changes from 005 (who, what, which template, when).
- **FR-016**: Each slide generated or changed MUST record which layout it uses and whether a person
  or the AI chose it, so admins can see in the statistics how often each layout is used and how
  often people change the AI's choice.
- **FR-017**: Regular users MUST only receive what they need about layouts: names, purposes,
  previews and (for generation) arrangements; the example slides' own text and photos from the
  source file MUST NOT be shown to them or put on their slides.

### Key Entities

- **Layout library**: the ordered set of layouts belonging to one uploaded PowerPoint template;
  part of the template, so it has a published version and at most one draft (005).
- **Layout**: one entry of a library, with name, purpose, suited content kinds, visibility,
  position, arrangement description, preview, and where it came from (an example slide number
  or a layout name in the source file).
- **Slide layout choice**: on each slide of a deck, the layout it uses and who chose it (AI or a
  person).
- **Deck layout snapshot**: the library a deck was made with, kept with the deck next to its look
  snapshot (005), so later changes to the template do not affect it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For the BU Germany template file, the proposed library covers every distinct slide type
  in it (covers, agenda, dividers, statement, text, quote, timeline, charts, table, profile, text
  boxes, end slide) and an admin can curate and publish it in under 15 minutes.
- **SC-002**: In a blind review of 5 decks of 8–12 slides generated with a curated BU Germany
  template, a reviewer matches at least 80% of slides to the template layout they were meant to
  use.
- **SC-003**: In those decks, the first slide uses a cover layout, the last uses the end or closing
  layout, and each chapter start uses a divider, in at least 90% of decks. (Amended 2026-12-07:
  counted over the chapter starts and closings that say little; one with content of its own is
  right on a content layout, never squeezed into a divider or a back cover without a text area.)
- **SC-004**: Changing a slide's layout in the editor keeps 100% of its text (no point silently
  lost, checked over 20 changes) and takes under 30 seconds (60 seconds when the slide check
  asks for its one fix).
- **SC-008**: In the SC-002 decks, no slide is left with overlapping or cut-off text that the
  slide check did not report.
- **SC-005**: People who skip the outline review see no added waiting time compared with
  generation before this feature.
- **SC-006**: 100% of attempts by non-admins to build or change a layout library are refused and
  recorded (automated test over every library-changing action).
- **SC-007**: A deck made before a library change looks identical after it, and offers the same
  layouts in Change layout.

## Assumptions

- Only uploaded PowerPoint templates get a library in this feature. HTML templates and built-in
  templates keep the ten generic layouts. A library for built-in templates or from HTML decks
  could come later.
- Previews are exact: the slide renderer added in 007 draws the template's source slides, and the
  text-free "artwork" drawing added in 009 gives the version shown to regular users. Generated
  slides are still built by the AI, following the layout's arrangement.
- The library is built from example slides as well as layouts, because corporate files put many of
  their designs (timelines, charts, tables, profiles) on example slides that use a plain "Title
  Only" layout.
- One template = one library. A file with several themes (Bright / Blue / Dark) used for several
  templates gives each template the full list. Each admin hides the variants that don't match,
  helped by names that carry the variant.
- The outline review is optional and off the default path, so today's one-click generation stays.
  It reuses the outline StoryMotion already plans on the server and only shows it.
- PowerPoint export keeps working as today. Exported slides are not tied to the source file's
  editable PowerPoint layouts (still out of scope, as in 005).
- PowerPoint and PDF imports (which rebuild existing slides) keep their own layouts in this feature.
  Change layout works on their slides afterwards.
- Local development only, same sign-in, storage and AI services as 001–005.
- Out of scope: a visual layout editor (drawing or moving areas), uploading single layouts, sharing
  layouts between templates, exporting into the source file's PowerPoint layouts, and per-person
  favourite layouts.
