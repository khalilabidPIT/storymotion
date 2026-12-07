# Research: Editable, lighter PowerPoint export

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Date**: 2026-11-18

## Today's export, as read in the code

`server/pptx-export.cjs` opens the exported single-file deck in headless Chrome or Edge
(puppeteer-core, `deviceScaleFactor: 2`, so 3200×1800). For each slide it:

- settles the slide;
- takes a **background JPEG** at quality 92, with the animated layers hidden;
- takes one **transparent PNG per entrance layer**, padded 48 px;
- on scripted demos (`pptx-timeline.cjs`), takes one **PNG per demo segment** and a
  **finished-state JPEG** of the full slide;
- embeds **videos**, with a PNG cover each.

pptxgenjs then builds the package. `addAnimations` adds `<p:timing>`, and `embedDeck` adds
`storymotion/deck.html`, the full exported HTML.

Facts that shape the plan, each checked:

| Fact | Where |
|------|-------|
| pptxgenjs writes the zip with **STORE** (no compression) unless `write({ compression: true })`. adm-zip re-deflates only the entries it updates or adds (tested: slide XML method 0 → 8). | `pptxgen.cjs.js:7074`, test run 2026-11-18 |
| pptxgenjs can place an SVG picture, but in Node it **cannot make the PNG preview** that Office requires next to it. | `pptxgen.cjs.js:1999, 4961` |
| Every original picture (`deck.assets`, kept-slide pictures from 007 included) is a base64 data URL in the `<script id="ipx-data">` JSON of the exported HTML. The embedded deck therefore holds a second, uncompressible copy of every image. | `shell.ts:895` |
| The frame is the same on every slide: `#ipx-stage` background, `.ipx-ambient` glows (an infinite drift), `.ipx-grid`, and the brand and logo in `.ipx-top`. The chapter label (`.ipx-where`) and the rail (chapters, progress, count) change per slide. Dots and nav are already hidden during capture. | `shell.ts` SHELL_CSS |
| Fonts reach the HTML as CSS tokens (`--font-display`, `--font-body`, `--font-mono`). An uploaded template's version look records `substitutes`: the **original PowerPoint font name** behind each web substitute (for example Arial behind Arimo). `DeckLook` (stored in the deck) keeps only the web fonts. | `shell.ts:208-233`, `server/templates/fonts.cjs`, `read-pptx.cjs` |
| Exports are recorded as one `activity_calls` row (`kind = 'export'`), with outcome, duration and slide count. The table has no room for mode or size. | `server/routes/ai.cjs` tracker, `migrations.cjs` v3/v4 |
| Real-browser export tests already exist. They are skipped when no Chromium is installed. | `pptx-export.test.ts:112-117` |

---

## R1 — Measure first: size breakdown and budget

**Decision**: Add `server/pptx/size.cjs` with `sizeReport(buffer)`. It returns the bytes in
the file per category:

- master or frame pictures;
- slide backgrounds and art;
- entrance layers;
- demo segments;
- finished-state pictures;
- SVG;
- video;
- embedded deck data;
- XML.

Categories come from part paths and picture names. Every export writes one structured log
line, `pptx_exported`, with mode, slide count, total bytes, the per-category bytes and the
duration. Content is never logged (Constitution VI).

A small CLI form, `node server/pptx/size.cjs <file.pptx>`, runs the same function. Before any
other change, it is used to record today's exports of the brake-disc deck (14 slides) and the
Crosslync deck (58 slides) in this file's appendix. That record is the SC-001 baseline.

The automated budget test uses a synthetic fixture deck exported in both modes. It asserts
that the Editable file is ≤ 1/3 of the Pixel-exact file. This is stricter than SC-001,
because Pixel-exact also gets R12–R14.

**Rationale**: The order of the savings below is an estimate until it is measured. The
reference decks live in the user's local database and can't be committed. The fixture keeps
the budget in CI.

**Alternatives**: committing the reference .pptx files (company content, large); trusting
estimates (no way to verify SC-001).

---

## R2 — One capture pipeline, two modes

**Decision**: `exportPptx({ html, title, mode })`, where `mode` is `"editable"` (the default
when missing) or `"pixel"`. The capture loop, slide selection, progress, cancellation,
videos, notes and transitions are shared.

- **Pixel-exact** runs today's capture unchanged (2×, JPEG 92, full-slide background). It
  gains R12 (media stored once), R13 (embedded deck without duplicate images) and R14 (zip
  compression). None of these changes a pixel.
- **Editable** adds the steps in R3–R11 and R15–R16.

