# Research: Faithful and better PowerPoint imports

Decisions behind [plan.md](plan.md). Each one lists what was chosen, why, and what was rejected.

## R1. Choosing the tier: one rule, shared by the server and the browser

**Decision**: a pure function `slideTier(summary) → { tier: "A" | "B", reason }` in
`app/storymotion/rich/slide-tier.mjs`, plain JavaScript with no imports. The server loads it with
`require()`, which Node ≥ 22.12 allows for ES modules. It runs on every PowerPoint slide of the
outline. The browser imports it for PDF slide decks, whose pages it already reads.

The input is a neutral summary, built from either source:

- `words`, `blocks` (text boxes or PDF text blocks), `columns` (groups of text blocks that share
  their left edge, at least 3 blocks each), `pictures`, `smallPictures` (each ≤ 3% of the slide),
  and `table` (a table, or a grid of boxes).

Tier B applies when any of these holds; otherwise the slide is tier A:

1. `table` is true;
2. `columns ≥ 3` and `blocks ≥ 9`;
3. `words ≥ 110` and `blocks ≥ 8`;
4. `smallPictures ≥ 6` and `blocks ≥ 6` (an organisation chart, or a wall of logos and names).

The `reason` is a short phrase, for example "3 columns, 14 text boxes", which the picker shows on
hover.

**Rationale**:

- One rule in one place means the picker's pre-set and the server's default can never disagree.
- The thresholds above are a starting point, not yet measured. The target on the reference deck:
  the cover, section, quote, photo and "Make it real" slides are tier A; "GP PLM @ a glance",
  the organisation chart and the three-column slides are tier B. The thresholds are adjusted
  until the 14 reference summaries (tasks T001 and T005) give exactly that, and the final values
  are recorded here.
- **Measured 2026-11-19**: the reference file has 16 visible slides. The starting values are
  kept unchanged. Slides 3 ("GP PLM @ a glance": 5 columns, 26 boxes), 5 (the organisation chart:
  44 small pictures) and 12 ("Marketing & communication": 4 columns, 29 boxes) are tier B; all
  others are tier A. The fixture `__tests__/fixtures/009-summaries.json` pins them.
- Rule tests pin these 14 slides.

**Rejected**:

- An AI call to classify each slide: slower, costs money, and is not repeatable.
- A copy of the rule in TypeScript and another in CommonJS: they would drift apart.

## R2. The original slide as visual truth: the browser sends the page it already drew

**Decision**:

- The slide picker (feature 007) already receives the slides as a PDF from
  `/api/rich/pptx-outline`, and draws them with pdf.js.
- For every slide to rebuild, the browser draws that page at 1280 px wide as a JPEG (quality
  0.8, about 150–250 KB) and sends it in the generate request as `pages: [{ n, data }]`.
- The server adds each page as the slide's first figure, marked `page: true`. It serves as a
  reference only; the existing PDF code already handles `page` figures this way.
- A PowerPoint-specific rule block, `SLIDE_PICTURE_RULES`, tells the AI what the picture is for:
  - the words come from the text list, never from reading the picture;
  - the picture shows the look: colours, places, groupings, icons;
  - the picture itself is never placed on the slide.
- With no pages (no renderer, or a page that fails to draw), the slide is built as it is today
  (FR-013).

**Rationale**:

- No second LibreOffice run.
- Nothing is kept on the server between the outline and the generate request (FR-029).
- The import takes no extra time beyond the upload of about 3 MB for 14 slides, well under the
  `LARGE` body limit (300 MB).
- The browser-sent picture is only shown to the AI for the same user's own deck, so it is not
  a security boundary. It is capped by size and count.

**Rejected**:

- Rendering the slides again on the server during generation: a second soffice run of about
  10–40 s, which works against FR-030.
- Caching the outline's PDF on the server: it would be state to clean up, and content kept
  beyond the request.

## R3. Artwork cut-outs: an "artwork copy" of the deck, drawn with transparency

**Problem**:

- Icons and logos drawn with PowerPoint shapes cannot be read from the file as pictures.
- Cutting them out of the normal slide picture would bake in the card behind them and any label
  on top. That breaks FR-011 and stops icons from being tinted (US2, scenario 4).

**Decision**:

1. **Find the artwork.** `server/pptx-artwork.cjs` marks these shapes, reusing the shape
   reading in `pptx-layout.cjs`:
   - freeforms (`custGeom`);
   - shapes filled with a gradient, a pattern or a picture;
   - groups of 3 or more shapes, holding no text, whose box covers ≤ 15% of the slide (an
     icon made of circles and lines, or the infinity logo).

   Plain boxes, bands and lines that hold or frame text are not artwork; the AI draws them
   with CSS as today.
