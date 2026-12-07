# Capgemini Group template — style reference

Distilled from the official Capgemini Group PowerPoint template (Bright 2026). Clean,
corporate, confident: lots of white, one strong blue, plain Ubuntu type. Content slides stay
sober and legible. The template's navy and blue feature slides may carry a restrained
futuristic touch (see "Feature slides"). Motion is smooth and purposeful, never flashy.

## Colour (the stage already applies these as CSS variables)
- Content slides: white `#FFFFFF` background, ink `#121A38` (deep navy; titles may be pure
  black), muted body `#4A5270`, hairlines `#D9DEE8`.
- Capgemini blue `#0058AB` = primary accent (subheads, links, key numbers, buttons, icons).
  Sky blue `#1DB8F2` = secondary accent (highlights, second series, the "real" in
  "Make it real."). Deep navy `#121A38` = dark feature slides and chart series.
- Extra accents, sparingly (charts, status, timeline phases): teal `#00828E` / bright teal
  `#00D5D0`, orange `#BE4D00` / amber `#FFB000`, brick `#8F3237`, coral `#FF7A6B`.
- Signature element: a thin vertical or horizontal **gradient bar** running
  `#00D5D0` → `#1DB8F2` → `#0058AB` → `#121A38` (cyan at top/left, navy at bottom/right).
  Use it as a section-divider spine or a short accent rule under a title — never as a
  big fill. One per slide at most.
- Feature slides alternate the ground: full **Capgemini blue** `#0058AB` (white text, sky-blue
  accents) or **deep navy** `#121A38` (white text, sky-blue/teal accents). Use these for
  title, section-break, big-number and quote slides; use white for content slides. A
  deck should mostly be white with a few blue/navy punctuation slides.
- Words the original highlights in a colour (yellow, cyan, blue) keep exactly that colour.

## Typography
- **Ubuntu** only. Headlines/slide titles in Ubuntu Medium (500), sentence case, left
  aligned, 44–56px on the 1600×900 stage, normal tracking, line-height ~1.15. Cover and
  section titles are LARGE and LIGHT (Ubuntu 300–400, 80–110px) in white on blue/navy,
  or black on white. On a feature slide the key phrase of a light title may be set in 700.
- Subheads: Ubuntu Medium in Capgemini blue (`#0058AB` on white, `#1DB8F2` on blue/navy).
- Body: Ubuntu 400, 20–22px, line-height 1.5, ink on white. Bullets are small blue
  squares/dots. Keep text short — a slide carries one message.
- Big numbers ("10%", "3.6bn"): Ubuntu Light (300), huge (160px+), white on blue or blue
  on white, with a small unit in superscript and a one-line caption beside it.
- Section numbers ("01") are large, light, black, set vertically beside the gradient spine.
- No monospace labels, no uppercase tracking tricks. Small labels are plain Ubuntu.

## Composition
- Title slide: big light white title bottom-left on blue/navy, small subtitle, then
  "Make it **real.**" with "real." in sky blue (or a short gradient bar + the line).
  Author/date small at the bottom.
- Section break: giant section number + vertical gradient spine + title in black on white.
- Content: title top-left, a blue subhead, then 1–3 columns of text, or text + a data
  visual. Generous margins (~80px), calm grid, nothing crowded.
- Data: thin ring/donut charts (stroke `#1DB8F2` / `#0058AB` on a pale track), stacked
  bars in blue/sky/navy, clean tables with hairline rows and blue header labels, timelines
  as chevron phases or a horizontal rule with dated milestones, numbered agenda rows
  (`01  Subject`) separated by hairlines.
- Cards: white, hairline border, small radius (6–10px), almost no shadow. Icon discs are
  solid Capgemini blue or sky blue with a white glyph.
- One hero idea per slide (a ring, a rail, a network, a cycle); everything else is quiet.

