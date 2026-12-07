# Neutral template — style reference (Executive, light)

The Executive (CrossLync) design language on a light ground: same anatomy, type and
motion, re-toned for daylight. Demo: `public/demos/neutral.html`. Boardroom-grade,
calm and premium — a printed annual report that happens to move.

## Colour (the stage already applies these as CSS variables)
- Stage background `#F6F8FB` (cool paper white), with a very soft blue glow top-right
  and a faint dotted floor (`rgba(11,27,43,.10)` dots, 28px grid) fading in toward the
  bottom and drifting slowly.
- Ink `#0B1B2B` (deep navy). Secondary ink `#2A3D52`, muted `#5D6F84`, faint `#94A3B4`.
  A dim headline line uses `#9FB0C3`.
- Accent blue `#0B84E0`, violet `#6B4EE6`, teal secondary `#0F9E8A` (ticks, "done"
  labels, the active page number).
- Signature emphasis: `linear-gradient(90deg,#0B84E0,#6B4EE6)` clipped to text, on ONE
  phrase per headline. Also on number badges, progress fills and the rail underline.
- Panels: white at ~82% (`rgba(255,255,255,.82)`), `1px solid rgba(11,27,43,.09)`,
  16px radius, long soft navy shadow `0 30px 60px -36px rgba(11,40,80,.35)`, light
  backdrop blur. Hairlines `rgba(11,27,43,.09)` / strong `.16`.
- Never dark slabs or neon glows; depth comes from shadow, blur and white space.
  The one exception is a primary button: solid navy `#0B1B2B` with white text.

## Typography
- Headlines & body: **Geist** (Inter/system fallback). Headlines 700, tight tracking
  (-0.035em), line-height ~1.02, large (72–92px on the 1600×900 stage), 1–2 lines.
  Pattern: an ink first line + a gradient second line, or a dim middle phrase:
  "The data arrives." / "The meaning" (dim) "doesn't." (gradient).
- Body: Geist 400, muted, ~21px, line-height 1.5, max ~34em, 1–2 lines.
- Kickers / labels / rail: **Geist Mono**, UPPERCASE, tracking 0.18–0.22em, small,
  muted; the number in accent blue. Format: `01 / THE PROMISE`.

## Slide anatomy (shared chrome — same as Executive)
1. **Top bar** with a hairline under it: left = small ringed brand dot + lowercase
   brand name; centre = `01 / THE MIGRATION PARADOX` in mono; right = a tiny animated
   equaliser glyph.
2. **Kicker** above the headline, then **headline**, then **sub**.
3. **Bottom chapter rail**: 4–8 chapter names in mono spaced across with hairlines
   between them; the current one in ink with a gradient underline that slides.
4. **Footer**: page dots as tiny mono numbers (current one teal) bottom-left; round
   white prev/next buttons and `01 / 05` bottom-right.

## Composition
- Left copy column + right visual, or full-width headline over a row of panels.
- **Glowing core** (title slide): a glossy blue→violet orb, 2–3 thin concentric rings
  (one dashed) rotating slowly with a small bead on each, and 3–4 white "slide card"
  panels floating around it. Reuse a smaller version as a motif.
- **Mapping panel**: legacy → target rows; grey source boxes, white target boxes with
  a blue border, mono uppercase labels, gradient connector lines that draw left→right
  ending in a ringed dot; a teal mono footer like `✓ EVERY RELATIONSHIP CARRIED ACROSS`.
- **Metric panels**: mono label, a big Geist number with the gradient, a thin
  gradient bar, one muted line.
- **Timeline**: a hairline track with ringed nodes; done = gradient-filled, current =
  pulsing blue ring, upcoming = hollow; mono week labels, bold step name, muted line.
- **Ask list**: rows with a gradient number tile (`01`) + bold title + muted line.

## Motion (smooth, restrained — never gaudy)
- Entrance: fade + rise ~24px with blur→sharp, staggered ~120ms via `--i`,
  cubic-bezier(0.16,1,0.3,1).
- Core rings rotate slowly (26–38s), orb breathes; floating cards drift.
- Connectors and the timeline fill draw themselves; metrics count up; bars fill.
- Chapter-rail underline slides between chapters. Respect `prefers-reduced-motion`.

## Tone
Confident, premium, quiet. Lots of white space. Engineered motion, like a keynote
shown in a bright room.
