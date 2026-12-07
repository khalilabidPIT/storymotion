# Feature Specification: Admin-managed presentation templates

**Feature Branch**: `005-admin-templates`

**Created**: 2026-11-12

**Status**: Draft

**Input**: User description: "Admins can add new presentation templates to StoryMotion by uploading a PowerPoint (.pptx) or an HTML presentation. StoryMotion reads the look from the file, drafts the style guide, the admin reviews and publishes it, and published templates appear for everyone next to the built-in ones. Local development only."

## Clarifications

### Session 2026-11-12

- Q: Can admins hide built-in templates from the picker? → A: Yes. Admins can hide and show
  built-in templates (not edit or delete them); at least one template must always stay visible.
- Q: When an admin edits a published template, do changes reach users on save or stay a draft
  until published? → A: Draft. Users keep the published version until the admin clicks
  "Publish changes"; the draft can be discarded.
- Q: What happens when the uploaded file's fonts can't be loaded on the web? → A: StoryMotion
  proposes the closest free web font, marks it as a substitute for the original, and the admin
  can pick any other font from the web-font list. Uploading font files is out of scope.
- Q: Where does a template's logo appear on generated slides? → A: The admin chooses: title and
  closing slides only (default), every slide in a small corner, or nowhere.
- Q: What does the sample-slide preview show before publishing? → A: An instant fixed sample
  (title + content slide in the template's colours, fonts and logo) always, plus a "Try it with
  AI" button that generates 2–3 real sample slides on request.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Create a template from a PowerPoint and publish it (Priority: P1)

An admin has the company's official PowerPoint template (or a well-designed deck) and wants
everyone's AI-generated presentations to follow that look. In the back-office they open
**Templates**, upload the .pptx, and within a short wait StoryMotion shows a draft: the colour
palette (background, text, two accents), the fonts (headlines, body, labels), the logo if the
file has one, a few slide previews taken from the file, and a written style guide that
describes how slides in this style look. The admin corrects the name, description, audience
type, colours, fonts and style guide where needed, picks which slide previews to show, checks
how a sample slide looks in this style, and publishes. From then on everyone sees the new
template in the template picker.

**Why this priority**: This is the whole value of the feature: organisation-specific looks
without a code change. PowerPoint is the format corporate templates come in.

**Independent Test**: As an admin, upload a .pptx, review the draft, publish it; as a regular
user, start a new presentation and see the template in the picker with its previews.

**Acceptance Scenarios**:

1. **Given** an admin in the back-office, **When** they upload a readable .pptx, **Then**
   within 2 minutes they see a draft template with a palette, fonts, preview candidates (the
   file's cover image if it has one, and sample slides in the template's look), a proposed
   name and a drafted style guide, none of which is visible to non-admins yet.
2. **Given** a draft, **When** the admin changes any of name, description, audience type,
   colours, fonts or style guide and saves, **Then** the changes are kept and shown in the
   sample-slide preview.
3. **Given** a draft with a name, **When** the admin publishes it, **Then** it appears for every
   signed-in person in the template picker, after the built-in templates, with its name,
   description and previews.
4. **Given** a regular user, **When** they try to upload, edit or publish a template (through the
   screen or by calling the server directly), **Then** they are refused and the attempt is
   recorded.
5. **Given** a published template, **When** an admin edits it and saves, **Then** users still see
   and generate with the published version until the admin clicks "Publish changes"; if the
   admin discards the draft instead, nothing changes for users.

---

### User Story 2 - Generate presentations in an uploaded template (Priority: P1)

A person picks an uploaded template in the wizard (or when importing a PowerPoint or PDF) and
the generated deck follows its look and style guide exactly as built-in templates do today:
colours, fonts and the written guidance are applied to every slide.

**Why this priority**: A template that can be picked but doesn't shape the slides has no value;
this story and Story 1 together are the MVP.

**Independent Test**: Publish a template with a distinctive palette and a style-guide rule
(e.g. "every title slide has a thin accent bar on the left"); generate a deck with it; the
slides use that palette and fonts and follow the rule.

**Acceptance Scenarios**:

1. **Given** a published uploaded template, **When** a person generates a deck with it,
   **Then** the deck uses its palette and fonts and the AI receives its style guide, just as
   for a built-in template.
2. **Given** a deck made with an uploaded template, **When** the admin later edits or
   unpublishes the template, **Then** the existing deck keeps the look it was made with,
   including when slides are regenerated or edited in that deck.
3. **Given** a deck made with an uploaded template, **When** it is exported to PowerPoint or
   reopened, **Then** it looks the same as before.

---

### User Story 3 - Create a template from an HTML presentation (Priority: P2)

An admin has an HTML presentation (a StoryMotion export or another HTML slide deck) whose look
they like and uploads it instead of a PowerPoint. The draft is built the same way: palette,
fonts, previews of its slides and a drafted style guide.

**Why this priority**: Useful (StoryMotion's own exports and web-designed decks), but
corporate templates arrive mostly as PowerPoint.

**Independent Test**: Upload a StoryMotion HTML export; the draft's palette and fonts match the
deck's; previews show its slides.

**Acceptance Scenarios**:

1. **Given** a StoryMotion HTML export, **When** an admin uploads it, **Then** the draft takes the
   deck's palette and fonts exactly and shows previews of its slides.
2. **Given** another HTML slide deck, **When** an admin uploads it, **Then** the draft shows the
   look StoryMotion could read, and anything it could not read (for example no fonts found)
   is left at a sensible default and pointed out to the admin.
3. **Given** an HTML file that is not a presentation, **When** it is uploaded, **Then** the
   admin gets a clear message and no template is created.

---

### User Story 4 - Manage templates over time (Priority: P3)

Admins see all templates in one list (built-in and uploaded, published and not), edit an
uploaded template, unpublish it to hide it from the picker, republish it, and see in the
admin activity trail who did what and when. They can also replace a template's source file
and get a fresh draft of the look while keeping the template's identity.

**Why this priority**: Needed for a template library to stay tidy, but the first templates are
usable without it.

**Independent Test**: Unpublish a template: it disappears from the picker for regular users;
republish: it returns; the trail lists both changes with the admin's name.

**Acceptance Scenarios**:

1. **Given** a published uploaded template, **When** an admin unpublishes it, **Then** regular
   users no longer see it in the picker; decks already made with it are unaffected.
2. **Given** an unpublished template, **When** an admin republishes it, **Then** it is back in the
   picker.
3. **Given** any template change (created, draft saved, style guide drafted, changes published, draft discarded,
   unpublished, republished, built-in hidden or shown, source replaced),
   **When** an admin opens the activity trail, **Then** the change is listed with who, what,
   which template and when.
4. **Given** a built-in template, **When** an admin looks at it in the list, **Then** they can view
   it and hide or show it in the picker, but cannot edit or delete it.
5. **Given** only one template is visible in the picker, **When** an admin tries to hide or
   unpublish it, **Then** they are refused with a message: at least one template must always
   be available.

---

### Edge Cases

- A file larger than the size limit, of the wrong type, damaged, password-protected, or with
  no slides → clear message, nothing created.
- A PowerPoint whose theme has no fonts or colours defined → defaults are used and the admin is
  told which values were guessed.
- Fonts in the file that are not available as web fonts → the closest free web font is proposed,
  marked "substitute for <original font>", and the admin can pick another from the web-font
  list.
- The style-guide drafting fails or the AI is unavailable → the draft is still created with
  palette, fonts and previews; the style guide is empty with a message, and the admin can
  write it or retry the drafting.
- Two admins edit the same template at once → the second save is refused instead of silently
  overwriting the first, and they are offered the latest version.
- An admin gives a template the same name as an existing one → refused with a message.
- A person has the wizard open while a template is unpublished → if they still choose it, the
  generation uses the version they chose; it is not shown again after they reload.
- An uploaded file contains real presentation content (not just placeholders) → only the
  previews the admin chose are shown to everyone; the file itself is never offered to
  regular users.
- An admin is demoted while editing a template → their next save is refused.
- Every built-in template is hidden and the only uploaded one is unpublished → refused; the
  picker is never empty.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Only people with the admin role MUST be able to upload, edit, publish, unpublish
  or replace templates; the server MUST enforce this on every request, and refused attempts
  MUST be recorded.
- **FR-002**: Admins MUST be able to upload a PowerPoint (.pptx) or an HTML presentation of at
  most 50 MB to create a draft template.
- **FR-003**: From the uploaded file, StoryMotion MUST propose: a name (from the file's title or
  name), a palette (background, text, accent, second accent), fonts (headlines, body,
  labels), the logo if one can be identified, an audience type, and preview candidates: for an
  HTML presentation, pictures of its own slides; for a PowerPoint, the file's cover image when
  it has one plus sample slides drawn in the template's look. The admin picks up to 6 previews
  and may add their own screenshots.
- **FR-004**: StoryMotion MUST draft a written style guide from the uploaded slides that
  describes their visual language (layout habits, typography, use of colour, imagery,
  recurring elements) in the same form as the built-in templates' style guides; if drafting
  fails, the draft MUST still be created and the admin MUST be able to write the style guide
  themselves or retry.
- **FR-005**: Admins MUST be able to edit a template's name (1–60 characters, unique among
  templates), description (up to 400 characters), audience type, palette, fonts, logo and its
  placement (FR-019),
  chosen previews and style guide (up to 8,000 characters).
- **FR-006**: Admins MUST see an instant fixed sample (a title slide and a content slide in the
  template's colours, fonts and logo placement) that updates as they edit, and MUST be able to
  ask for 2–3 real AI-generated sample slides from a short built-in story ("Try it with AI")
  to check the style guide before publishing. AI samples are not saved as anyone's
  presentation; if the AI is unavailable, the admin is told and the fixed sample still works.
- **FR-007**: A draft or unpublished template MUST be invisible to non-admins; a published one
  MUST appear for every signed-in person in every template picker (new presentation, PowerPoint
  import, PDF import), after the built-in templates, in the order admins published them.
- **FR-008**: A deck generated with an uploaded template MUST receive the template's palette,
  fonts and style guide exactly as built-in templates do today.
- **FR-009**: A deck MUST keep the look and style guide it was made with when its template is
  later edited, replaced or unpublished, including for later slide generation and editing
  in that deck.
- **FR-010**: Admins MUST be able to unpublish and republish uploaded templates, and hide and
  show built-in templates; built-in templates MUST NOT be deletable or editable. Hiding or
  unpublishing the last template visible in the picker MUST be refused (at least one template
  is always available). Hiding a built-in template MUST NOT change decks already made with it.
- **FR-011**: Admins MUST be able to replace an uploaded template's source file and get a new
  proposed look; like any other edit, it goes into the template's draft.
- **FR-011a**: Edits to a published template (any field, or a replaced source) MUST be kept as a
  draft that users never see. Users keep getting the published version until an admin
  publishes the draft ("Publish changes"); an admin can also discard the draft. A template has
  at most one draft at a time.
- **FR-012**: Saving a template that another admin changed since it was opened MUST be refused
  with an offer to load the latest version.
- **FR-013**: Every template change (created, draft saved, style guide drafted, changes published, draft discarded,
  unpublished, republished, built-in hidden or shown, source replaced)
  and every refused attempt MUST be recorded in the admin activity trail with who, what,
  which template and when; the trail MUST be filterable to template changes.
- **FR-014**: The uploaded source file MUST be kept with the template and be downloadable by
  admins only; regular users MUST only ever receive the template's name, description,
  audience type, palette, fonts, logo, chosen previews and (for generation) its style guide.
- **FR-015**: Uploaded templates MUST never be deleted for good in this phase (unpublish
  instead), so decks and trail entries that refer to them stay meaningful.
- **FR-016**: Files that cannot be read (wrong type, over the limit, damaged, protected, no
  slides, not a presentation) MUST be refused with a message that says what is wrong.
- **FR-017**: Values StoryMotion had to guess (no theme colours, no fonts) MUST be marked as
  guessed in the draft.
- **FR-018**: Template fonts MUST be freely available web fonts chosen from a web-font list. When
  the file uses a font that is not in that list, StoryMotion MUST propose the closest one and
  show it as "substitute for <original font name>"; the admin can choose any font from the
  list instead.
- **FR-019**: When a template has a logo, admins MUST choose where generated slides show it:
  title and closing slides only (default), every slide in a small corner, or nowhere. Generated
  decks (and their PowerPoint export) MUST follow that choice; a deck keeps the logo choice it
  was made with (FR-009).

### Key Entities

- **Template**: a named look that people pick when they start or import a presentation.
  Either built-in (part of the product, read-only) or uploaded (managed by admins). Holds name,
  description, audience type, palette, fonts, logo and where it appears, preview images,
  style guide, status
  (draft only / published / unpublished), who created it and when, and a revision number.
  An uploaded template has a published version (what users see) and at most one pending draft
  (what admins are editing).
- **Template source**: the PowerPoint or HTML file an uploaded template was made from, kept
  with it; admins can download or replace it.
- **Template change record**: an entry in the admin activity trail (who, what, which template,
  when, outcome).
- **Deck look snapshot**: the palette, fonts and style guide a deck was made with, kept with the
  deck so it does not change when the template does.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can go from uploading a typical corporate PowerPoint template (under 20
  MB) to a published template in under 10 minutes, with the draft ready in under 2 minutes.
- **SC-002**: For a StoryMotion HTML export, the proposed palette and fonts match the deck's
  exactly; for the Capgemini Group PowerPoint template, the proposed palette matches the
  built-in Capgemini template's colours.
- **SC-003**: 100% of attempts by non-admins to create or change templates are refused and
  recorded (automated test over every template-changing action).
- **SC-004**: A deck made with a template looks identical (same palette, fonts and style guide
  used) before and after that template is edited or unpublished.
- **SC-005**: A newly published template is visible in the picker for regular users on their
  next screen load, and an unpublished one is gone on their next screen load.
- **SC-006**: In a blind review of 5 decks generated with an uploaded template, a reviewer
  recognises the source template's look (colours, typography, overall feel) in at least 4.

## Assumptions

- Templates are organisation-wide: every signed-in person sees every published template.
  Per-team or personal templates are out of scope.
- Drafting the style guide uses the same AI service as deck generation; the uploaded slides
  are sent to it the same way imported presentations already are.
- Previews of an HTML upload are pictures of its slides; a PowerPoint's slides cannot be drawn
  without heavy extra software, so its previews are its cover image and sample slides in the
  template's look (decided during planning). The admin chooses which previews are shown, so
  real content in the file can be left out.
- The built-in templates stay defined in the product; this feature adds uploaded ones next to
  them and does not migrate the built-ins.
- A deck already stores its look today; this feature extends that so the style guide travels
  with the deck too (FR-009).
- AI-generated slides follow the template's look and guidance; reproducing the source
  PowerPoint's exact master layouts or making them editable PowerPoint layouts is out of scope.
  (012-template-layouts later added a per-template layout library: generated slides follow the
  PowerPoint's own slide designs. Editable PowerPoint master layouts stay out of scope.)
- The admin activity trail from 004-admin is reused and extended with template changes.
- Local development only: same local sign-in and storage as 001–004; nothing depends on Azure,
  Microsoft Entra or SharePoint.
- Out of scope: per-team or per-person templates, a visual slide-layout editor, editable
  PowerPoint master layouts, sharing templates outside StoryMotion, SharePoint (003), uploading
  font files (company fonts are replaced by a close free web font).