**Rationale**: FR-002 requires that Pixel-exact keeps its look. Sharing the loop keeps one
place for demo slides and videos.

**Alternatives**: a separate exporter for Editable (would duplicate the demo-timeline and
video work).

---

## R3 — Finding the text on a slide

**Decision**: A new in-page function, `collectText`, runs after the slide has settled and
after `collectEntrances` has tagged the layers.

1. **Find text nodes.** Walk the text nodes of the active slide and skip blank ones.
2. **Group them into blocks.** A text node belongs to its nearest ancestor whose computed
   `display` is not `inline` or `contents`. So block, flex or grid items, list items, table
   cells, `inline-block` / `inline-grid` / `inline-flex` (chips, the kicker's number pill) are
   each a block. Within a block:
   - text nodes in order become **runs**;
   - `<br>` and nested block boundaries split **paragraphs**;
   - `li` items become paragraphs with a bullet (R5).
3. **Exclude a block, keeping it in the picture,** when any of these is true. Each exclusion
   is counted for the export summary (R17), with its reason:
   - it is inside `<svg>` (handled by R16 in P2);
   - it is inside a demo unit (`[data-ipx-layer^="u"]`);
   - it is inside a kept original slide;
   - it or an ancestor has `filter`, `mask`, `clip-path`, `mix-blend-mode`, or a transform
     other than translate or scale;
   - its text has `text-shadow`, glow or blur;
   - its text contains pictographic characters (emoji);
   - its final opacity is below 0.05;
   - it is **covered**: `document.elementsFromPoint` at the centre of each line box finds,
     above the block, an element that is neither the block, inside it, nor an ancestor of it.
4. **Record the block.** For each block that remains:
   - its content box in stage px (border box minus padding and border);
   - its `text-align`, `direction` and `writing-mode` (only horizontal-tb is exported);
   - its line count, from the distinct line tops of `Range.getClientRects()`;
   - its z-index rank, from document order plus stacking contexts, which is enough for
     slide markup;
   - the entrance layer it belongs to (the nearest `[data-ipx-layer]` ancestor);
   - each run's style:
     - text and font role (display, body or mono, R7);
     - size in px, weight, italic, colour (rgba) or gradient (R5);
     - letter-spacing in px, `text-transform`, underline or strike;
     - line-height in px.
5. **Tag the element** `data-ipx-text="<n>"` so that R4 can hide it.

**Rationale**: Blocks are what people edit: a heading, a paragraph, a label. A text box per
line would break editing. The exclusions keep the output faithful: wherever a text box would
look different, the text stays a picture, and the summary reports it.

**Alternatives**:
- One text box per text node (fragments a sentence that has a bold word);
- reading the slide HTML on the server (no layout, positions or computed styles);
- OCR of the screenshot (inaccurate, loses structure).

---

## R4 — Pictures without the exported text

**Decision**: Add a capture-only class, `html.ipx-notext`. It applies only to elements
tagged by R3, and to their descendants outside excluded sub-blocks:

```css
[data-ipx-text] { color:transparent!important; -webkit-text-fill-color:transparent!important;
  text-shadow:none!important; text-decoration-color:transparent!important; caret-color:transparent }
[data-ipx-text] .grad, [data-ipx-text].grad, .metric-value[data-ipx-text]  /* background-clip:text */
  { background:none!important }
[data-ipx-bullet]::before, [data-ipx-bullet]::marker { visibility:hidden!important }  /* R5 bullets */
```

Everything else is unchanged: the element's box, background, border and pseudo-elements, and
any sub-block that stays a picture. Every Editable screenshot (art, layers, finished-state
region) is taken with `ipx-notext` on. Demo units are never tagged (R9), so their pictures
keep their text.

**Rationale**: This is FR-009. Making the text transparent keeps the layout byte-identical,
so the boxes measured in R3 match the picture. Removing the text would reflow it.

**Alternatives**: `visibility:hidden` on text elements (would hide their backgrounds and
borders too); cutting text out of the screenshot (impossible to do cleanly).

---

## R5 — Writing text boxes: own DrawingML, not pptxgenjs `addText`

**Decision**: A new pure module, `server/pptx/drawingml.cjs`, writes the `<p:sp>` XML for
text boxes (and shapes, R15). pptxgenjs keeps making the package, pictures, media, notes and
masters. A post-processing step, `insertNative`, puts the native elements into each slide's
`<p:spTree>` in z-order (R8).

`addText` is not used because the export needs:
- gradient fill on a run;
- `cap="all"` instead of upper-cased text;
- exact line spacing (`spcPts`) and per-paragraph spacing;
- bullets coloured separately from the text;
- `noAutofit`;
- control of shape ids for the timing XML;
- insertion between pictures.

pptxgenjs supports only some of these, and patching its output by markers would be more
fragile than writing about 150 lines of tested XML.

Mapping, with the stage at 1600 px = 10 in = 9 144 000 EMU, so 1 px = 5715 EMU and 1 px =
0.45 pt:

| CSS | DrawingML |
|-----|-----------|
| content box | `a:off` / `a:ext` (EMU), `bodyPr lIns=tIns=rIns=bIns=0 wrap="square" anchor="t"` + `<a:noAutofit/>` |
| font-size px | `sz` = round(px × 0.45 × 100) |
| weight ≥ 600 / italic | `b="1"` / `i="1"` |
| colour rgba | `<a:solidFill><a:srgbClr val><a:alpha val/></a:srgbClr></a:solidFill>` |
| `linear-gradient(angle, stops)` on the run (`.grad`, `.metric-value`) | `<a:gradFill rotWithShape="1"><a:gsLst>…</a:gsLst><a:lin ang scaled="0"/></a:gradFill>`. CSS 90deg (to right) = `ang` 0, so `ang` = ((cssDeg − 90) mod 360) × 60000. A colour or gradient that can't be parsed (for example `color(display-p3 …)`) falls back to the first stop, or to the computed `color`. |
| letter-spacing px | `spc` = round(px × 0.45 × 100) |
| text-transform uppercase | `cap="all"` (the text keeps its original case) |
| underline / line-through | `u="sng"` / `strike="sngStrike"` |
| line-height px | `<a:lnSpc><a:spcPts val=round(px × 0.45 × 100)/></a:lnSpc>` (exact) |
| margin between paragraphs and li | `<a:spcBef><a:spcPts/>` |
| text-align left/center/right/justify | `algn="l"/"ctr"/"r"/"just"` |
| `.list li` (accent dot) / `.checks li` (✓) / `ul,ol` with list-style | `<a:buFont/><a:buChar char="•"/"✓"/>` or `<a:buAutoNum type="arabicPeriod"/>`, `<a:buClr>` from the marker's computed colour, `marL`/`indent` from the li padding |
| font family | `<a:latin typeface>` + `<a:ea>` / `<a:cs>` from R7 |

Shapes get the name `Text: <first 40 chars>`, so the Selection Pane is readable. Shape ids
start at 1000 on every slide, which can't collide with pptxgenjs' small ids.

**Rationale**: Full control over everything FR-005 and FR-006 list. The output is
deterministic and unit-testable as strings, like `slideTimingXml` today.

**Alternatives**: pptxgenjs `addText` plus regex patches (fragile across pptxgenjs versions);
writing the whole package ourselves (pptxgenjs' media, notes, masters and video handling
works well already).

---

## R6 — Placement and line breaks

**Decision**:
- **Width slack.** Each box is widened to `w × 1.06 + 4 px`, growing away from the
  alignment edge: to the right for left-aligned text, both sides for centred text, to the
  left for right-aligned text. It is clamped to the stage.
- **`wrap="none"`, only for short labels and headings.** A block gets `wrap="none"` only
  when both are true:
  - it fitted on one line in the browser;
  - it is a heading or a short label: `h1`–`h3`, `.title`, `.h2`, `.h3`, `.statement`,
    `.kicker` and its number, `.chip`, `.metric-value`, `.metric-label`.

  This keeps those from breaking in PowerPoint because of a sub-pixel difference.
  Paragraphs, list items, card text and table cells always wrap, even when they fit on one
  line, so text typed into them in PowerPoint reflows inside the box. TextBlock carries
  this as `noWrap` (data-model).
- **Height.** The box is the measured height. It never autofits (FR-008).
- **Vertical position.** With exact line spacing, PowerPoint puts about 80% of the line pitch
  above the baseline. CSS centres the glyphs in the line box (half-leading). A per-font
  offset makes up the difference:
  `dy = (lineHeight − (ascent + descent)) / 2 − (0.8 × lineHeight − ascent)`.
  Ascent and descent are read in the page from `canvas.measureText('Hg')`
  `fontBoundingBoxAscent` / `fontBoundingBoxDescent`, for the exact font and size. A
  calibration fixture (one slide per built-in template font) is checked once in LibreOffice
  (R19) and in PowerPoint during implementation, and the 0.8 factor is adjusted if needed.
- **No forced line breaks.** Paragraphs wrap naturally in PowerPoint, so editing reflows as
  people expect. Headings that use `text-wrap: balance` may break at a different word in
  PowerPoint. The line count stays the same, which is what SC-003 measures.

**Calibration (T025, 2026-11-18, LibreOffice 26.8 via `scripts/pptx-fidelity.mjs`)**:

| Deck | Editable text (SC-002) | Same line count (SC-003) | First-baseline offset |
|------|------------------------|--------------------------|-----------------------|
| fixture (9 slides) | 84.8%, by design: slide 4 holds the excluded texts | 100% of 29 blocks | median 0.8 px (3.0% of line height) |
| GP PLM Leadership Forum (18 slides, built-in Capgemini template) | 96.8% | 96.0% of 301 blocks | median 0.8 px (3.2%) |
| brake-disc (14 slides, Brand panel font Ubuntu) | 92.8% | 91.3% of 195 blocks | median 0.8 px (3.2%) |

- **Baseline factor.** The 0.8 factor and the 1.06 + 4 px slack are kept: baselines land within
  about 1 px of the browser's.
- **brake-disc line breaks.** The missed line counts on brake-disc come from its font. Ubuntu is
  not installed on this machine, so LibreOffice substitutes a wider face, while the browser drew
  the Ubuntu web font. SC-003 assumes the template's fonts are installed. The export summary
  warns about exactly this case.
- **brake-disc slide 5** sits below the stage in today's export as well (a layout problem on
  that slide), so its texts are not found in the PDF in either mode.