## Feature slides (navy or blue ground only)
- A faint grid or one soft blurred blue orb in the background is allowed; never on white.
- Cards on navy are glass: `linear-gradient(150deg, rgba(255,255,255,.09), rgba(255,255,255,.025))`,
  a 1px sky-blue border at 25% opacity, radius 12–16px, and thin corner brackets (2px sky blue,
  top-left and bottom-right).
- Highlight cards use a sky-blue fill with navy text. Pills are fully rounded capsules.
- None of this is used on white content slides.

## Icons, pictures and portraits
- Line icons from the original: on white, keep them dark or set them white on a solid
  Capgemini-blue icon disc; on navy/blue, tint them white (`filter: brightness(0) invert(1)`).
  Never put a filter on an element that animates; animate its wrapper.
- Logos keep their colours on white. A dark or navy logo on a navy/blue ground is inverted to
  white. Never recolour a logo otherwise.
- Portraits: circles. A thin dashed sky-blue ring around each may turn slowly (18s per turn).
- Photos fill their frame (object-fit: cover), small radius, no heavy shadow.

## Logo and footer
- The small Capgemini spade mark (the brand logo) sits at the top-right of content slides;
  the shell places it — do not draw another.
- Footer text, if any: right-aligned at the bottom, 13px, muted. The shell's previous/next
  buttons occupy the bottom-left: never put content there.
- Omit "Company Confidential" and other classification stamps; keep any other footer text the
  original has.

## Motion
- Understated: short fades and gentle rises (0.5–0.9s, ease-out such as
  cubic-bezier(.16,1,.3,1)), 80–120ms staggers in reading order, lines/gradient bars that grow
  in, ring charts that draw, numbers that count up. No bounces, no neon pulses, no blur
  reveals on large pictures. Glows only as a faint halo on navy/blue feature slides.
- Loops are slow (6–40s per cycle) and move little. The entrance is done within 2 seconds.
- Animate transform and opacity only (stroke-dashoffset, offset-distance and
  background-position are fine). Never loop width, left, filter, blur or box-shadow on large
  areas.

## Signature animations
Each slide gets exactly ONE of these, on what the slide already shows (never a new shape or
text that carries meaning). A redesigned slide uses one of them as its hero element.
- **Counter ring**: a thin SVG ring draws on (stroke-dasharray / stroke-dashoffset, sky blue
  on a pale track; white on navy) while its number counts up; on navy a dashed outer ring
  turns slowly. For key figures and percentages.
- **Drawn connectors**: lines, arrows or a timeline rule draw themselves in order; on
  navy, a small light dot travels along each path (offset-path, 6–10s). For processes,
  networks and links between items.
- **Rail**: a horizontal rule with milestones; the rule grows, then each milestone marker
  appears in turn and a soft highlight moves along it once. For sequences and timelines.
- **Cycle**: nodes on a circle; a highlight steps from node to node in a slow loop
  (delays of k × T/N). For cycles and loops.
- **Card sheen**: a faint skewed light bar crosses the key card or pill every 6–8s,
  staggered across a row. For parallel items in cards.
- **Reveal wipe**: a map, diagram or photo opens with clip-path (inset from left to right),
  with a thin scanning line crossing once. For maps and wide pictures.
- **Slow zoom**: a photo scales 1.02 → 1.10 over 12s, alternate. For cover and photo slides.
- **Floating icons**: icons in a row drift ±6px vertically (4–5s), out of phase. For icon
  rails.
- **Gradient bar grow**: the template's gradient bar grows along its spine, then a light runs
  down it once. For title and section slides.
- **Word rise**: the cover headline enters word by word (opacity + rise, no blur).

## Density (important — Ubuntu is tall and wide)
- Ubuntu runs larger than most fonts: body text 17–19px (not 21+), card headings 20px.
- Budget for the 1344×660 content box: at most ONE row of 3 cards with ≤4 short bullets each
  (≤8 words per bullet), or two stacked rows of 3 cards with ≤2 bullets each — never a
  3-card row plus a second card row plus a banner. If there is more, split it into two slides.
- When the content comes from an existing slide, never drop text to fit: reduce the size.
- Leave ≥40px free at the bottom so nothing touches the navigation line.
