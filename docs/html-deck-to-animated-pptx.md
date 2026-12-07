# Turning a hand-built HTML deck into a PowerPoint that keeps its animations

Written for Claude Code working in this repo. It started as field notes from exporting the
"Connect 2.0 Migration Factory" deck (16 slides, hand-written HTML, not made by StoryMotion) to an
editable, animated `.pptx`, with a converted copy of the HTML and a PowerPoint post-step.

**Status 2026-11-20:** the exporter now does what the post-step did by hand, for this deck (commits
936293e and 0dd4078, and the ones before them, on branch `009-faithful-futuristic-import`). The old copy-and-patch
recipe (`export_variant.py`, `add_cursor.ps1`) is **obsolete for this deck**, and partly harmful
(see section 2). It is kept in [`pptx-recipe-scripts/`](pptx-recipe-scripts/) only as a record and
for its PowerPoint COM notes (section 4). Section 7 says what was verified and how.

## 0. Ground rules

- **Never rebuild or edit the source HTML for a PPT-only problem.** The HTML was validated by the
  user. Fix the exporter (`server/pptx-export.cjs`, `server/pptx-timeline.cjs`, `server/pptx/*`)
  or, as a last resort, post-process the `.pptx`.
- Normal view / static render shows *every* shape at once. Overlays that animate in and out look
  stacked there. The exporter puts a "Finished demo" picture on top of a demo area at the end, so
  normal view shows the finished slide.
- Say what you checked and how (static renders, effect lists, PowerPoint video), and that nobody
  has watched an interactive Slide Show unless someone did.

## 1. Exporting: one command, no conversion

```
cd D:\ipresent
node scripts/pptx-fidelity.mjs <deck.html> --out <file.pptx>
```

Node 24 (`nvm use 24.13.0`). It needs Chrome or Edge (`STORYMOTION_BROWSER` overrides). This deck
takes about 100 s. In the app, **📂 Open deck** then **⬇ Export PPTX** does the same.

The exporter only understands StoryMotion's page (`#ipx-stage`, `.ipx-slide`, `window.ipx.go`). An
HTML deck made elsewhere is now **converted automatically** (`app/storymotion/rich/foreignDeck.ts`,
used by the app and by the script):

- each `<section class="slide">` becomes a slide; its title comes from `data-title` (or its first
  heading) and its chapter from `data-chapter`;
- the deck's CSS is scoped to each slide: `:root`, `html`, `body` and `#stage` become the slide,
  and `.is-active` follows the app's active slide. Each slide keeps only the rules its classes (and
  the classes the script adds) can match;
- the deck's script runs per slide in a sandbox. Look-ups see only that slide, the deck's own frame
  (dots, progress bar) gets stand-ins, and its key/touch handlers are dropped. Each visit replays it
  through the deck's own `window.ipx.go` when it has one;
- the deck's frame outside the slides (nav, dots, lightbox) is left out;
- pictures are stored once;
- **fonts:** the text boxes of an imported slide keep each run's own first CSS family (Consolas
  labels, Ubuntu headings, with Ubuntu Light / Medium for weights 300 / 500). The deck's body
  font becomes its Brand panel font, for the frame. Before this, the text boxes got the default
  template's fonts (Geist), and the wider glyphs made small labels run into each other (the old
  "label fixes").

Limit: it assumes a 1600×900 stage, like this deck. The hand renaming in `export_variant.py`
(`#vp→#ipx-viewport`, `.slide→.ipx-slide`, …) is **not needed** any more.

## 2. What becomes an animation

On entering a slide the exporter rewinds every finite CSS animation/transition and compares each
element before and after. What changes becomes a native PowerPoint effect with the real delay and
duration:

| HTML | PowerPoint |
|---|---|
| opacity | fade |
| SVG stroke drawing (`stroke-dashoffset`) | wipe in the drawing direction |
| scale from under half size, translate | zoom / motion |
| **width or height growing from ~0** (a bar filling, a line growing) | **wipe from the fixed edge** (new) |

**Endless animations are exported as loops (new).** The old advice was to remove every `infinite`
animation and SMIL loop from a copy, because they turned into exit effects that hid content. That
advice is now **wrong**: removing them removes the loops. Each endless animation is sampled over
one cycle, its element becomes its own picture, and it gets an effect that repeats until the end
of the slide:

- movement (CSS transforms, `offset-path`, SMIL `animateMotion`) → motion path through the samples;
- full turns → Spin. Dashes flowing round a circle (`stroke-dashoffset` on a `<circle>`) → Spin of
  the right speed;
- pulses (scale, or a size change without a transform such as an SVG `r`) → width/height through the
  sampled sizes, so a quick peak then a rest keeps its shape;
- fades in and out → transparency through the samples;
- `alternate` → auto-reverse. A loop starts once its element (and the element it sits in) has entered.