2. **Build the copy.** It makes an artwork copy of the PowerPoint:
   - every slide keeps only its artwork shapes, with their text removed;
   - the background is set to none (`<p:bg>` removed, `showMasterSp="0"`);
   - pictures and placeholders are removed.

   The work uses adm-zip, already a dependency.
3. **Draw both in one run.** The renderer gains `toPdfs([buffer, …])`, which converts several
   files in **one** soffice run (`drawPictures` already does this). The outline route converts
   the original and the artwork copy together, and emits two events:
   - `pdf` as today;
   - `artwork` with the copy's PDF and the box of every artwork shape: `{ n, id, x, y, w, h }`,
     as % of the slide.
4. **Cut out the pictures.** The browser draws the artwork pages with pdf.js on a transparent
   background (`background: "rgba(0,0,0,0)"`). It cuts each box at twice its size on the
   1600×900 stage (capped at 1200 px), trims the transparent edges, and encodes PNG.
5. **Send them.** The cut-outs go in the generate request as
   `artwork: [{ n, id, x, y, w, h, data }]`. The server adds them to the slide's figures as
   `artwork-<n>-<k>.png`, with `artwork: true`. They are kept as originals, like
   `mustKeep`: shown, never redrawn.

**Corrections made during implementation (2026-11-19, measured on the reference deck)**:

- **LibreOffice paints every PDF page opaque white**, even with no fill. So the copy is made
  twice, on a solid white and a solid black background. The browser recovers each pixel's
  colour and transparency from the two drawings (difference matting: over white a pixel is
  a·C + (1−a)·255, over black a·C). This is exact for anti-aliased edges, and still needs no
  dependency.
- **Layouts and masters** draw the background and the brand mark even with `showMasterSp="0"`.
  In the copies, they are blanked: placeholders only, on the same solid background.
- **Pictures and videos** in the copies become a 1-pixel stand-in. This took the reference
  copy from 26 MB to 0.5 MB.
- **Rendering order**: the two copies are drawn in a **second** run, after the slides' PDF, so
  the picker's previews never wait for them. On this machine, the slides of the 404 MB deck
  take about 60 s, and the copies about 85 s (mostly LibreOffice starting up). The browser
  waits for the artwork (up to 150 s) only when the person starts the rebuild before it
  arrives.
- **Which shapes count as artwork** (tuned on the reference):
  - freeforms up to 40% of the slide;
  - gradient or pattern shapes up to 3% (larger ones are cards or panels);
  - small plain shapes up to 1.5% (pieces of an icon drawn with circles and arcs);
  - groups of 3 or more shapes without text, up to 15%.

  Touching pieces merge into one box unless the union exceeds 15% of the slide.
- **Result on the reference deck**: 11 cut-outs, including:
  - the partnership, agile, AI and gauge icons on "GP PLM @ a glance";
  - the infinity logo as one picture.

  The industry icon row and the map are stored pictures, so they were already kept.

**Rationale**:

- The cut-outs are the original artwork, without text and without backgrounds, so they can be
  tinted.
- No new dependency.
- One soffice run, as today.
- An artwork page that fails to draw only loses that slide's cut-outs (edge case "rendered
  picture fails").

**Rejected**:

- Cropping the normal render: backgrounds and labels end up baked in.
- Converting the shapes to SVG ourselves: we would have to rewrite DrawingML geometry,
  effects and gradients.
- Exporting each shape through LibreOffice on its own: one run per shape is far too slow.

## R4. Tier rules in the slide prompt

**Decision**: `KEEP_LOOK_RULES` is split into three blocks.

- **`TIER_A_RULES`**: today's "the original's look wins" (words, colours, places, pictures,
  nothing added), plus:
  - exactly **one** signature animation from the template's catalogue;
  - the catalogue's entrance.
- **`TIER_B_RULES`**:
  - every text, number, name, link, logo and picture of the original stays, verbatim;
  - each figure stays with its label;
  - nothing is invented;
  - the layout is new: one hero composition from the catalogue (counter rings, orbit, network,
    rail, or a glass card grid);
  - highlighted words keep their colour;
  - type may shrink, content is never dropped.
- **`HIGHLIGHT_RULE`**, shared by both tiers (FR-006): the runs the LAYOUT gives a different
  colour stay in that colour, and no other word is recoloured.

The tier reaches `buildSlidePrompt` as `tier: "A" | "B"`. Its default is `"A"` for PowerPoint
and PDF slide decks, as today. A tier B slide that does not fit falls back to the tier A prompt
on its one retry (edge case "dense slides").

**Rationale**: the template's guide supplies the look and the catalogue (R6), the tier rules
supply the faithfulness contract. Other templates get tier A/B with their own look (FR-022).

**Motion check per tier** (FR-007): today `motionIssues` demands a bespoke animated visual and
a separate endless loop, which would push tier A slides to add a second effect.

