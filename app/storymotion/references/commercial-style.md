# Commercial template — style reference

Distilled from the PiDF Light deck (`public/demos/commercial.html`). Bright,
technical, product-launch feel: ink navy on soft white, one electric gradient.

## Colour (the stage already applies these as CSS variables)
- Background `#F5F7FC` (soft blue-white), ink `#121829`, muted `#5A6480`.
- Signature gradient: electric blue `#1B6FE0` → indigo `#4A4FD8` → violet `#7B3FD4`
  → teal `#0E9E92`. Use it on ONE emphasis phrase per headline (`.grad`) and on
  small badges. Never flood large areas with it.
- Status colours for pills/tags if needed: ok `#17945F`, warn `#B4700A`, bad `#D1403F`.
- Panels are near-white cards (`.card` / `.panel`) with a hairline navy border and a
  long soft shadow. Faint grid lines in the background.

## Typography
- Headlines: **Archivo**, very heavy (800–900) and EXPANDED (wide), tight tracking
  (-0.03em), line-height ~0.95. Big and confident: two short lines is ideal.
  A common pattern is a dim first line + a gradient second line, e.g.
  "Scattered files." (ink) / "One workspace." (`.grad`).
- Body: **Hanken Grotesk**, 400, generous line-height, muted ink. Max ~2 lines.
- Labels: **JetBrains Mono**, UPPERCASE, wide tracking. Section eyebrows are pills:
  `<span class="kicker"><b>04</b> One workspace</span>`.

## Composition
- Left-aligned copy column + a right-hand product-style visual (a mock UI panel,
  a topology diagram of nodes and curved connector lines, a pipeline of steps).
- Mock UI panels: window chrome dots, a mono breadcrumb tag, rows with mono run IDs,
  status pills (`DONE`, `RUNNING`), durations like `4 m 01 s`. Clean, airy, crisp.
- Feature lists: icon badge (rounded square, soft gradient fill, thin stroke icon)
  + bold title + one muted line.
- Lots of white space. Nothing heavy or dark; depth comes from shadows and blur.

## Motion
- Staggered rise + blur-to-sharp reveals; lines of a diagram draw themselves
  (stroke-dashoffset); connector pulses travel along paths; counters tick up.
- Subtle, engineered, never bouncy.
