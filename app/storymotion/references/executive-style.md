# Executive template — structural reference (CrossLync style)

A trimmed, hand-authored spec of the reference deck's design. Match this closely
when building the HTML deck: layout anatomy, type, color tokens, spacing, and the
animation vocabulary. This is the "boardroom-grade, futuristic but restrained" look.

## Color tokens (use these exact values)
- Stage background: `#04121f` (deep navy). Add a very subtle vignette + a faint
  dotted/grid floor that drifts slowly.
- Foreground text: `#eaf6ff` (near-white). Muted text: `#8fa9be`.
- Accent blue: `#28b7ff` / `#55c6ff`. Accent violet: `#9d7dff` / `#75adff`.
  Teal secondary: `#51dec2`.
- Signature emphasis: a gradient sweep on key words —
  `linear-gradient(90deg,#55c6ff,#9d7dff)` (blue→violet), clipped to text.
- Panels: `rgba(255,255,255,.03)` fill, `1px solid rgba(255,255,255,.08)` border,
  ~16px radius, soft outer glow `0 0 60px rgba(40,183,255,.12)`.

## Typography
- Headlines & body: **Geist**, falling back to Inter/system sans. Weights 600–800,
  tight tracking (letter-spacing: -0.03em), large (clamp ~3rem to 5.5rem).
- Kickers / labels / rail: **Geist Mono** (or ui-monospace), UPPERCASE, wide
  tracking (0.2em), small (~0.72rem), muted color. Format: `01 / THE PROMISE`.
- One emphasis phrase per headline carries the blue→violet gradient.

## Slide anatomy (every slide shares this chrome)
1. **Top bar**: left = a small glowing brand mark (a dot/ring) + brand name; right =
   chapter label in mono, e.g. `INTERNAL PILOT PITCH   01 / 08 — PROMISE`.
2. **Kicker**: mono uppercase, e.g. `01 / THE PROMISE`, above the headline.
3. **Headline**: big bold Geist, 1–2 lines, with one gradient-emphasis phrase.
4. **Sub / body**: 1–2 muted lines, max ~60ch.
5. **Right-side numbered navigator**: 01–08 dots, current one filled/glowing.
6. **Prev / next** round buttons (bottom-left) + a `space to navigate` hint.
7. **Bottom chapter rail**: the 8 chapter names spaced across, current underlined
   (e.g. PROMISE · PRESSURE · PARADOX · SOLUTION · PROOF · EDGE · PLAN · ASK).

## The hero visual (title slide especially)
A **glowing core** on the right: a bright blue orb with 2–3 concentric rotating
rings, faint orbiting particles, and soft slide-card rectangles floating around it
(subtle parallax drift). This is the signature motif — reuse a smaller version as a
motif on other slides.

## Animation vocabulary (smooth, restrained — never gaudy)
- **Entrance**: elements fade + rise ~24px with blur→sharp, staggered by ~120ms
  (`--i` index custom property drives the delay), cubic-bezier(0.16,1,0.3,1).
- **Glowing core**: rings rotate slowly (18–30s), orb pulses gently (breathing).
- **Grid floor**: a perspective grid that drifts toward the viewer, very subtle.
- **Count-up numbers**: metrics animate 0 → value over ~1s when their slide shows.
- **Gradient sweep**: a light band sweeps across the emphasis text / panels once on
  reveal.
- **Chapter rail**: the active underline slides between chapters on navigation.
- Respect `prefers-reduced-motion`.

## Layout / behavior
- Fixed 1600×900 stage centered, scaled to fit the viewport via `transform: scale()`.
- One slide visible at a time (others `opacity:0; pointer-events:none`).
- Navigation: ArrowLeft/Right, Space, number keys 1–8, on-screen prev/next, clicking
  a navigator dot. Wheel/swipe optional.
- Everything inline (CSS + JS in one file). No external requests. Opens by double-click.

## Tone
Confident, premium, quiet luxury. Lots of negative space. The motion should feel
engineered and intentional — like a product keynote — not like a template with
stock transitions.