- For tier A, `motionIssues(html, "A")` accepts **one** signature: a bespoke effect counts as
  both, even if it does not loop. Entrances (`data-reveal`) are still required.
- `motionLint(html, "A")` reports more than one signature. It counts the distinct endless
  animations, plus the bespoke `@keyframes` groups that are not entrances.
- Tier B and other sources keep today's check.

## R5. Motion rules: rules in the prompt, a static check, one fix

**Decision**:

1. **Rules in the prompt.** `MOTION_RULES` gains the guidance's rules (FR-014 to FR-019): endless
   loops animate only transform and opacity, last 6–40 s, are subtle, and entrances finish in
   about 2 s.
2. **A static check.** A new `motionLint(html)` in `server/motion-lint.cjs` returns problems:
   - a keyframe name used but not defined in the fragment (or in the shell's own `ipx-*`
     keyframes);
   - a selector not scoped with `.ipx-IPXID` (FR-014);
   - endless keyframes animating anything other than `transform`, `opacity`, `stroke-dashoffset`,
     `offset-distance` or `background-position`;
   - an endless cycle shorter than 6 s;
   - more than 120 animated elements, counted from repeated SVG/HTML elements that carry an
     animation class (FR-017);
   - an `animation-delay` plus `duration` on entrances above 2.5 s.
3. **One fix.** The problems join `motionIssues()` in the existing single fix call, so a slide
   still makes at most one extra AI call for motion.
4. **Reduced motion.** The shell's `@media (prefers-reduced-motion)` rule covers every slide.
   *Correction (implementation)*: it used to set `animation: none`, which left content that a
   slide animates in from `opacity: 0` invisible. It now ends every animation and transition at
   once (0.01 ms, no delay, one cycle), so entrances show their final state and loops stop
   (FR-019; tested in a real browser in `deck-url.test.ts`).
5. **The shell's own stagger is capped** at 14 steps (`min(var(--i), 14)`), so a slide with
   many `data-reveal` blocks still finishes its entrance within about 2.5 s.

**Measured** on the 376 AI-made slides of the local databases (made before these rules): 95 were
clean. The usual problems were loops under 6 s (243), sweeps that move `left`/`top` (about 200),
entrances past 2.5 s (110), keyframe names without the slide prefix (65), and two slides with
about 1,850 animated dots.

**Rationale**:

- These are the defects the person hit: missing keyframes, 1,800 dots, stripes.
- A check is cheap and deterministic.

**Rejected**: measuring frame times in a headless browser during import. It is slow, and its
results vary with the machine. Frame times are checked in the quickstart instead (SC-009).

## R6. The Capgemini design language lives in the template's guide, and admins can edit built-in guides

**Facts**:

- The built-in `capgemini-group` template reads its guide from
  `app/storymotion/references/capgemini-group-style.md` (`STYLE_REFS` in `rich-deck.cjs`).
- Admins can only hide or show built-in templates (table `builtin_template_settings`).
- Uploaded templates already have back-office guides (feature 005).

**Decision**:

1. **Write the language into the file.** Sections 3, 4 and part of 6 of the reference guidance
   are written into `capgemini-group-style.md`:
   - palette and tokens;
   - glass cards with corner brackets;
   - title weights;
   - tinted line icons;
   - portrait rings;
   - logo inversion;
   - footer and logo places;
   - "Company Confidential" omitted;
   - the animation catalogue.

   It stays one guide in the same structure, with a new `## Signature animations` section that
   the tier rules refer to.
2. **Store admin guides.** Migration 6 adds a column `guide TEXT NULL` to
   `builtin_template_settings`. Existing rows get NULL, which means "the file's guide", so
   nothing changes for existing data. The migration is tested (Constitution V).
3. **Use the stored guide.** `templates.guideFor(id)` returns a built-in's stored guide when
   one is set, else nothing. `withTemplateGuide` then also fills the guide for built-ins with a
   stored guide. `styleBrief` reads the file only when no guide was given.
4. **Edit it in the back-office.** Two admin routes, `GET` and `PUT`
   `/api/admin/templates/:id/builtin-guide`. A PUT with `{ guide: null }` restores the file.
   Every change is audited in `template_events` (`builtin_guide_edit`, `builtin_guide_reset`).
   This needs `template_events` rebuilt with the new actions, as migration 5 did for
   `activity_calls`. The back-office template page
   gets a "Style guide" editor for built-ins, the same text area as for uploaded drafts.
5. **Raise the size cap.** The guide limit goes from 8,000 to 14,000 characters, in both the
   route and `styleBrief`, since the Capgemini guide plus its catalogue is about 9,000.

