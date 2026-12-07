# Technical template — style reference

Distilled from the Forge demo deck (`public/demos/technical.html`). Engineering-grade,
product-demo feel: ink-navy night, one electric gradient, live mock consoles.

## Colour (the stage already applies these as CSS variables)
- Background `#070B17` (ink navy), raised `#0B1122`; panels `#0D1428` / `#131C38`.
- Ink `#ECF1FF`, secondary ink `#C7D0EE`, muted `#95A1C7`, faint `#5F6B94`.
  A dim headline line uses `#7E8BB8`.
- Hairlines: `rgba(140,165,255,.14)` (strong: `.26`).
- Signature gradient: blue `#2F8CFF` → indigo `#6A5CFF` → violet `#9A5CFF` → teal
  `#22D3C5` (100deg). Use it on ONE emphasis phrase per headline (`.grad`), on number
  badges, progress fills, active nodes and primary buttons. Never flood large areas.
- Soft gradient wash for icon badges / eyebrow pills:
  `linear-gradient(120deg,rgba(47,140,255,.16),rgba(154,92,255,.14) 55%,rgba(34,211,197,.14))`.
- Status colours: ok `#3BDB93`, warn `#FFB23F`, bad `#FF6363`, running `#9CC8FF`.
- Backdrop: two huge blurred orbs (blue top-left, violet bottom-right) and a faint
  3.2rem grid, `rgba(120,145,255,.05)`, masked to fade at the edges.

## Typography
- Headlines: **Archivo**, 800–900, EXPANDED (font-stretch ~114–120%), tight tracking
  (-0.022 to -0.03em), line-height ~0.9–1.0. Two short lines is ideal: a dim first
  line + a gradient second line, e.g. "Releases shouldn't" (dim) / "need a war room." (`.grad`).
- Body: **Hanken Grotesk**, 400, muted ink, line-height ~1.45, max ~34rem wide.
- Labels, logs, IDs, timings: **JetBrains Mono**, UPPERCASE, tracking 0.1–0.14em,
  small. Section eyebrows are gradient-wash pills with a solid gradient number badge:
  `<span class="kicker"><b>04</b> How it works</span>`.

## Composition
- Left copy column (~36–43rem) + a right-hand live product visual. Typical visuals:
  - **Topology**: nodes (rounded-square icon tiles) linked by curved connector paths,
    one AI/core node glowing with the gradient.
  - **Route / pipeline**: 4–5 numbered station tiles on a dashed track; the lit path
    draws itself and a white "traveller" dot moves station to station.
  - **Console card**: dark glass card (`linear-gradient(180deg,rgba(22,32,70,.78),
    rgba(10,15,35,.86))`, hairline border, ~1.3rem radius, deep drop shadow) with a
    header, a mono tag, a gradient progress bar, and rows of `host → action → status`
    with mono hostnames, status pills (`DONE`, `RUNNING`, `REVIEW`), and durations
    like `4 m 01 s`.
  - **Stage tracker**: 5 circular stages on a track; done = gradient fill, running =
    spinner + blue glow, pending = hollow.
  - **AI chat panel**: gradient-bordered card, bot avatar (gradient rounded square),
    left grey bubbles, right gradient bubbles, quick-reply chips.
- Capability grids: 3–4 cards, each an icon badge (gradient-wash rounded square, thin
  1.8px stroke icon) + Archivo title + one muted line; an `AI` mini-badge where relevant.
- Before/after: two cards with a drawn gradient arrow between them; the "before" side
  uses warn/bad colours and dimmed ink.
- Big numbers: Archivo 900 expanded with the gradient, tabular numerals, mono caption.

## Motion
- Staggered rise + blur-to-sharp reveals (2rem, blur 6px, ~0.9s, cubic-bezier(.2,.8,.2,1)).
- Lines and arrows draw themselves (stroke-dashoffset); a traveller dot moves along
  the route; progress bars fill; counters tick up; rows stream into consoles one by one.
- Live details: a pinging green dot, spinners on running stages, a blinking caret,
  a slow gradient shimmer on emphasis text.
- Engineered and precise, never bouncy. Respect `prefers-reduced-motion`.