- **What stays a picture.** On brake-disc, the remaining 7% of picture text is mostly SVG
  labels. US3 makes those editable through "Convert to Shape".
- **Still to check.** PowerPoint's own rendering is confirmed in the quickstart walkthrough
  (T053).

**Rationale**: Fonts are the main risk named in the spec. In most decks the browser already
renders the template's font, or a metric-compatible substitute (R7). The slack absorbs
rounding and kerning differences.

**Alternatives**:
- Hard line breaks at the browser's wrap points (exact lines, but editing a paragraph
  becomes painful);
- autofit "shrink on overflow" (FR-008 forbids it, and it shrinks unpredictably).

---

## R7 — Which font name goes into the file

**Decision**: `server/pptx/fonts.cjs`, `exportFonts({ doc, tokens, templateLook })`, returns
`{ display, body, mono, notes[] }`.

1. **Parse the deck data.** The server parses the `ipx-data` JSON of the HTML it receives:
   `doc.templateId`, `doc.templateVersion`, `doc.look`, `doc.brand`.
2. **Brand panel font.** When `doc.brand.font` is set, that font is used for every role. It
   is the person's explicit choice for this deck. Brand panel fonts are mostly Office
   fonts: Arial, Calibri, Georgia.
3. **Uploaded templates.** For a template from 005, the server reads that template
   version's look from the store and takes `substitutes[role]`, the original PowerPoint
   name, or else the first family of `fonts[role]`. So a Capgemini deck shows in the
   template's real font in PowerPoint, even though the browser drew a web substitute.