**Decided during implementation (2026-11-20, the user)**: "When a user chooses a template, the
app follows the chosen template." The Capgemini built-in is white (its palette and previews),
so its guide keeps the white, sober look as the base. The guide takes from the reference
guidance only what fits that template:
- the signature animation catalogue, in the template's colours;
- the motion rules;
- icons, portraits, logos, the footer, and no "Company Confidential";
- the futuristic touches (glass cards, corner brackets, a faint grid), limited to the
  template's own navy and blue feature slides.

The palette and previews are unchanged.

**Rationale**:

- The look belongs to the template (FR-020, FR-021).
- The next import uses the edit (FR-023).
- Decks already made keep their HTML.

**Rejected**:

- Hard-coding the language in the prompt: it would force the Capgemini look on every template.
- Converting the built-in template into an uploaded one: that loses the built-in previews and
  demo, and needs a data move.

## R7. Lighter pictures: re-encoded in the headless browser the server already uses

**Decision**:

1. **Where.** After cropping (`cropPictures`), a new `shrinkPictures(figures)` in
   `server/icon-crop.cjs` runs in the same puppeteer page.
2. **Target size.** Each picture is scaled to at most 1.5 × its largest frame on the 1600×900
   stage, taken from the picture's place on the slide: `w%×16 × h%×9`. The minimum is 256 px on
   the long side, the maximum 2400 px.
3. **Format.** A picture with no transparent pixel becomes JPEG (quality 0.85). One with
   transparency becomes WebP (quality 0.9, alpha kept).
4. **When to keep the original.** A picture that is already smaller, or whose re-encode is not
   at least 10% lighter, keeps its bytes.
5. **Cut-outs.** Artwork cut-outs (R3) arrive already sized and are only re-encoded.
6. **PowerPoint export.** WebP is not in `NATIVE_PICTURE`. The editable export converts WebP
   pictures to PNG in its capture page before placing them natively (they are few and small),
   so FR-025 holds in PowerPoint.

**Rationale**:

- The reference deck is 2.2 MB, against about 12 MB today.
- There is no image library in Node, and Chrome's canvas encoders are already available
  through puppeteer.
- A picture's place on the slide is known at import. Tier B may show it smaller, never much
  larger, so 1.5 × the original frame covers both tiers.

**Rejected**: sizing by the place in the generated HTML (only known after generation, which
would need a second pass over the assets), or a new image dependency (Constitution IV).

## R8. The slide check runs in the browser, where the slide is already drawn

**Decision**:

1. **Draw and measure.** When a slide arrives (`useRichGeneration`), the browser draws it in a
   hidden 1600×900 frame built with `buildDeckHtml` (one slide). It waits for fonts and images,
   jumps to the end of the entrances (the runtime's existing `ipx.go` plus a finish-animations
   call), and measures it with `checkSlide(doc, originalTexts)` in
   `app/storymotion/rich/slideCheck.ts`.
2. **What it looks for:**
   - **Overlap**: two text leaf blocks whose boxes intersect by more than 25% of the smaller
     one, and that are not nested.
   - **Clipped**: a text block whose `scrollWidth` or `scrollHeight` exceeds its box by more
     than 2 px under `overflow: hidden` or `clip`, or a block that lies past the stage edge.
   - **Missing**: an original text, normalised (case, spaces, punctuation), that is not found in
     the slide's visible text. The plan event carries the original texts of each slide, as
     `texts`.
3. **One fix.** When there are problems, the browser asks `/api/rich/slide` once, passing
   `problems: string[]`. The prompt gets a "YOUR PREVIOUS VERSION HAD THESE PROBLEMS" block with
   the previous HTML. The new slide is checked again and kept only when it has fewer problems.
4. **Report.** Problems that remain go into the slide's `review` notes and the import summary
   (FR-028).

**Rationale**:

- The deck shell (`shell.ts`) and the browser that draws it with the right fonts are on the
  client.
- The server has no copy of the shell's CSS, and building one would mean keeping two copies.
- The fix uses the existing single-slide route.
- The check adds about 1 s per slide in parallel with generation.

**Rejected**: a server-side puppeteer check, which would need the deck shell on the server and
a deck HTML for each slide.

## R9. Timing (FR-030) and long decks

- Slide pictures and cut-outs are drawn in the browser while the person reviews the picker, so
  the outline route still makes one soffice run. The artwork copy adds about 10–20% to that run,
  because it has no text or pictures.
- The renderer's existing timeout (180 s) covers both files. When it times out, the import goes
  on without slide pictures, as feature 007 does today.
- The slide check runs alongside generation and is bounded to one fix call per slide.
  `RICH_CONCURRENCY` (4) is unchanged.

## R10. Logs and privacy

New logs carry counts and durations only:

- `slides_rendered` gains `artwork` (how many boxes);
- the import summary gains counts of tier A/B slides and of slide-check problems.

No texts, titles, file names or pictures are logged (FR-029, Constitution VI).
