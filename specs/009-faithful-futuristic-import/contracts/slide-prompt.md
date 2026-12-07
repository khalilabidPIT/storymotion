# Slide prompt contract (009)

How `buildSlidePrompt` changes. The functions and prompt texts named here are pinned by unit
tests in `rich.test.ts`.

## Inputs

`buildSlidePrompt({ …existing, tier })`:

- `tier` is `"A"`, `"B"` or undefined. Undefined means a story or HTML source: today's rules.

## Blocks, in order

1. **Source rule.**
   - `tier === "A"`: `TIER_A_RULES`.
   - `tier === "B"`: `TIER_B_RULES`.
   - Otherwise: today's text.

   **`TIER_A_RULES`** keeps the wording of today's `KEEP_LOOK_RULES` (words, colours, places,
   pictures, nothing invented), plus:
   - `SIGNATURE: exactly one signature animation from the template's "Signature animations"
     list (or, if the template has none, one subtle effect on the slide's main element); plus
     the entrance.`
   - The phrase "Add nothing the original does not have" stays. Decorative motion of the
     signature is allowed (FR-005).

   **`TIER_B_RULES`** must state:
   - every text, number, name, link, logo and picture of the original, verbatim; each figure
     with its label; nothing invented;
   - a NEW layout around ONE hero element from the catalogue;
   - highlights kept;
   - type may shrink, content never dropped.
2. **`HIGHLIGHT_RULE`**, shared by both tiers: the runs the LAYOUT section shows in a different
   colour keep that colour, and no other word is recoloured.
3. **`SLIDE_PICTURE_RULES`**, present only when the slide has a `page` figure from a
   PowerPoint:
   - the first image is the original slide;
   - use it for look, places and groupings;
   - the words come from the text above;
   - never place the image on the slide.
4. **Figure rules** (`figureRules`). The list numbers the images in the order they are
   attached. Artwork figures get:
   - `ARTWORK: keep as the original picture <img data-ipx-asset="ID">, at its place (tier A) or
     next to its label (tier B); never redraw; you may tint it with CSS filter so it reads on
     its background; never put a filter on an element that animates.`
5. **Visual style**: the template guide, now possibly the admin-edited one.
6. **Animation**: `MOTION_RULES`, with the added rules of research R5.

## Checks after generation (server)

The existing single fix call for motion now uses
`motionIssues(html) ∪ motionLint(html)`.

- `missingOriginals` also counts artwork figures that are not shown.
- The fix is kept only when it has fewer problems.
