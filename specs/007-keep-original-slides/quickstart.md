# Quickstart: Keep original slides on import

How to check the feature end to end. Details are in [contracts/http-api.md](contracts/http-api.md)
and [data-model.md](data-model.md).

**Walked 2026-11-17** (LibreOffice 26.8.3, real AI): every step passed. Step 15 (retry) is covered by a unit test, since it needs a slide whose generation failed. Results are recorded in [tasks.md](tasks.md) under T035, T045 and T048.

## Prerequisites

- Node 24 (`nvm use 24.13.0`), `npm install` done.
- **LibreOffice** for the PowerPoint steps: `winget install TheDocumentFoundation.LibreOffice`.
  It is found automatically, or you can set `STORYMOTION_SOFFICE` to `soffice.exe`.
- The fonts the test decks use should be installed (e.g. Ubuntu for the Capgemini template).
- Test files:
  - **A**: a 6-page PDF slide deck (landscape).
  - **B**: a 10-slide PowerPoint with a chart, a table, a photo, a company font, and one
    hidden slide (slide 6).
  - **C**: a portrait PDF document (for the out-of-scope check).
- Servers: `npm run api` (3019) and `npm run dev` (3018). Or run a separate copy with the
  `storymotion-run` project skill (its own ports and scratch data) to keep your real data
  untouched.

## Automated checks

```bash
npm test          # all suites, including the new slide-render, pick-slides, kept-slide tests
npx tsc --noEmit
npm run build
```

Expected: all pass. The existing import tests still pass unchanged (SC-006).

## Walkthrough

1. **PDF picker (Story 1)**: Import file A. The dialog lists 6 pages with previews, numbers
   and titles, all ticked, next to the template choice. The counter says "6 rebuilt · 0 kept".
2. Untick pages 2 and 5. The counter says "4 rebuilt · 2 kept". Open page 5's large preview;
   it is readable.
3. Pick a template and start. Progress counts 4 slides. When it's done, the deck has 6 slides
   in the original order, and slides 2 and 5 are the PDF pages as they were (no top bar, no
   dots, no animation).
4. In the API log, the `deck` activity call shows `slideCount: 4`. The request sent to
   `/api/rich/generate` (browser dev tools) holds pages 1, 3, 4, 6 only.
5. **Nothing ticked**: import A again, untick all. The dialog says no slide will be rebuilt.
   Confirm: a 6-slide deck of originals appears at once, and no `/api/rich/generate` request
   is made.
6. **First page kept**: import A, untick page 1. The deck title is the file name, not page 1's
   title.
7. **PowerPoint picker (Story 2)**: Import file B. Numbers and titles appear within a few
   seconds and can be ticked at once; previews fill in when the conversion is done. Slide 6
   (hidden) is not listed, so the numbers go 1–5, 7–10.
8. Untick slides 3 and 7 and start. Compare those slides with PowerPoint side by side: same
   content, positions, colours, chart and table (SC-003).
9. **No converter**: stop the API, set `STORYMOTION_SOFFICE` to a wrong path, start it again,
   and import file B. The list shows numbers and titles with "Preview not available — this
   slide can only be rebuilt", and the tick boxes are locked on. Rebuilding works as before.
   Afterwards, restore the setting.
10. **Kept slides in use (Story 3)**: on the deck from step 3:
    - The rail shows "Original" on slides 2 and 5, with no ↻.
    - "Edit text" is turned off on them.
    - An AI chat with "This slide" on slide 2 is refused with a message.
    - "All slides: make titles shorter" edits 4 slides only.
    - Moving and deleting work.
11. Change the template colours and font in the Brand panel: slides 2 and 5 do not change.
12. Present: the kept slides fill the screen (black bars if the proportions differ),
    navigation keys work.
13. Reload the page, then reopen the deck from the dashboard: the kept slides are unchanged.
14. Export to HTML and to PowerPoint, then open both exports with "Open deck". The kept slides
    are still kept slides. In PowerPoint, each kept slide is one full-slide picture.
15. Retry a rebuilt slide (↻). In dev tools, the request's `outline` does not contain the kept
    slides' titles.
16. **Out of scope**: import file C (portrait document). No slide list is shown, and it is
    outlined as today.
17. **Size (SC-005)**: keep every slide of a 30-slide file. The deck opens in the editor in
    under 5 s, and small print is readable full screen.
