# Research: Keep original slides on import

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Date**: 2026-11-17

## R1: Drawing PowerPoint slides as pictures

**Decision**: The server converts the uploaded .pptx to a PDF with LibreOffice (`soffice
--headless --convert-to pdf`). The browser then draws that PDF's pages with pdf.js, which it
already uses for PDF imports. Previews and kept-slide pictures come from that PDF, so
PowerPoint and PDF imports share one picture path.

**Rationale**:
- Clarify session Q1 chose a converter on our own server; the file never leaves StoryMotion.
- LibreOffice turns PowerPoint into PDF very faithfully (masters, charts, tables, SmartArt as
  drawn shapes). Drawing PDF pages in the browser is already built and tested
  (`app/storymotion/rich/pdfSource.ts`).
- Converting straight to images (`--convert-to png`) gives only the first slide. A PDF gives
  every slide in one pass.
- The server needs no image library, because the drawing happens in the browser (Constitution
  IV).

**Alternatives considered**:
- Microsoft 365 / Graph conversion: exact, but needs Entra sign-in (not built) and sends files
  to Microsoft. Rejected in clarify.
- An extra "Save as PDF" upload by the person: rejected in clarify (extra step).
- Our own slide XML → HTML renderer: rejected in 005 R3 (large and fragile), and still true.
- Drawing the PDF pages on the server (pdf.js on Node needs a canvas package; or Chrome via
  puppeteer-core): workable, but it adds work the browser already does.

**Constitution IV deviation**: LibreOffice is a large native program, not an npm package. It
is not bundled; it is an optional system tool found by configuration, like Chrome / Edge for
export today (`STORYMOTION_BROWSER`). Recorded in the plan's Complexity Tracking.

## R2: The renderer boundary

**Decision**: A new module, `server/slide-render/`, offers
`createSlideRenderer(config) → { available(): boolean, toPdf(buffer, { signal }) → Promise<Buffer> }`.
Two implementations are chosen by configuration:
- `libreoffice`: the binary comes from `STORYMOTION_SOFFICE`, or is auto-detected (Windows:
  `C:\Program Files\LibreOffice\program\soffice.exe`; Linux: `soffice` / `libreoffice` on
  PATH).
- `none`: `available()` is false and `toPdf` throws `RenderUnavailable`.

Feature code depends only on this interface (Constitution II). Tests inject a fake renderer.

**How a conversion runs**:
- The file goes to a new temp folder (`os.tmpdir()/storymotion-render-<uuid>/in.pptx`).
- Each conversion gets its own LibreOffice profile in that folder
  (`-env:UserInstallation=file:///…/profile`). This allows parallel conversions and leaves no
  shared state behind.
- The profile is prepared before the first run with `registrymodifications.xcu` settings:
  macro security "very high", no update checks, and no loading of linked or remote content
  (`BlockUntrustedRefererLinks`, no external graphics links). The PDF export keeps the defaults:
  hidden slides are not exported, and notes pages are not exported.
- Limits: 180 s timeout; the process is killed on timeout or when the browser goes away;
  at most 2 conversions at once (more wait in a queue); the folder is always deleted
  (`finally`).
- Input limits: the file is the same .pptx the import already accepts. The conversion stops if
  the PDF has more pages than `MAX_PDF_SLIDES` (80), the same cap as PDF slide decks.

**Alternatives considered**: one long-running LibreOffice listener (`unoserver`) is faster when
warm, but adds a daemon and a Python dependency. Not worth it at our volume, so a cold start
per conversion (a few seconds) is accepted.

## R3: Matching PDF pages to PowerPoint slides

**Decision**: The import reads slides in presentation order and skips hidden ones
(`server/rich-deck.cjs`, `show="0"` filter). LibreOffice's PDF export also skips hidden slides
by default. Page *k* is therefore the *k*-th visible slide, and the picker numbers are those
positions (1…n). The spec's "source file's own number" is the visible-slide position. A gap
for a hidden slide needs its file number, so the outline also returns `label` (position
in the file, counting hidden ones) for display only.

**Safety check**: if the PDF's page count is not the number of visible slides, pictures cannot
be matched. Keeping is then turned off for every slide ("previews not available": the edge
case in the spec), and the import works as today.

## R4: Getting the picker its data (PowerPoint)

**Decision**: One streamed request, `POST /api/rich/pptx-outline` (NDJSON, like
`/api/rich/generate`):
1. an `outline` event first: the visible slides' numbers and titles, read with the existing
   `extractPptx` (fast, no AI);
2. then a `pdf` event (the converted PDF, base64), or `unavailable` (no renderer, failed,
   timeout, page-count mismatch).

The picker shows numbers and titles at once, so people can tick and start (FR-005). The
previews fill in when the PDF has arrived and the browser has drawn it. It is one upload of
the file, not two.

**Generation**: the .pptx is still uploaded to `/api/rich/generate` as today. The
browser keeps the file, so a second upload is needed; it goes over the same connection and is
acceptable locally. Hosting can later add a short-lived server cache keyed by SHA-256 (out of
scope).

