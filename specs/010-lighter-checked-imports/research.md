# Research: Lighter, checked PowerPoint imports

Starts from 009's research R7 (lighter pictures), R8 (slide check), R9 (timing) and R10 (logs),
re-checked against `main` at 1adbff3 (009 + 011). What changed since 009 is marked **new**.

## R1. Lighter pictures: re-encoded in the headless browser the server already uses

**Decision**:

1. **Where.** A new `shrinkPictures(figures)` in `server/icon-crop.cjs`, run by
   `generateRichStream` (`server/rich-deck.cjs`) after `cropPictures` and before the `asset`
   events, in one puppeteer page for the whole deck. No browser: the originals are kept.
2. **Target size.** At most 1.5 × the picture's largest frame among the slides that use it, on
   the 1600×900 stage (`w% × 16` by `h% × 9`). Long side at least 256 px, at most 2400 px.
   A picture used on several slides is stored once, sized for its largest use.
3. **Format.**
   - Has transparent pixels → WebP (quality 0.9, alpha kept).
   - Opaque, few colours (line art, screenshots of text: at most 256 distinct colours in a
     64×64 sample) → PNG at the target size. **New** (spec FR-002, lossless where JPEG blurs).
   - Opaque photo → JPEG (quality 0.85).
4. **Keep the original bytes** when the picture is already within the target size, or when the
   re-encode is not at least 10% lighter (FR-003). Animated GIFs are never touched.
5. **Not reduced:** the slides' own pictures (`page: true`, AI-only, never kept), and the 011
   artwork cut-outs, which are already sized to their box (they are only re-encoded under
   rule 4).

**Rationale**: no image library in Node (Constitution IV); Chrome's canvas encoders are already
there through puppeteer-core, as `cropPictures` uses them. A picture's frame is known at import.
Tier B may show it smaller, rarely much larger, so 1.5 × the original frame covers both tiers.

**Rejected**: sizing from the generated HTML (only known after generation, a second pass over
assets); a new image dependency (sharp); AVIF (export and older browsers).

## R2. The PowerPoint export reads every stored format (new)

**Finding**: the editable export places a deck picture natively only when its asset matches
`NATIVE_PICTURE` (`png|jpe?g|gif`, `server/pptx-export.cjs`); any other asset is left in the
slide's art picture. The uncommitted work in `server/pptx/capture.cjs` redraws only *inline*
`data:image/webp` `<img>` (opened HTML decks) as PNG, not stored assets.

**Decision**: one shared helper in the capture page, `toPngDataUrl(img)` (the canvas redraw the
uncommitted work already writes, moved into a function), used for both inline WebP pictures and
WebP assets. `usable` (`pptx-export.cjs`) accepts `image/webp` assets, and the capture page
hands back their PNG data with the native picture, which the export writes as a `.png` part.
`NATIVE_PICTURE` stays as it is for the package. The size cap of the uncommitted helper
(≤ 1200 × 1200 px) is raised to the R1 maximum (2400 px long side).

**Prerequisite**: the uncommitted export work is committed to `main` (or onto this branch by its
author) before this task starts. If it is not, this task writes the helper and the other work
rebases on it.

**Rejected**: storing transparent pictures as PNG (no conversion needed, but 3 to 5 × heavier for
photos with soft edges, which defeats SC-001); converting in Node (no decoder).

## R3. The slide check runs in the browser, where the slide is already drawn

As 009 R8, with these points re-checked:

1. **Draw and measure.** `measureSlide(deck, slide)` in a new
   `app/storymotion/rich/layoutCheck.ts` draws one slide in a hidden 1600×900 iframe built with
   `buildDeckHtml(deck, { index })`, waits for fonts and images, finishes the entrances
   (`document.getAnimations().forEach(a => a.finish())` after `ipx.go`), and collects the
   visible text leaf blocks: box, `scrollWidth/Height`, `clientWidth/Height`, overflow, text.
   A draw that fails or takes over 8 s gives "not checked" (FR-013).
2. **Pure check.** `checkLayout(measure, originalTexts)` returns faults:
   - **overlap**: two text leaf blocks, not nested, whose boxes intersect by more than 25% of
     the smaller one;
   - **cut off**: a block whose scroll size exceeds its box by more than 2 px under
     `overflow: hidden|clip`, or a block that lies past the stage edge by more than 2 px;
   - **missing**: an original text, normalised (case, spaces, punctuation, quotes), not found in
     the slide's visible text. Texts under 3 characters are ignored.
   Each fault quotes at most 60 characters of each text involved.
3. **Original texts.** The plan event already carries `texts` per slide (009), but
   `applyRichEvent` drops them. **New**: the hook keeps them in a session-only `Map` (slide id →
   texts), never in the deck, so they are not saved (spec: nothing kept beyond the import).
4. **One fix.** On faults, one `/api/rich/slide` call with `problems` and `previousHtml`, plus
   the slide's page picture when the session still has it (import: `lastRequest.pages`; editor
   rebuild: `originals`). `generateOneSlide` adds a "YOUR PREVIOUS VERSION OF THIS SLIDE HAS
   THESE LAYOUT PROBLEMS" block, as the motion fix does (009 R5). The new slide is checked again
   and kept only when it has fewer faults.
5. **Report.** Remaining faults go into the slide's `review` notes (the editor already shows them
   with a ⚠ on the rail and a "Check this slide" box), prefixed "Layout:" so they are told from
   diagram notes. At the end of the import, a notice lists the slides with remaining faults
   (FR-010). The notice itself is not saved; `review` notes are saved with the deck, as diagram
   review notes are today (see data-model).
6. **Where it runs.** Imported slide decks only (PowerPoint and PDF; PDF without the missing-text check). After each `slide` event of an import, and after `rebuildSlide` (011) and
   `retrySlide`. At most 2 checks at a time. Stop (cancel) stops checks and fixes. Kept original
   slides are never checked.

**Rationale**: the deck shell and the right fonts live in the browser; a server check would need
a second copy of the shell. The fix reuses the existing single-slide route.

**Rejected**: a server-side puppeteer check (second shell copy); reusing the export's
"covered text" capture (it runs on a whole exported deck, minutes later, and measures for
PowerPoint, not for the slide's own layout).

## R4. Timing (FR-016)

- Picture shrinking runs once per import, in the page `cropPictures` already opens: about 50 ms
  per picture.
- The check draws a slide in about 1 s while other slides are still generating
  (`RICH_CONCURRENCY` 4 is unchanged), so it adds at most the last slide's check to the end.
- Fix calls are one per faulty slide, in parallel with the remaining generation. The quickstart
  times the reference import with and without checks (SC-005).

## R5. Logs and usage events (FR-015)

Counts only:

- `pictures_shrunk` (server, once per import): `{ pictures, reduced, kept, bytesBefore, bytesAfter, ms }`.
- `slide_fix` (server, per `/api/rich/slide` call that carries `problems`): `{ problems }`. The
  call is recorded as activity kind `slide`, as today.
- Browser-side check results are not sent to the server. The import's fault counts appear in
  the end-of-import notice only.

No texts, titles, file names or pictures are logged (Constitution VI).