4. **Built-in templates.** The first family of the CSS tokens (`--font-display` etc.), read
   in the page.
5. **Fallback.** When none of these resolves, **Arial** is used for display and body, and
   **Consolas** for mono. Both ship with Office on Windows and macOS.
6. **Metric-compatible pairs.** A known table lists pairs where line breaks match: Arimo ↔
   Arial, Tinos ↔ Times New Roman, Cousine ↔ Courier New, Carlito ↔ Calibri, Caladea ↔
   Cambria, Liberation ↔ the same. When the name written differs from the font the browser
   drew and the pair is not in that table, R6's slack becomes 10% and a "line breaks may
   differ" note goes into the summary.
7. **Non-Office fonts.** When the font written is a web font that Office does not include
   (Inter, Archivo, JetBrains Mono), the summary says that PowerPoint will substitute it
   unless it is installed (R17).

Each run's role comes from its computed `font-family`: it matches the display, body or mono
token stack. Anything else counts as body.

**Rationale**: This follows the user's decision "always the template's fonts" (clarify
2026-11-18). Sending the original name of an uploaded template gives the most faithful
result for company templates. The Brand panel font winning, and built-in web fonts
being written as they are, were confirmed by the user on 2026-11-18 (analysis I1 and A1;
spec Clarifications).

**Alternatives**: the web font names that the browser drew (Arimo rather than Arial: wrong
in PowerPoint); embedding fonts (out of scope).

---

## R8 — Z-order and animations of native elements

**Decision**: Each slide's elements are ordered as follows. Each step sits above the
previous one.

1. **Master.** The frame (R10).
2. **Slide art.** Static pictures (R11), then static native shapes (R15) and SVG (R16), then
   static text boxes.
