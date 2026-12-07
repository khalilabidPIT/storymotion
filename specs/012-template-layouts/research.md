# Research: Template layout library

Decisions for [spec.md](spec.md), checked against `main` at b8a13ef (001–011). Test material: the
published "BU Germany Template", "– Bright" and "– Blue" templates, whose kept source
`BU Germany Template.pptx` has 1 master, 33 layouts, 51 example slides (17 of them on a plain
"Title Only (Bright theme)" layout) and 7 charts.

## R1. Library candidates: example slides plus unused layouts

**Decision**: a new `server/templates/layouts.cjs` reads the source file:

1. **Candidates.** Every visible example slide, and every `slideLayout` that no slide uses.
2. **Arrangement.** For each candidate, `slideLayout()` from `server/pptx-layout.cjs` runs on the
   slide's shapes, then on its layout and master parts (the backgrounds and recurring
   decorations). This gives:
   - the areas: title, text, picture, figure (chart and table) and decoration, as boxes in % of
     the slide;
   - an arrangement text built with `layoutText()`.
3. **Charts.** A chart frame keeps its kind from 011's `readChart` (doughnut, column, …), never
   its sample data.
4. **Near-identical entries are merged.** The signature is the layout name plus the rounded
   area boxes and kinds, so theme variants (Bright, Blue, Dark) stay separate.
5. **At most 60 entries.** Example slides come before unused layouts, in file order. The admin is
   told how many were left out.

**Rationale**: corporate files put most designs on example slides drawn over "Title Only"
layouts (BU Germany: 17 of its 51 slides). The geometry reader already handles slide, layout and
master parts (used by 009 imports and by the 005 style guide digest).

**Rejected**: layouts only, which would lose the timelines, charts, tables and profiles; one
entry per slide with no merging, which would give near-duplicates.

## R2. Names, purposes and content kinds proposed by the AI in one call

**Decision**: one text call through the LLM boundary (`runClaudeText`). For each candidate it
sends:
- the reference;
- the layout name;
- an area summary ("title top-left, 4 text boxes in a row, 1 picture right");
- up to 120 characters of the example's text, to recognise guidance pages.

It returns JSON `[{ref, name ≤60, purpose ≤300, kinds[], hide, reason}]`. Kinds come from a fixed
list: opening, agenda, chapter, statement, text, comparison, figures, timeline, people, closing,
other.

Without the AI, or on a bad answer, entries get the file's names (the layout name, or "Slide n –
title") with no purpose and nothing hidden (FR-004).

**Rationale**: one call for at most 60 short summaries fits one prompt and costs about a slide
call. The example text stays on the server: it is used for this proposal and never stored in
the library (FR-017).

## R3. Exact previews: two renders of one derived file

**Decision**:

1. **Derived file.** A copy of the source with one extra empty slide per unused layout,
   appended in memory with adm-zip, as 009 does.
2. **Plain copy** (new `plainCopy()` in `server/templates/layouts.cjs`) of that derived file:
   - every `<a:t>` text emptied, on slides, layouts and masters;
   - pictures on slides replaced by a neutral stand-in (a 1-pixel PNG that the renderer
     stretches);
   - pictures on layouts and masters kept (logos and decorative backgrounds, per the edge case);
   - chart frames replaced by an empty frame, since their labels are example text;
   - backgrounds, shapes, lines and colours kept.

   009's `artworkCopy` is not reused: it blanks the layouts and masters, which would drop the
   backgrounds the preview must show.
3. **Render.** One `renderer.toPdfs([derived, plain])` call, the 007 renderer with LibreOffice.
4. **Pictures.** The two PDFs are drawn page by page in the headless browser StoryMotion already
   runs (puppeteer-core), using pdf.js (pdfjs-dist, already a dependency). This gives 1280 px
   JPEGs for both versions. The "full" ones are seen by admins only; the "plain" ones by
   everyone.
5. **Stand-ins.** The labelled stand-ins (Title, Text, Picture, Figure) are drawn by the app over
   the plain preview from the stored areas, not baked into the picture. That keeps them sharp and
   translatable.
6. **No renderer** (`STORYMOTION_SLIDE_RENDERER=none`) or a failed render: previews are drawn from
   the stored areas in the template's colours (a shape drawing, in the browser). The admin is
   told and the library is still created (edge case).

**Rationale**: decided in the 2026-11-23 clarification. Both renders run in one soffice run
(`toPdfs`). Drawing PDFs with pdf.js is how 007 already shows slide pictures, done here on the
server because the previews are stored once.

## R4. The library is part of the template's draft and versions

**Decision** (details in [data-model.md](data-model.md)):

