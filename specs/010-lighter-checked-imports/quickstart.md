# Quickstart: validate lighter, checked imports

## Prerequisites

- Node 24 (`nvm use 24.13.0`), `npm install` done, Chrome installed, LibreOffice for slide
  pictures, the Claude CLI signed in.
- The 009 reference PowerPoint (14 slides) and its reference saved deck (2.2 MB).
- A separate copy of the app on 3028/3029 with a throwaway data folder (see the
  `storymotion-run` skill), so the person's own servers are untouched.

## 1. Tests

```bash
npm test
npx tsc --noEmit
```

Expected: all pass, including the new `shrinkPictures`, WebP export, `checkLayout` and
`/api/rich/slide` fix tests.

## 2. Lighter decks (US1)

1. Import the reference PowerPoint (Faithful / Redesign as suggested) and let it finish.
2. Read the saved deck's size (Export HTML, file size).
   **Expected**: at most 4 MB, aiming at 2 to 3 MB (SC-001).
3. Server log: one `pictures_shrunk` line with counts only.
4. Compare each slide with the original at normal size: no blurrier picture; logos keep their
   transparency (SC-002).
5. Export PPTX (editable), open in PowerPoint: every picture present and movable, no repair
   prompt (SC-008).

## 3. Slide check (US2)

1. With the browser's DevTools, note the `/api/rich/slide` calls during the import: only slides
   with faults make one (SC-004).
2. At the end of the import: either no notice (no faults left), or a notice naming each slide
   still faulty and its fault. Those slides show ⚠ and a "Layout:" note (SC-003).
3. Look at every slide: no overlapping or cut-off text that is not named in the notice.
4. In the editor, use "Redesign" then "Rebuild as original" on one slide: the rebuilt slide is
   checked the same way (spec US2 scenario 5).
5. A deliberately broken case: a test PowerPoint slide with a very long title in a small box.
   **Expected**: one fix call, then the fault is gone or named.

## 4. Proof on the reference deck (US3)

1. **Timing (SC-005)**: time the import with slide pictures and checks, then with
   `STORYMOTION_SLIDE_RENDERER=none` and checks turned off (`localStorage.ipxNoCheck = "1"`, a
   developer switch). **Expected**: ratio ≤ 1.5. Record both times here.
2. **Smoothness (SC-007)**: present the deck; DevTools Performance on each slide, no long drop
   below ~30 fps.
3. **Logs (SC-009)**: search the API log of the whole import for any slide title or file name:
   none.
4. **Rating (SC-006)**: the person reviews the 14 slides and marks each "presentable without
   rework" or not. **Expected**: at least 12.
5. Update `docs/ROADMAP.md` with 009, 011 and 010 status and the decisions taken.

## Results

| Check | Result | Date |
|---|---|---|
| Stored pictures, 009 reference deck (no AI, import stopped after plan) | 16.92 MB → 2.60 MB; 25 of 60 reduced; `pictures_shrunk` counts only | 2026-11-23 |

**Full AI imports, 2026-11-23.** The person chose not to run the 404 MB 009 reference deck. Walkthrough
deck: `AI_Enabled_Migration_Crosslync_updated 1.pptx` (59 slides), copied with only 8 varied
slides visible (1 title, 2 agenda B, 6 four pictures, 11 seven pictures, 14 grid B, 18 three
pictures, 40 four coloured cards, 49 27 text boxes); the other 51 hidden, so both timing runs
rebuild the same 8. Template: Executive. Files kept: `D:\tmp\crosslync-8-slides-010.html` (final
deck, run D) and `D:\tmp\crosslync-8-slides-010-runA.pptx` (run A export).

| Check | Result |
|---|---|
| Saved size (run A) | 1.06 MB for 8 slides: content 0.08 MB + pictures 0.99 MB (29 PNG, 2 JPEG, 1 WebP); 3 of 14 pictures reduced (Crosslync's are already modest), 23 artwork cut-outs |
| Pictures side by side | No blurrier picture seen at normal size (slide 4, seven pictures, in the deck and in PowerPoint) |
| PowerPoint export (run A, editable) | 1.8 MB in 14 s; opens in PowerPoint (COM) with 8 slides, native text boxes and effects on every slide; PowerPoint's own rendering matches the deck except the font (Geist is substituted, as the export summary says) |
| Fix calls only on faulty slides | Run D: 8 slides checked, 4 faulty (title running into the deck's top bar), 4 fix calls, all 4 fixed versions kept; the saved deck re-checked: 0 faults on all 8 slides |
| Timing (click → generated and checked) | Run A 141.8 s / run D 130.9 s with slide pictures and checks; run B 120.2 s without (`STORYMOTION_SLIDE_RENDERER=none`, `ipxNoCheck`): ratio 1.09–1.18 ≤ 1.5. Drawing the 8 previews took 81 s (run A) before the click; counted from the upload by someone who waits for the previews, about 1.7 × |
| Smoothness (headless Chrome, indicative) | 6 of 8 slides p95 17 ms; slide 2 (Redesign agenda) p95 50 ms with 8 frames over 34 ms in 3 s; check on a real laptop |
| Logs clean | Privacy test passes (no title, text or file name in any log line of an import or a fix); API logs of the runs carry counts only |
| Person's rating | Pending |

Found and fixed during the walkthrough: (1) the check missed text running into the deck's own top
bar (outside the slide): the bar's text is now measured as fixed "chrome" (run C proved it);
(2) a check result was thrown away when 011's drawn-artwork layer was laid over the slide during
the check, so faults were neither fixed nor reported: the result now applies over the layer and
keeps it (`checkedHtml`), run D proved it.