3. **Entrance layers**, in document order (parents before children). Each layer is its
   picture, then its native shapes and SVG, then its text boxes.
4. **Demo segments**, then the finished-state picture (R9), then videos.

pptxgenjs adds the pictures in that order, with names that carry their rank
(`ipx-z:<rank>`). `insertNative` puts each native element right after the picture of the
same layer, then renames the pictures to readable names (`Background`, `Reveal 3`, …).

`slideSteps` / `slideTimingXml` take, per entrance layer, the list of shape ids: the picture
plus its text, shapes and SVG. Every id gets the same effect, delay and duration, with
`nodeType="withEffect"` after the first. The existing timing tests are extended.

A layer that only contained text produces no picture. Its text boxes carry the entrance on
their own.

**Rationale**: FR-011 and FR-014. Giving the same effect to each shape is how PowerPoint
itself animates a selection. It works without groups, which pptxgenjs can't write.

**Alternatives**: wrapping each layer in a `<p:grpSp>` (possible, but grouped text is
awkward to edit and to animate per item later).

---

## R9 — Scripted demo slides in Editable mode

**Decision**:
- **Demo units.** Units (`data-ipx-layer="u…"`) are captured exactly as today, with their
  text inside the picture. `collectText` skips them.
- **Static text.** All other text follows R3–R8 and sits above the demo pictures.
- **Finished-state picture.** It is no longer a full-slide JPEG. It covers the **union box
  of all demo units, plus their padding**, and is captured at the end of the demo with
  `ipx-notext`, the frame visible, and JPEG quality 82. It is opaque, so in normal view it
  hides the stack of demo pictures under it as today. Static text boxes sit above it, so
  they stay editable and visible.

**Rationale**: FR-012. Today the finished-state picture covers the whole slide, so it would
bury the editable text. Limiting it to the demo area also makes it much smaller (US2).

**Alternatives**: dropping the finished-state picture (normal view and print would show
every demo picture at once, the problem it was added for).

---

## R10 — The shared frame in the slide master; per-slide chrome

**Decision**:
- **Capture the frame once.** When the first browser opens the deck, a `captureFrame` step
  takes one JPEG of the stage with:
  - the slides hidden;
  - the rail's per-slide parts and `.ipx-where` hidden;
  - the ambient animations frozen at `currentTime = 0`.

  It includes the background, the ambient glows, the grid, and the brand and logo of the top
  bar.
- **Master "StoryMotion".** pptxgenjs `defineSlideMaster({ title: "StoryMotion",
  background: { data } })` holds that picture once.
- **Master "Original".** A second master with a black background is used by kept original
  slides (007). Each kept slide carries its original picture **as the original asset's
  bytes**, contained in the slide like `.ipx-original-img`. Nothing is screenshotted, and
  the bytes are shared with the embedded deck (R13).
- **Per-slide chrome.**
  - The chapter label (`.ipx-where`) and the rail's chapter names and count become small
    native text boxes, via R3 with the chrome included.
  - The progress bar becomes a native rectangle in P2. In P1 it stays part of the slide art.
- **Slide art.** The art of each slide is captured with the frame hidden and the background
  transparent (`html.ipx-noframe`), so it carries only what the slide itself draws.

**Rationale**: FR-016. The frame is the largest repeated picture, a full 1920×1080 image per
slide today. A frame that changes per slide (the drift) has to be frozen for the master;
nobody can see the drift's phase on a still slide.