- `template_drafts.layouts` and `template_versions.layouts`: new JSON columns, added with `ALTER
  TABLE ADD COLUMN` (the versions table's append-only triggers block UPDATE, not schema changes).
- `template_drafts.layouts_status`: `none | building | ready | failed`, like `guide_status`.
- Preview files are new roles `layout-full` and `layout-plain` in `template_files`. Its role CHECK
  is rebuilt in migration 7, with the pattern of migrations 4 and 6.
- New `template_events` actions: `layouts_build` (ok/failed/refused) and `layouts_edit`. The
  table is rebuilt in the same migration.
- Library edits ride on the existing `saveDraft` (`baseRevision` conflict check, 005 FR-012), and
  `publish` copies `layouts` into the version.

**Rationale**: one template has one library, with at most one draft (spec, Key Entities). Reusing
the draft and publish path gives FR-005, FR-014 and FR-015 almost for free.

## R5. Generation follows the library

**Decision**:

1. **Server lookup.** `templates.layoutsFor(id, version)` sits next to `guideFor`, and
   `applyTemplateGuide` (server/routes/ai.cjs) also attaches the version's visible layouts to the
   request. The browser never sends a library.
2. **Plan.** With visible layouts, `buildPlanPrompt` lists them instead of the ten generic ones:
   id, name, purpose and kinds, with roles ("opening → a layout of kind opening", "chapter start
   → chapter", "closing → closing") and "never the same layout twice in a row unless nothing
   else fits". `parsePlan` checks each `layout` against the ids (amended 2026-12-07: a chapter
   start is a divider only when the slide is light, at most 16 words once labels like "Headline:"
   are dropped, and a closing layout with no text area only takes a light last slide; otherwise
   the slide is content, and the planner's cover, divider or back cover for it is replaced):
   - an unknown id goes to the first visible layout whose kinds fit the slide's role;
   - with nothing fitting, the slide falls back to the generic "list" (FR-007, warned at publish,
     FR-005 scenario 5).
3. **Slide prompt.** A "TEMPLATE LAYOUT" block, in place of "Suggested layout", holds:
   - the layout's name and arrangement text;
   - the rule "place the content in these areas, keep the background and decorations; use no
     text of the example".

   The layout's **plain preview** is attached as the first image ("the layout to follow") —
   clarification Q3. The full preview and example text are never sent.
4. **Recorded choice.** Each slide records `layoutId` and `layoutBy` (`ai`, or `person` when it
   came from the outline review).

**Rationale**: the guide already reaches the prompt by this server-side path (FR-008/9 of 005).
The picture plus written arrangement is what made 009's Faithful imports faithful.

## R6. Outline review: a plan-only route, and generation from a given plan

**Decision**:

- `POST /api/rich/outline` runs only the story plan call and returns the plan, with the layout of
  each slide. It is recorded as activity kind `outline` (activity_calls CHECK rebuilt in
  migration 7).
- `POST /api/rich/generate` accepts a reviewed `plan` with each slide's layout and `layoutBy`. The
  server checks it (≤ 30 slides, layout ids in the library version the plan was made with) and
  skips its own plan call.
- Skipping the review is today's path, unchanged (FR-009, SC-005).
- For templates without a library, the review offers the ten generic layouts.
- **Library version pinned.** The plan carries the template version it was made with; the
  generation uses that version, even if a newer one is published meanwhile (edge case).

## R7. Change layout in the editor

**Decision**:

- `POST /api/rich/slide` gains `relayout: { layoutId, html }`. The prompt holds the slide's
  current HTML as the content source, including the person's edits, then the target layout block
  and its plain preview, with the rule "keep every text; when it cannot fit, shorten or regroup and
  list what changed in REVIEW".
- **Undo.** The editor keeps the slide as it was (html, review, layoutId, layoutBy), and an Undo
  button restores it exactly, like the chat's per-message undo.
- **Saving.** The change is saved as an edit (002 autosave, `edits` checkpoint), so it is in
  version history.
- **Failure.** The slide stays as it was and the person is told.
- **Without a library**, the menu lists the ten generic layouts.

## R8. The 010 slide check on library decks

**Decision**: `queueCheck` (`useRichGeneration.ts`) currently runs only for `pptx`/`pdf` decks. It
also runs for any slide that has a `layoutId` from a library (clarification Q2).
- For a Change layout, the "missing" texts are the previous version's texts, which are known.
- For a story slide there are no original texts: overlap, cut-off, top bar and half-on-a-shape
  only.

## R9. Statistics: which layout, chosen by whom

**Decision**:

- **Generated decks.** The `deck_generated` usage event gets `detail.layouts`
  (`{ [layoutId]: count }`) and `detail.chosenBy` (`{ ai, person }`). The detail is JSON, so this
  needs no migration.
- **Layout changes.** A new usage type `layout_changed` (usage_events CHECK rebuilt in migration 7)
  with detail `{ templateId, from, to }` (ids only).
- The admin statistics gain a "Layouts" table per template.

## R10. Privacy and access (FR-014, FR-017)

- **Admin-only routes.** Library build and edit go through the admin routes, so the router refuses
  non-admins and records it in access_events. The service records refusals in
  `template_events`. A test covers every action (SC-006).
- **What regular users get**, from the version route: id, name, purpose, kinds, the areas, and the
  plain preview's URL. Never the full preview, the example's text, or the arrangement text.
- **Files route.** `GET /api/templates/:id/files/:sha` serves `layout-plain` files of any published
  version, so old decks keep their previews after an unpublish (FR-012).

## R11. Building takes time: done in the background

**Decision**: building the library (two renders, at most 60 pictures, one AI call) runs after the
upload or the "Build layout library" click, as a background job:
- `layouts_status` is `building`, and the admin screen polls the template.
- A source replacement rebuilds the library.
- The job never blocks publishing the rest of the draft. Publishing while building keeps the
  previous library.

Expected time on BU Germany: about 1 minute for the two renders and about 30 s for the AI call.

## R12. Lean stack

No new dependency. Libraries used: adm-zip, the LibreOffice renderer of 007, pdfjs-dist,
puppeteer-core, and the LLM boundary.
