# Quickstart: Editable, lighter PowerPoint export

How to check the feature end to end. Details are in [contracts/http-api.md](contracts/http-api.md),
[contracts/pptx-package.md](contracts/pptx-package.md) and [data-model.md](data-model.md).

**Status 2026-11-20**:
- **Checked during implementation:** steps 1–3 and 16–20, through the real app (scratch copy,
  headless Chrome) and LibreOffice renders of the exports.
- **T053, 2026-11-20, in Microsoft PowerPoint (Microsoft 365, Windows) through its automation
  interface:**
  - Exports used: brake-disc (14 slides, 0.76 MB vs the 4.7 MB baseline), Key Pain Point
    (4 slides, original pictures) and GP PLM Leadership Forum (18 slides).
  - Steps 4–6 pass. Every slide opens with real text boxes and keeps its animations.
    Slides look like the HTML. Deleting a text box leaves nothing underneath.
    Headings don't wrap (by design), so text added to a heading runs past the box.
  - Step 7 passes: the brake-disc deck shows its Brand panel fonts, Ubuntu and JetBrains Mono.
  - Step 12 passes: original pictures are pictures.
  - Step 14 passes: the R13 risk is cleared, see research.md R13. After Save As in PowerPoint,
    the deck that "Continue editing" reads is identical to the original, pictures included.
  - Step 15 passes: older StoryMotion exports still open.
  - Small differences found:
    - a number badge and its label lose the space between them ("1 Trigger" becomes
      "1Trigger", brake-disc slides 2 and 9);
    - the amber barrier band on brake-disc slide 11 is missing.
  - Not checked, because no deck in the local data has the content: step 10 (demo slide),
    step 11 (kept original slide) and step 13 (the only video found points to a missing
    file).
  - Not checked, because a person has to watch: step 9 (slideshow timing).
- **Unrelated failures:** `npm test` shows 2 timing-sensitive failures under full-suite load
  (`admin-perf`, `slide-render` timeout). They fail the same way on `main` and pass on their own.

## Prerequisites

- Node 24 (`nvm use 24.13.0`), `npm install` done.
- Chrome or Edge installed (as for today's export).
- **Microsoft PowerPoint** for the visual checks. **LibreOffice** (installed for 007) for the
  fidelity script.
- The reference decks in your local StoryMotion data: the 14-slide brake-disc deck and the
  58-slide Crosslync deck. You also need one deck made with the Capgemini template, and one
  deck with an original picture (`.shot`), a kept original slide (007) and a video.
- Servers: `npm run api` (3019) and `npm run dev` (3018). Or run the `storymotion-run`
  project skill on its own ports with a copy of the data.

## 0. Baseline (before any change, task 1)

1. On `main`'s code, export both reference decks (today's export) and save the files.
2. For each file, run `node server/pptx/size.cjs <file.pptx>`.
3. Copy the totals and the per-category bytes into the appendix of [research.md](research.md).

## Automated checks

```bash
npm test          # incl. drawingml, package (dedupe, embed/read parts), fonts, report, migration 5,
                  # and the real-browser export fixture (skipped without Chrome / Edge)
npx tsc --noEmit
npm run build
```

The real-browser fixture test asserts that the Editable file is ≤ 1/3 of the Pixel-exact file
of the same fixture deck.

## Walkthrough

| # | Step | Expected |
|---|------|----------|
| 1 | Open the brake-disc deck → ⬇ Export PPTX | The dialog shows **Editable** selected, Pixel-exact beside it, and the slide range field as before |
| 2 | Export all slides in Editable mode | Progress n / 14 as today. The file downloads. The card shows a summary, or closes after 4 s if there is nothing to report |
| 3 | `node server/pptx/size.cjs` on it | Total ≤ 1/3 of the baseline (SC-001). No `Background` category; frame stored once |
| 4 | Open it in PowerPoint, normal view | Each slide looks like the HTML: text in place, no doubled or ghost text, the frame on every slide |
| 5 | Click the headline, a paragraph, a bullet, a card label, a table cell; change a word in each, and add a sentence to a one-line card text | Each is a text box. The added sentence wraps inside its box and doesn't run out to the right. Bullets keep their accent colour |
| 6 | Delete a text box | Nothing of the old text is visible underneath (FR-009) |
| 7 | Home → Font box on a heading and on body text | The heading shows the template's heading font, body text the body font (Capgemini deck: the template's original font names, not the web substitutes) |
| 8 | A `.grad` headline and a `.metric-value` | The emphasised words have a gradient (or the first colour) and can be edited |
| 9 | Slide Show from the start | Text enters with its cards: same delays as the HTML deck, side by side. Strokes still draw in |
| 10 | A scripted demo slide (Crosslync 23–25) | The demo plays as today. The title and static captions are editable. In normal view the demo area shows its finished state, and the static text above it is visible |
| 11 | The kept original slide | One picture on black, as before |
| 12 | The slide with an original picture | It is a picture; right-click → Change Picture works |
| 13 | The video slide | The video plays as today |
| 14 | Save the file in PowerPoint (Save As .pptx), then in StoryMotion: Open a .pptx → the saved file | "Continue editing" opens the deck with all slides, pictures, the kept slide and the video (R13 risk check). If a picture was deleted in PowerPoint first: the deck opens, and that figure is an empty dashed box |
| 15 | Open a .pptx exported **before** this feature | It opens as before |
| 16 | Export the same deck in **Pixel-exact** | It looks like the baseline export, slide for slide. Its size is ≤ the baseline |
| 17 | Export slides "2-4" only, then Cancel an export midway | Both behave as today |
| 18 | SQLite on the data folder's database: `SELECT kind, outcome, export_mode, file_bytes FROM activity_calls ORDER BY id DESC LIMIT 3` (no admin screen shows these yet, FR-026) | The export rows carry `editable` / `pixel`. Succeeded rows carry the byte size, and a cancelled one has NULL bytes |
| 19 | P2: a slide with cards and a drawn diagram | Cards are shapes (Format Shape shows the fill and rounded corners). The diagram is a vector picture: Graphics Format → Convert to Shape → its labels can be edited. Lines draw in during the slideshow |
| 20 | P3: a deck using a blurred glass card and Inter as its font | The summary lists "Inter: not an Office font, PowerPoint will substitute it unless installed" and "1 effect kept as a picture (blur), slide n" |

## Fidelity figures (SC-002, SC-003)

```bash
node scripts/pptx-fidelity.mjs <deck.html> --soffice   # export Editable, render with LibreOffice, compare
```

It prints:
- the share of visible text that is editable;
- the share of blocks with the same line count;
- the worst position offsets.

Targets: ≥ 95% / ≥ 95%. PowerPoint stays the final judge: steps 4–9.

## Timing (SC-005)

Compare the `pptx_exported` log line `ms` of the Editable export of each reference deck with
the baseline export time. It should be ≤ +25%.