**Alternatives**: a full-slide background per slide at lower quality (keeps N copies); the
frame drawn with native shapes (soft glows and masked grid don't map to shapes).

**Note**: Glass cards (`backdrop-filter: blur`) are captured over a transparent background,
so they show as their tint over the master, without the blur behind them. Today's Pixel-exact
export already loses that blur (STATUS.md). These cards count as "effect not kept" (R17).

---

## R11 — Picture resolution, regions and encoding

**Decision**:
- **Resolution.** Editable pages use `deviceScaleFactor: 1.2`, giving 1920×1080. Pixel-exact
  keeps 2.
- **Slide art is cut into regions, not taken as one full-slide picture.** In the page, the
  bounding boxes of the visible art elements are gathered (elements with a background,
  border, shadow, image, SVG, or a pseudo-element with content, outside the layers) and
  merged when they overlap or are within 24 px. Each region is captured as a clip.
- **Formats.**
  - Art and layers over transparency are **PNG** (Chrome's encoder).
  - Regions with no transparency are **JPEG quality 82**. These are the finished-state
    region (R9), which is captured with the frame visible and so is always opaque, and any
    art region that meets all of these:
    - the region's box lies entirely inside the box of a single element whose computed
      `background-color` alpha is 1;
    - that element has `border-radius` 0;
    - that element has `opacity` 1;
    - nothing in that element's ancestors makes it semi-transparent (every ancestor's
      opacity is 1).

    All other regions are PNG. The test is done in the page with the element boxes. Pixels
    are never inspected.
- **Original pictures.** `<img data-ipx-asset>` in a `.shot` becomes a native **picture of
  the asset's own bytes**, cropped with `a:srcRect` for `object-fit: cover`. It is not
  screenshotted. People can then use "Change Picture", and the bytes are shared with the
  embedded deck (R13).
- **Encoding.** Encoding is done by the browser. There is no new image library
  (Constitution IV).

**Rationale**: FR-018. With the text in text boxes and the frame in the master, slide art is
mostly separate cards. Region clips make the transparent area that has to be stored much
smaller. PNG of flat semi-transparent fills compresses very well.

**Alternatives**:
- `sharp` or pngquant for palette PNGs (a new native dependency, Constitution IV; revisit
  only if R1 shows PNG layers still dominate);
- WebP (older PowerPoint versions can't show it);
- canvas re-encoding in the page (no gain over Chrome's encoder for PNG).

---

## R12 — Each picture stored once

**Decision**: A post-processing step, `dedupeMedia(zip)`:
1. Hash every `ppt/media/*` part (SHA-256).
2. Keep the first part of each hash.
3. Rewrite every `Target` in `ppt/slides/_rels`, `ppt/slideMasters/_rels`,
   `ppt/slideLayouts/_rels` and `ppt/notesSlides/_rels`.
4. Delete the duplicates.

This applies to both modes.

**Rationale**: FR-015. pptxgenjs writes one media part per `addImage` call, even for
identical data. Examples are logos, a picture repeated across slides, and covers.

---

## R13 — Embedded deck data without duplicate images

**Decision**: `embedDeck(zip, html)` moves every `data:` URL of at least 4 KB in the
embedded HTML into a binary part:

- **Where they come from**: `ipx-data` assets, kept-slide pictures, and `<video src>` in
  slide markup.
- **Where they go**: the part already in `ppt/media` when the bytes are the same (hash from
  R12, for example an original picture placed by R11, or an embedded video). Otherwise a
  new part, `storymotion/media/<sha256-prefix>.<ext>`.
- **How the HTML points to them**: the HTML holds `ipx-part:rIdN`. The relationships live
  in `storymotion/_rels/deck.html.rels`, with type
  `https://storymotion.app/relationships/deck-media`.

`readEmbeddedDeck` follows those relationships and puts the data URLs back, so the client and
`importHtml.ts` are unchanged. A reference whose part is missing, for example because the
picture was deleted in PowerPoint and the file saved, is dropped. The asset then has no
`src`, so the slide shows the existing dashed empty figure (FR-019). Files from before this
feature have no `.rels` and are read exactly as today.

This applies to both modes.

**Rationale**: FR-017. Base64 adds a third to the size and doesn't deflate. Pictures and
videos were stored twice.

**Risk, checked in the quickstart**: PowerPoint can rename media parts when it saves. OPC
requires it to update every relationship that targets them, our custom one included. The
quickstart saves an export in PowerPoint and re-opens it in StoryMotion. If PowerPoint
drops the custom relationships, the fallback is to keep our own copy under
`storymotion/media/` without sharing; this is decided during implementation by that check.

**Checked 2026-11-20 (T053)**: PowerPoint (Microsoft 365, Windows) keeps the custom
relationships. Two Editable exports were saved with Save As in PowerPoint: "Key Pain Point"
(5 `deck-media` relationships) and "GP PLM Leadership Forum" (24 relationships, 16 of them
shared with slide pictures in `ppt/media/`). After the save, every relationship and part
was still there, and `readEmbeddedDeck` returned exactly the same deck HTML as from the
original file, with no empty references. **Decision: keep the shared parts. The fallback
is not needed.**

---

## R14 — Zip compression

**Decision**: Call `pptx.write({ outputType: "nodebuffer", compression: true })`. The
adm-zip steps already deflate what they touch. This applies to both modes.

**Rationale**: It is free. XML and the embedded HTML shrink about 5–10×. Pictures don't
change.

---

## R15 — Native shapes (P2)

**Decision**: An in-page function, `collectShapes`, finds elements outside demo units and
SVG that meet all of these:
- a solid background colour, or a single `linear-gradient` background (no `url()`, radial
  or conic);
- a uniform `border-radius` (or none);
- a uniform solid border (or none);
- at most one outer `box-shadow` without spread;
- no `backdrop-filter`, `filter`, `mask`, `clip-path` or `mix-blend-mode`;
- no transform other than translate or scale.

Each such element is written by `drawingml.cjs` as:
- `prstGeom roundRect`, with `adj` = radius / min(w, h) × 100000;
- `solidFill` or `gradFill` (alpha kept);
- `a:ln` for the border;
- `outerShdw` (blurRad, dist and dir from x/y, colour and alpha) for the shadow.

A 1–2 px tall or wide element (`.divider`) becomes a line. Each shape is placed under its
text in z-order (R8) and takes its layer's entrance. During capture, `html.ipx-noshape`
removes only the element's own background, border and shadow from the pictures. Children
and pseudo-elements stay.

Elements that don't qualify stay in the art. The ones with blur, masks or blend modes count
for R17 (FR-022).

---

## R16 — SVG illustrations (P2)

**Decision**: Each inline `<svg>` on the slide becomes an SVG picture:

1. **Serialize.** The SVG is serialized in the page after settling. The computed
   presentation properties of every node are inlined, because the slide's scoped CSS and
   variables don't travel: fill, stroke, stroke-width, stroke-dasharray and dashoffset at
   their final value, opacity, font family, size and weight, text-anchor, transform.
   `<image data-ipx-asset>` hrefs are resolved to data URLs.
2. **PNG fallback.** The browser takes a screenshot of the isolated SVG at 1.2×. pptxgenjs
   places it as a normal PNG picture. `svgPictures(zip)` then adds the `.svg` part, its
   relationship, and the `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">
   <asvg:svgBlip r:embed/>` extension, the structure PowerPoint itself writes.
3. **Animated strokes.** An SVG whose children are entrance layers (strokes drawing in,
   nodes popping in) is split: each animated child becomes its own SVG picture, with the
   same viewBox cropped to its box and the other children removed. Its wipe or fade is kept
   (FR-024). The static rest is one SVG.
4. **Too large.** An SVG over 2 MB once serialized, for example one embedding big pictures,
   stays a picture.

**Rationale**: FR-023. Vector pictures are tiny, sharp at any zoom, and PowerPoint's "Convert
to Shape" turns them into shapes, with their `<text>` as editable text.

**Alternatives**: converting SVG paths to native `custGeom` ourselves (large and fragile:
arcs, markers, gradients, text); keeping SVG as PNG (not editable, larger).

---

## R17 — Export summary

**Decision**: Capture collects notes per slide:
`{ kind: "font" | "font-metrics" | "picture-text" | "effect", detail, slide }`.
`buildReport(notes)` (pure) groups them into:

- `fontsReplaced`: `[{ role, from, to }]`, plus "PowerPoint will substitute X unless
  installed" notes (R7);
- `keptAsPicture`: `[{ reason, count, slides[] }]`, where the reason is one of `covered`,
  `effect`, `emoji`, `in-illustration` (P1 only) or `blur`;
- `lineBreaksMayDiffer`: boolean.

The report travels in the final stream event (contract). The progress card shows it under
"✓ PowerPoint downloaded" and stays open until it is closed when there is something to say.
Otherwise it disappears after 4 s as today.

---

## R18 — Recording mode and size

**Decision**: **Migration 5** adds two nullable columns to `activity_calls`:
- `export_mode TEXT CHECK (export_mode IN ('editable','pixel'))`;
- `file_bytes INTEGER CHECK (file_bytes >= 0)`.

`ALTER TABLE … ADD COLUMN` keeps the rows and the append-only triggers.

The tracker's `done(outcome, extra)` writes them for `kind = 'export'`. Other kinds and
older rows stay NULL. Admin statistics are unchanged. A later report can use the columns.

The migration is tested: old rows kept, new rows written, CHECK enforced (Constitution V).
The hosted-storage feature has to carry the two columns; this is noted in ROADMAP.

**Rationale**: FR-026. These are the only numbers that show whether Editable is adopted and
whether files really got smaller.

**Alternatives**: the log line only (not visible to admins); a JSON `detail` column (looser
than the existing schema style).

---

## R19 — Checking fidelity automatically

**Decision**: A development script, `scripts/pptx-fidelity.mjs` (not part of `npm test`):

1. Export a deck in Editable mode.
2. Convert the .pptx to PDF with the LibreOffice renderer from 007
   (`server/slide-render/`).
3. Read text positions per page with pdf.js.
4. Compare them with the blocks `collectText` measured: line count per block, and the
   left/top offset in px.

It prints SC-002 and SC-003 figures (share of blocks with the same line count, the worst
offsets) and is used for R6's calibration. PowerPoint's own rendering stays the final check
(quickstart). LibreOffice wraps text a little differently.

**Rationale**: SC-003 needs a measurement that doesn't depend on someone's eyes. The tools
are already installed for 007.

---

## Appendix — baseline sizes (T006, measured 2026-11-18)

These are today's exports (the Pixel-exact code path, unchanged), made from the local data
with a read-only export script on this machine. `size.cjs` gives compressed bytes per
category. The 58-slide Crosslync deck is not in the saved presentations; it predates
002-workspace. The newest large saved deck, "GP PLM Leadership Forum" (18 slides,
Capgemini template, many original pictures), stands in for it.

| Deck | Slides | Today's file | Export time | Backgrounds | Layers | Demo segments | Finished | Embedded deck | XML |
|------|--------|--------------|-------------|-------------|--------|---------------|----------|---------------|-----|
| brake-disc | 14 | 4 661 371 B (4.7 MB) | 46.1 s | 1 009 639 (21.7%) | 3 435 161 (73.7%) | 0 | 0 | 35 464 (0.8%) | 140 751 (3.0%) |
| GP PLM Leadership Forum | 18 | 67 518 504 B (67.5 MB) | 72.8 s | 2 320 540 (3.4%) | 56 114 515 (83.1%) | 1 040 565 (1.5%) | 3 339 805 (4.9%) | 4 508 354 (6.7%) | 155 659 (0.2%) |

**What this changes in the plan:**
- **Entrance layers dominate**, not backgrounds: 74–83% of the bytes. They are 2× PNGs, and
  in the GP PLM deck many contain photos that animate in. R11's rules therefore apply to
  **layers as well as slide art**:
  - a layer whose element is an original picture (`img[data-ipx-asset]`) is placed as the
    asset's own bytes, keeping its entrance;
  - a layer that is fully opaque by R11's rule is stored as JPEG quality 82.

  T034 and T035 cover layers too.
- **The embedded deck is 4.5 MB** of base64 pictures in the GP PLM deck. R13 removes it.
- **XML is small** once adm-zip has deflated the slides. R14 matters little.
- **Export time** on this machine (46 s for brake-disc) is higher than the 22 s noted in
  STATUS.md, because the machine was loaded during the run. SC-005 compares against these
  figures, measured the same way.

### After US2 (T037, measured 2026-11-18, same machine and method)

| Deck | Mode | File | vs baseline | Export time | Main parts |
|------|------|------|-------------|-------------|------------|
| brake-disc | Editable | 766 862 B (0.77 MB) | **6.1× smaller** | 26.1 s (baseline 46.1 s) | layers 337 KB, art 194 KB, XML 146 KB, frame 25 KB (once) |
| brake-disc | Pixel-exact | 4 628 396 B | −0.7% (not larger) | 25.6 s | unchanged pictures; zip compression and dedupe only |
| GP PLM Leadership Forum | Editable | 11 420 193 B (11.4 MB) | **5.9× smaller** | 44–66 s (baseline 72.8 s; the machine was under varying load) | layers 6.1 MB, native pictures 3.7 MB, embedded deck 0.8 MB (was 4.5 MB) |
| GP PLM Leadership Forum | Pixel-exact | 67 047 906 B | −0.7% (not larger) | 59.0 s | unchanged pictures |

**What the measurements changed in the plan:**
- **Inline pictures.** GP PLM has no deck assets: its photos are inline `<img src="data:…">` in
  imported HTML. Native pictures (R11) cover any PNG, JPEG or GIF data-URL image, not only
  `data-ipx-asset`. The embedded deck then shares those bytes (R13), which took it from 4.5 MB
  to 0.8 MB.
- **Opaque layers.** The heaviest pictures were full-slide entrance layers drawn with CSS
  backgrounds (photos fading in), at 0.7–2.6 MB each as PNG. Geometry cannot tell that they are
  opaque. So every PNG of 50 KB or more is now decoded in the page (canvas), and when no pixel
  is transparent it is re-encoded there as JPEG 82. That cut the layers from 19 MB to 6 MB. There
  is still no image library on the server (Constitution IV).
- **List markers.** Custom list markers drawn with `li::before` become native bullets (their
  glyph, or "•" in the marker's colour) and are hidden from the pictures. Otherwise they drift
  away from their text when PowerPoint wraps lines differently.
- **Frame CSS.** The frame capture must hide every descendant of the slides, top bar and rail,
  because `.ipx-slide.is-active` sets `visibility: visible` itself. Hiding only the containers
  left a ghost of the first slide in the master picture.
