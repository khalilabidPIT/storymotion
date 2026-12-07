# Quickstart: check feature 009 end to end

## Prerequisites

- Node 24 (`PATH=/c/Users/Khalil_ABID/AppData/Local/nvm/v24.13.0:$PATH`).
- LibreOffice installed (the slide renderer from feature 007), and Chrome or Edge for puppeteer.
- The reference files:
  - `261119_GP PLM Portfolio_EM Community.pptx` (14 slides);
  - the reference deck `gp-plm-portfolio-em-community.html` (2.2 MB).
- Ubuntu fonts installed (they were installed in feature 008).

## 1. Automated tests

```sh
npm test
npx tsc --noEmit -p .
```

These are expected to pass. The new tests cover:

- the tier rule on the 14 reference summaries;
- artwork detection and the artwork copy;
- `toPdfs`;
- the body validation of `tiers`, `pages` and `artwork`;
- the prompt blocks;
- `motionLint`;
- `shrinkPictures`;
- migration 6;
- the built-in guide routes, including a non-admin getting `403`;
- `checkSlide`.

## 2. Import the reference PowerPoint (the storymotion-run skill, or the app on 3018/3019)

1. Choose **Import → PowerPoint**, with the **Capgemini** template, and pick the reference file.
2. **Picker.** Every slide shows Faithful or Redesign:
   - "GP PLM @ a glance", the organisation chart and the three-column slides are pre-set to
     **Redesign**;
   - the others to **Faithful**.

   Switch one slide (for example the cover to Redesign and back) to check the choice sticks.
3. **Rebuild.** When it is done:
   - **SC-001 (texts):** compare each slide with the original, side by side. Every text,
     number, name and link is present.
   - **SC-002 (artwork):** the icons next to "Partnerships", "IA Powered PLM" and
     "Accelerators Off the Shelf", the industry icon row and the infinity logo are the
     original artwork, with no dark squares and no rectangles.
   - **SC-003 (highlights):** the yellow and cyan words of the original are highlighted, and
     only those.
   - **SC-004 (overlaps):** no overlapping or cut-off text. The import summary lists any slide
     the check could not fix.
   - **SC-005 (signatures):** each slide has its entrance plus a signature animation.
     Navigating back and forth replays them.
   - **SC-006 (tiers):** the Redesign slides have a new composition with one hero element. The
     Faithful slides keep the original's arrangement.
4. **SC-007 (size):** save the deck, download the HTML and check its size: at most 4 MB.
5. **SC-009 (smoothness):** run the scratch frame-time script (`shoot-html.mts` style, about
   4.8 s per slide with requestAnimationFrame timing) on the downloaded HTML. Expect an average
   of about 16.7 ms and a p95 under 34 ms per slide.
6. **SC-010 (export):** export to PowerPoint, Editable mode. It finishes without timeout, and
   pictures (including WebP ones) appear in PowerPoint.
7. **Reduced motion:** with the OS setting for reduced motion on, open the deck. The endless
   animations are off.

## 3. Without the renderer (FR-013)

Start the API with `STORYMOTION_SLIDE_RENDERER=none` and import the same file. Expect:

- the picker offers no "Keep original";
- tiers still apply;
- the rebuild succeeds, without slide pictures or cut-outs.

## 4. The template guide (US4)

1. As Alex Admin, open the back-office, then Templates, then **Capgemini Group**, then
   **Style guide**. It shows the design language and the "Signature animations" catalogue.
2. Change a line, for example add "Use amber #ffb81c for every key figure", and save. Then
   import a one-slide PowerPoint. The rebuild follows the change.
3. Choose **Restore default**. The file guide is back. The audit trail shows both actions.
4. Import the same PowerPoint with the **Executive** template. Expect no Capgemini glass cards
   or brackets, but tiers and motion rules still apply.

## 5. SC-008 (the person)

The person rates the deck from step 2. At least 12 of the 14 slides must be "presentable
without rework".