## R5: Getting the picker its data (PDF)

**Decision**: The PDF is read in the browser when the file is chosen, not when generation
starts. `readPdf` (text blocks, page render, pictures) now runs before the picker. Its result
is kept on the request and reused by generation, so the file is not read twice. A PDF read as
a *document* (mostly portrait pages) shows no slide list (out of scope), and the dialog
behaves as today.

## R6: What the AI receives (clarify Q2: nothing of a kept slide)

**Decision**:
- **PDF**: the browser sends only the ticked pages in `pdf.pages`, with their own numbers.
  Kept pages never reach the server at all.
- **PowerPoint**: the whole file must still reach the server (it is one file). The request
  carries `rebuild: [n…]`, the visible-slide positions to rebuild. The server filters the
  extracted slides with a pure function, `pickSlides(slides, rebuild)`, before any prompt,
  outline or picture tracing. Kept slides are dropped before planning.
- **Deck title**: today it comes from the first slide. When slide 1 is kept, the request sets
  `titleFromFile: true` and the plan title is `""`. The browser already falls back to the file
  name for an untitled deck.
- **Later AI calls from the editor**:
  - "Retry slide" sends `outline` and `index` today (`generateRichSlide`). These are built
    with `aiOutline(deck)`, which leaves out kept slides.
  - "All slides" chat edits filter targets with `!slide.original`.
  - Single-slide AI edits, redraw and text editing are not offered on a kept slide.
- **Server double check**: `/api/rich/slide` and `/api/rich/edit-slide` have no way to know
  about kept slides. The guard is in the browser and covered by client tests. This is
  acceptable because the person sending the request owns the deck. The rule protects the
  person's own choice; it is not a permission boundary.

## R7: Kept-slide pictures

**Decision**:
- A kept slide's picture is the PDF page drawn 2400 px wide as a JPEG (quality 0.85), in the
  browser at build time. This is sharper than the 1600 px preview, for full-screen presenting
  on 1440p screens and readable small print (SC-005).
- About 300–700 KB per slide, so 30 kept slides come to about 10–20 MB. That is well inside
  the deck limits (picture ≤ 25 MB, deck ≤ 200 MB, 002), and it follows the existing asset
  path (data: URL in `deck.assets`, SHA-256 blob on save).
- Picker previews use the 1600 px render that `readPdf` already makes for PDFs. For
  PowerPoint, the PDF is drawn once at 480 px wide for thumbnails; the large preview (FR-004)
  draws that page at 1600 px on demand.

## R8: How a kept slide is drawn in the deck

**Decision**:
- A kept slide is a normal `RichSlide` with `status: "ready"` and a new
  `original: { fileName, n, label }` field. Its `html` is a single
  `<img class="ipx-original-img" data-ipx-asset="…">`.
- The runtime (`RUNTIME_JS` in `shell.ts`) marks the slide `ipx-original`:
  - the slide has no padding and no fit or zoom;
  - the picture is `object-fit: contain` on black;
  - while it is shown, the stage gets `ipx-showing-original`, which hides the deck chrome
    (ambient layer, grid, top bar, dots, footer rail).
  - Keyboard, click and swipe navigation still work.
- Brand and template changes cannot touch it, since it is a picture and the chrome is hidden
  (FR-017). The letterbox is black for any proportions (FR-018).
- PowerPoint export already takes a picture of each slide. A kept slide becomes one
  full-slide picture (clarify Q4), with no layers to split.
- HTML export carries `original` in the slide data, so it re-opens as a kept slide (FR-015).
- The dashboard thumbnail draws the first slide through the same runtime, so it works as is.

## R9: Usage, events and logs

**Decision**:
- `activity_calls` (kind `deck`) already counts the slides the plan sends to the AI. With
  filtering it becomes the rebuilt count, and nothing changes there.
- The `deck_generated` usage event (on the "generated" save checkpoint) gains
  `detail.keptCount` (slides with `original`). `detail` is JSON, so no migration is needed
  (Constitution V does not apply).
- Conversion logs one structured line, `slides_rendered`, with
  `{ pages, ms, outcome: "ok" | "unavailable" | "failed" | "timeout" | "mismatch" }`. It never
  logs the file name, titles or bytes (FR-020).
- `pptxBase64` is already in the log redaction list.

## R10: Installing LibreOffice and fonts

**Decision**:
- **Local (Windows)**: `winget install TheDocumentFoundation.LibreOffice`, found
  automatically. Company fonts used by templates (e.g. Ubuntu for the Capgemini template)
  should be installed on the machine; a missing font is substituted, which is an accepted
  SC-003 risk.
- **Hosted (later, with hosting)**: the container installs `libreoffice-impress` plus fonts:
  `fonts-crosextra-carlito` and `fonts-crosextra-caladea` (same metrics as Calibri and
  Cambria), `fonts-ubuntu`, and `fonts-liberation2`.
- This is added to the hosting backlog item in `docs/ROADMAP.md`.
- Without LibreOffice, the app starts and works as today. The picker shows "Previews not
  available on this server — slides can only be rebuilt" for PowerPoint files.