SMIL loops are sampled on their SVG's own clock (`pauseAnimations` / `setCurrentTime`). The clock is
set past the end of that SVG's one-time SMIL animations, which then show their finished state.

**Colours (new):**
- A colour that changes once is a crossfade: its starting state is drawn with the element
  around it (or in the background), and its final state fades in at the HTML's delay. Examples:
  a toggle switching on, a step turning green.
- A loop that only changes colours is a flash: a picture of its brightest state, whose
  transparency follows the colour curve. A node lighting up in turn is an example. A chase of
  equal loops keeps its steps.

These loops stay static, because PowerPoint has no equivalent or because they can't be clipped:

- loops that only move a background (title shimmer);
- loops on `::before` / `::after` (scan lines across a picture);
- loops that leave a clipping box (a sheen across a card), which stay hidden as before;
- elements over 60 % of the stage;
- canvas drawings (slide 1's constellation is one frozen frame).

Things PowerPoint cannot draw stay pictures (blur/backdrop-filter, emoji, canvas). **Outlined text**
(`-webkit-text-stroke`) is now written as text with an outline (`<a:ln>`), and with `<a:noFill/>`
when its fill is transparent. The section numbers used to come out as solid black text, because a
transparent run had no fill and PowerPoint fell back to black. The note that "`transform` on SVG
child nodes makes the whole SVG a picture" was not re-checked.

### Scripted demos (JS timers: typing, cursor, panels)

`pptx-timeline.cjs` records the slide in real time, then replays it on a controlled clock and
captures each changing part as a picture with timed entrance / motion / exit effects. A "Finished
demo" picture enters last over the demo area. It now shows every native shape, picture, SVG and the
backdrop under it (only text stays out, as text boxes on top). Before this fix, a card inside the
demo area vanished when the demo ended, which is the "content vanishes at the end" bug in a second
form.

The recorder stops after 2 s without change (`TIMELINE.quietMs`) and treats a slide with no change
in 2 s as still (`graceMs`). **New:** the page's `setTimeout`s are tracked from load (`trackTimers`).
While one of the deck's own timers is due within 4 s, the demo counts as pausing, not over, and
both limits stretch by up to 6 s. Timers set by the exporter's own page helpers (puppeteer
`pptr:` frames) are ignored. This keeps the slide 6 cursor demo (it waits 3.2 s) and all five
slide 8 stages (each held 3–3.8 s).

The old workarounds are **not needed** for this deck: forcing `still = true`, re-staging the demo
as CSS delays, or shrinking waits. They also changed what the slide shows.

Demo pictures are pictures: text inside a demo area is not editable while the demo plays. Static
text above the finished picture stays editable.

## 3. Pipeline

```
deck.html --(node scripts/pptx-fidelity.mjs deck.html --out deck.pptx)--> deck.pptx
```

There is no post-step for this deck. If a future deck needs one, start the post-step from the fresh
export, never from a post-processed file.

## 4. Post-processing with PowerPoint COM: what is still needed

What the old post-step added, and where it stands now:

| Old post-step (`add_cursor.ps1`) | Now |
|---|---|
| Section slides 2 and 7: outlined "01"/"02" (the exporter wrote it black) | **Replaced.** The guide was right: slide 7's "02" was a black text box (slide 2's "01" happened to stay in the picture). Outlined text is now written with its outline and no fill. Renders of slides 2 and 7 checked. |
| Slide 6: buttons, cursor path, click, "Approved" pill, toast, learning-loop steps turning green | **Replaced** by the recorded demo of the deck's own script. Checked in a PowerPoint video: at 5 s the cursor is on Approve; at 6.5 s the row is highlighted and the toast shows; at the end "3 / 3 approved", all rows "✓ Approved" and the five loop steps lit. The click ripple was not checked separately. |
| Slide 3: gauge arcs rebuilt as freeforms (pictures showed a full ring) | **Not needed.** The 35 % / 30 % arcs come out at the right length (part of the recorded demo, render checked). |
| Slide 3: TIME/COST bar wipes, growing progress line | **Replaced** by the width-growth wipe. The progress line growing left to right was checked in a PowerPoint video. The bars sit in the demo area and were only checked statically. |
| Slide 3: lit step circles | **Partly replaced:** their scale pulse is a loop keyed to the sampled sizes. The colour change (fill turning mint) is not exported. |
| Slide 3: label fixes (overlap / wrap) | **Replaced** by keeping the deck's own fonts. With the template font, "TWO FUNCTIONS" ran into its neighbour; in Consolas it does not (static render). |
| Slide 4: hopping dots on the arrows, dot along the feedback line | **Replaced** by the exported loops. Checked in a PowerPoint video: the dots keep moving after the entrances. |
| Slide 10: count-up (commented out) | A count-up that runs **alone** stays at its final value. One inside a recorded demo (slide 3) shows as picture steps. |

COM notes, for anyone who still post-processes:

- Coordinates: stage px → points with `k = SlideWidth / 1600` (720 pt / 1600 = 0.45). Find shapes by
  geometry or text, not by name (`Illustration 7` changes with every export). `dump.ps1` lists them.
- Effect type ids: `10` fade, `22` wipe, `21` wheel, `0` custom path, `1` appear, `39` the
  exporter's fade+move, `59` grow/shrink. Trigger `2` = with previous. `TriggerDelayTime` is
  absolute from slide start. `Exit = -1` turns an added effect into an exit.
- A function returning `…MainSequence` must `return ,$seq`, or PowerShell unrolls it.
- Motion path: `$e = Seq.AddEffect(shape, 0, 0, 2); $b = $e.Behaviors.Add(1); $b.MotionEffect.Path = "M 0 0 L dx dy E"`
  (dx, dy as fractions of the slide).
- **Correction:** there is no `Timing.RepeatUntilEndSlide` property. An effect that repeats until
  the end of the slide reads `Timing.RepeatCount = -2147483648`. The exporter writes
  `repeatCount="indefinite"`.
- `Text.BoundWidth` and some casts throw "Specified cast is not valid": use `IncrementLeft`,
  `[double]` casts or try/catch.
- Native arcs (`AddShape(25)`) resize unpredictably; freeforms (`BuildFreeform`) behave.

## 5. Verification

- Effects per slide: `ppt_effects.ps1` (PowerPoint) or `anim_stats.py` (XML only).
- **Content that vanishes at the end:** `python -I end_state.py deck.pptx` (XML only). It lists, per
  slide, shapes whose last effect is an exit and whether the "Finished demo" picture covers them.
  "Not covered" must be 0. On this deck it is 0 on every slide (demo slides 3, 5, 6, 8 included).
- Static look: `ppt_export_png.ps1` (`Slide.Export`; all shapes visible). Compare with browser
  screenshots of the HTML.
- **Playback:** `ppt_video.ps1 -File deck.pptx -Slide 6 -Out s6.mp4 -Seconds 11` renders one slide
  with PowerPoint's own animation engine (`Presentation.CreateVideo`). `node video_frames.mjs s6.mp4
  out/s6 0.5 3.5 5 6.5` saves frames at those times. Compare frames, or diff two frames to see what
  moves. This plays the real timings (entrances, demos, loops), but it is still **not an
  interactive Slide Show** (no clicks, no presenter view).
- LibreOffice is a second opinion for text placement (`scripts/pptx-fidelity.mjs` prints line-break
  figures); it ignores animations and SVG pictures.

## 6. Known limits (tell the user, do not hide)

- Static: background-position loops (shimmer), anything on `::before` / `::after` (toggle knobs,
  connector lines, scan lines), sheens across clipped boxes, canvas drawings, backdrop blur.
- A drawing (SVG) with a colour change, a flash or a demo piece in it stays a picture, so its
  labels are not editable.
- In PowerPoint every slide's animations start after the slide transition (about 0.75 s), which
  is later than in the browser.
- Count-ups: final value when alone; picture steps inside a recorded demo.
- Typing and other script demos are timed pictures, not live text.
- Text inside a demo area is a picture while the demo plays; the finished state covers that area.
- Fonts: text boxes use the deck's own font names (Ubuntu, Ubuntu Medium, Consolas…). Without
  the font installed, PowerPoint substitutes it (`fontsReplaced` in the report). The app's frame
  (chapter label, counter) keeps the template's mono font.
- Headings do not wrap by design: text added to a heading runs past its box.
- Export time: about 100 s for this deck (demo recording runs in real time).

## 7. What was verified for the 2026-11-20 status

On this deck, exported from the original HTML file with `scripts/pptx-fidelity.mjs`:

- **Unit and browser tests** (`app/storymotion/__tests__/pptx-loops.test.ts`, `foreign-deck.test.ts`,
  `pptx-drawingml.test.ts`) cover: loop markup, loop detection (CSS, SMIL, ring dashes, radius
  pulses), width-growth wipes, timer-aware recording, the exporter's own timers being ignored,
  outlined text, imported fonts and the deck conversion. The full suite passes (572 tests; `admin-perf` fails only under full-suite load and passes on its own).
- **PowerPoint opened every export** and lists the effects (counts per slide, repeating loops
  recognised).
- **End state:** `end_state.py` reports 0 uncovered exits on every slide.
- **Static renders** of slides 2, 3, 4, 5, 6, 7 and 8 compared with the HTML.
- **PowerPoint videos** of slides 3, 4 and 6 (frames compared): the progress line grows, the slide 4
  dots loop, the slide 6 cursor demo plays and ends in the right state, and slide 3 ends with every
  card present.
- **Not checked:** an interactive Slide Show; slides 5 and 8 in a video (only effect timings: last
  effects at 15.5 s and 21.2 s, matching the HTML demos); the click ripple; the TIME/COST bar fill
  in motion.
