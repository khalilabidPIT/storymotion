/*
 * PowerPoint export for rich decks, in two modes (008-editable-pptx):
 *
 *   editable (default) — what PowerPoint can show natively becomes native: text boxes in the
 *     template's fonts, plain boxes as shapes, inline SVG as SVG pictures, original pictures as
 *     their own bytes; the rest stays pictures taken without that text, in regions at 1.2×, with
 *     the common frame in the slide master. The in-page collectors and pure writers live in
 *     server/pptx/ (capture, drawingml, package, fonts, report, size); research R1–R19 in
 *     specs/008-editable-pptx/research.md.
 *   pixel — the original export, described below, unchanged apart from lossless savings
 *     (media stored once, zip compression, deck pictures as parts).
 *
 * Both modes share the capture loop, entrance detection, demo replay and videos.
 *
 * Pixel-exact: slides are free-form HTML/CSS (gradient text, blur, masks, SVG, scripts) that
 * PowerPoint shapes cannot express, so this mode is pixel-exact rather than
 * editable: the exported single-file deck is opened in a headless Chrome/Edge
 * and each slide is settled in its final animated state, then captured at 2x as
 *   - a background picture of the slide without its animated elements, and
 *   - one transparent picture ("layer") per element that animates in.
 * "Animates in" is read from the browser itself: every CSS animation and
 * transition the slide starts on entry (shell reveals and the AI's own
 * keyframes alike), comparing each element's state before and after. Fading in,
 * drawing an SVG stroke, growing from small and moving into place become native
 * PowerPoint entrance effects (fade, wipe, zoom, motion) with the element's real
 * delay and duration, starting automatically like the HTML. Nested animated
 * elements are cut out of their parent's picture so each animates on its own.
 * Slides get a fade transition. Count-ups and looping motion have no PowerPoint
 * equivalent: they show their final / resting state. Each slide's text goes
 * into its speaker notes. A slide with a demo ends with a picture of its finished
 * state on top: it enters when the demo is over, so a slideshow is unchanged, while
 * normal view, thumbnails and print show it rather than every demo picture at once.
 *
 * Videos on a slide are embedded as real PowerPoint videos at the same place (the
 * screenshots leave them out), with the slide's view of the poster as their cover;
 * a video the slide plays on its own starts automatically, looping and muted as in the HTML.
 *
 * Slides whose script plays a demo after they appear (cursor, typing, panels and
 * toasts coming and going) are recorded, analysed and replayed by
 * pptx-timeline.cjs, and the demo becomes timed entrance / motion path / exit
 * effects on pictures of each changing element.
 *
 * Uses the browser already installed on the machine (puppeteer-core downloads
 * nothing). Env: STORYMOTION_BROWSER  path to a Chrome / Edge / Chromium binary.
 */
const fs = require("node:fs");
const path = require("node:path");
const { env } = require("./env.cjs");
const { instantScroll, trackTimers, recordTimeline, analyzeTimeline, installClock, removeClock, advanceClock, markUnits, soloUnit, unsoloUnit } = require("./pptx-timeline.cjs");
const { EDITABLE_CSS, collectText, paintedLayers, freezeFrame, hideSweeps, zGuard, artRegions, nativePictures, keptOriginal, layerBoxes, jpegIfOpaque, collectShapes, collectSvgs } = require("./pptx/capture.cjs");

const STAGE = { width: 1600, height: 900 };
/** Stage pixels per PowerPoint inch (16:9 layout is 10 × 5.625 in). */
const PX_PER_IN = 160;
/** Browsers capturing in parallel (each holds a full copy of the deck). */
const CONCURRENCY = 3;
/** Time for count-ups and slide scripts to finish after entering a slide. */
const SETTLE_MS = 1300;
const JPEG_QUALITY = 92;
/** JPEG quality of editable-export pictures (research R11). */
const EDITABLE_JPEG_QUALITY = 82;
/** Videos above this size (fetched from a URL) stay a picture. */
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
/** Animated layers per slide; further animated elements stay in their parent / the background. */
const MAX_LAYERS = 160;
/** Room around a layer for its shadow / glow / arrowheads. */
const LAYER_PAD = 48;
/**
 * Scripted demos (pptx-timeline.cjs): a slide counts as scripted when something
 * changes within graceMs; it is recorded until quiet for quietMs (at most maxMs).
 * While one of the slide script's timers is due within timerAheadMs, the demo is pausing,
 * not over: both limits stretch by up to timerExtraMs (a cursor that starts after 3 s,
 * steps held 3–4 s).
 */
const TIMELINE = { graceMs: 2000, quietMs: 2000, maxMs: 40000, sampleMs: 100, timerAheadMs: 4000, timerExtraMs: 6000 };

/**
 * Capture-only styles: hide navigation, and the two layer capture modes.
 * Isolating shows one layer without its nested layers; SVG <defs> / markers
 * stay visible so arrowheads still render on a lone path. Transitions are off
 * while capturing: with `transition: all`, hiding the rest of the slide would
 * otherwise take effect only after the transition ran.
 */
const CAPTURE_CSS = `
.ipx-dots,.ipx-nav{display:none!important}
*{scroll-behavior:auto!important}
html.ipx-bg [data-ipx-layer]{visibility:hidden!important}
html.ipx-isolate,html.ipx-isolate body,html.ipx-isolate #ipx-viewport,html.ipx-isolate #ipx-stage{background:transparent!important}
html.ipx-isolate #ipx-stage *{visibility:hidden!important}
html.ipx-isolate #ipx-stage [data-ipx-solo],html.ipx-isolate #ipx-stage [data-ipx-solo] *{visibility:visible!important}
html.ipx-isolate #ipx-stage [data-ipx-solo] [data-ipx-layer],html.ipx-isolate #ipx-stage [data-ipx-solo] [data-ipx-layer] *{visibility:hidden!important}
html.ipx-isolate #ipx-stage defs,html.ipx-isolate #ipx-stage defs *,html.ipx-isolate #ipx-stage marker,html.ipx-isolate #ipx-stage marker *{visibility:visible!important}
html.ipx-isolate *,html.ipx-isolate *::before,html.ipx-isolate *::after,html.ipx-bg *,html.ipx-bg *::before,html.ipx-bg *::after{transition:none!important}
html.ipx-isolate [data-ipx-flash]{opacity:1!important;animation:none!important}
html.ipx-isolate [data-ipx-loop-fade]{opacity:1!important}
html.ipx-bg [data-ipx-layer][data-ipx-recolor]:not([data-ipx-recolor-in]){visibility:visible!important}
html.ipx-isolate #ipx-stage [data-ipx-solo] [data-ipx-layer][data-ipx-recolor-show],html.ipx-isolate #ipx-stage [data-ipx-solo] [data-ipx-recolor-show] *{visibility:visible!important}
html.ipx-still *,html.ipx-still *::before,html.ipx-still *::after{transition:none!important}
[data-ipx-video]{visibility:hidden!important}
`;

class ExportAbortError extends Error {}

/** A Chrome / Edge binary to drive: env override first, then the usual install paths. */
function findBrowser() {
  const browserEnv = env("BROWSER");
  if (browserEnv) return browserEnv;
  const pf = process.env.PROGRAMFILES || "C:\\Program Files";
  const pf86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    path.join(pf, "Google/Chrome/Application/chrome.exe"),
    path.join(pf86, "Google/Chrome/Application/chrome.exe"),
    local && path.join(local, "Google/Chrome/Application/chrome.exe"),
    path.join(pf86, "Microsoft/Edge/Application/msedge.exe"),
    path.join(pf, "Microsoft/Edge/Application/msedge.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error("PowerPoint export needs Chrome or Edge installed (or set STORYMOTION_BROWSER to a Chromium-based browser).");
  return found;
}

/**
 * Runs inside the deck page after ipx.go(i): let the slide's enter animations,
 * count-ups and scripts play out, then jump every finite animation to its end
 * and freeze looping ones, so the picture shows the slide as the audience sees it.
 */
async function settleSlide(ms) {
  const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const finishAll = () =>
    document.getAnimations().forEach((a) => {
      try {
        const end = a.effect && a.effect.getComputedTiming().endTime;
        if (Number.isFinite(end)) a.finish();
        else a.pause();
      } catch (_) { /* ignore animations that cannot be finished */ }
    });
  await frames();
  finishAll();
  await new Promise((r) => setTimeout(r, ms));
  finishAll();
  const loading = Array.from(document.images).filter((img) => !img.complete);
  const loaded = Promise.all(loading.map((img) => new Promise((r) => { img.onload = img.onerror = r; })));
  await Promise.race([loaded, new Promise((r) => setTimeout(r, 10000))]);
  await frames();
  const active = document.querySelector(".ipx-slide.is-active");
  return active ? active.innerText.replace(/\n{3,}/g, "\n\n").trim() : "";
}

/**
 * Runs inside the deck page: show slide n as if arriving at it. The deck opens
 * on its first slide, whose entrance has already played by the time it is
 * captured, so every slide is first put back in its hidden state (reverse
 * transitions jumped to their end) and then entered fresh, replaying its
 * entrance and its script.
 */
function enterSlide(n) {
  document.documentElement.classList.remove("ipx-still"); // entrances need their transitions
  document.querySelectorAll(".ipx-slide.is-active").forEach((s) => s.classList.remove("is-active"));
  document.getAnimations().forEach((a) => {
    try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch (_) { /* ignore */ }
  });
  window.__ipxEnteredAt = performance.now();
  window.ipx.go(n);
}

/**
 * Runs inside the deck page right after enterSlide(n), before anything has played:
 * find every element of the active slide that a finite CSS animation or
 * transition brings in, and how. All of the slide's animations are rewound to
 * their start to read each element's initial state, then finished to read its
 * final one. An element enters when it fades in, draws an SVG stroke
 * (stroke-dashoffset), or grows from under half size; it also keeps any
 * offset / scale it travels. Elements are tagged data-ipx-layer="n" in
 * document order (parents before children) and their entrances returned as
 * [{ delay, duration, fade, wipe, dx, dy, scale }] (ms, stage px).
 */
async function collectEntrances({ max, maxLoops = 40, samples: LOOP_SAMPLES = 12 }) {
  const RECOLOR_PROPS = ["background-color", "background-image", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "fill", "stroke", "box-shadow", "outline-color"];
  const raf = (window.__ipxReal && window.__ipxReal.requestAnimationFrame) || requestAnimationFrame; // real frames during a replay
  await new Promise((r) => raf(() => raf(r)));
  document.querySelectorAll("[data-ipx-layer]").forEach((n) => n.removeAttribute("data-ipx-layer"));
  document.querySelectorAll("[data-ipx-loop-fade],[data-ipx-recolor]").forEach((n) => { for (const a of ["data-ipx-loop-fade", "data-ipx-recolor", "data-ipx-recolor-in", "data-ipx-glow"]) n.removeAttribute(a); });
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide) return [];
  const onSlide = document.getAnimations().filter((a) => {
    const fx = a.effect;
    return fx && fx.target && !fx.pseudoElement && fx.target !== slide && slide.contains(fx.target);
  });
  const timing = new Map(); // element -> { start, end } of its finite animations
  for (const a of onSlide) {
    const t = a.effect.getComputedTiming();
    if (!Number.isFinite(t.activeDuration)) continue; // loops have no entrance
    const start = Math.max(0, Number(a.effect.getTiming().delay) || 0);
    const g = timing.get(a.effect.target) || { start: Infinity, end: 0 };
    g.start = Math.min(g.start, start);
    g.end = Math.max(g.end, start + t.activeDuration);
    timing.set(a.effect.target, g);
  }
  const read = (el) => {
    const cs = getComputedStyle(el);
    const m = cs.transform && cs.transform !== "none" ? new DOMMatrix(cs.transform) : new DOMMatrix();
    return {
      opacity: parseFloat(cs.opacity),
      scale: Math.hypot(m.a, m.b),
      x: m.e,
      y: m.f,
      dash: parseFloat(cs.strokeDashoffset) || 0,
      dashed: !!cs.strokeDasharray && cs.strokeDasharray !== "none",
      box: el.getBoundingClientRect(),
      // The paint of the element (what a colour transition changes), as CSS property → value.
      paint: Object.fromEntries(RECOLOR_PROPS.map((p) => [p, cs.getPropertyValue(p)])),
    };
  };
  // A width (height) that grows from almost nothing, one edge staying put: a bar filling or a line
  // growing. The PowerPoint equivalent is a wipe from that edge.
  const growth = (from, to) => {
    const a = from.box, b = to.box;
    if (b.width > 4 && a.width < b.width * 0.5 && Math.abs(a.height - b.height) < 2) return Math.abs(a.right - b.right) < 1 && Math.abs(a.left - b.left) >= 1 ? "left" : "right";
    if (b.height > 4 && a.height < b.height * 0.5 && Math.abs(a.width - b.width) < 2) return Math.abs(a.bottom - b.bottom) < 1 && Math.abs(a.top - b.top) >= 1 ? "up" : "down";
    return null;
  };
  for (const a of onSlide) { try { a.pause(); a.currentTime = 0; } catch (_) { /* ignore */ } }
  const before = new Map([...timing.keys()].map((el) => [el, read(el)]));
  for (const a of onSlide) {
    try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch (_) { /* ignore */ }
  }
  const els = [...timing.keys()].sort((p, q) => (p.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const entrances = [];
  for (const el of els) {
    if (entrances.length >= max) break;
    const from = before.get(el);
    const to = read(el);
    const fade = from.opacity < to.opacity - 0.05;
    const draw = from.dashed && Math.abs(from.dash - to.dash) > 0.001;
    const scale = to.scale > 0 ? from.scale / to.scale : 1;
    const grows = !fade && !draw ? growth(from, to) : null;
    // Colours that change once (a step turning green, a toggle switching on): the element's
    // starting state stays in the background and its final state fades in over it.
    const b = to.box;
    const recolor = !fade && !draw && !grows && !(scale < 0.5) && JSON.stringify(from.paint) !== JSON.stringify(to.paint) && b.width * b.height < 0.4 * window.innerWidth * window.innerHeight;
    if (!fade && !draw && !grows && !recolor && !(scale < 0.5)) continue; // visible from the start: not an entrance
    // Its starting paint, kept for the background capture (a finished transition is gone by then).
    if (recolor) el.setAttribute("data-ipx-recolor", JSON.stringify(from.paint));
    let wipe = grows;
    if (draw && typeof el.getTotalLength === "function") {
      const len = el.getTotalLength();
      const p0 = el.getPointAtLength(0), p1 = el.getPointAtLength(len);
      const sign = from.dash > to.dash ? 1 : -1; // positive offset draws from the path's start
      const dx = (p1.x - p0.x) * sign, dy = (p1.y - p0.y) * sign;
      wipe = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up";
    }
    const { start, end } = timing.get(el);
    el.setAttribute("data-ipx-layer", String(entrances.length));
    entrances.push({
      delay: Math.round(start),
      duration: Math.round(end - start),
      fade: fade || recolor || (draw && !wipe),
      ...(recolor ? { recolor: true } : {}),
      wipe,
      dx: Math.abs(from.x - to.x) > 0.5 ? from.x - to.x : 0,
      dy: Math.abs(from.y - to.y) > 0.5 ? from.y - to.y : 0,
      // A bar growing from one edge (scaleX(0) → 1) is its wipe alone: read as a uniform scale it
      // would also grow out of a dot in its middle, in height too.
      scale: !grows && Math.abs(scale - 1) > 0.01 ? Math.max(0.01, scale) : 1,
    });
  }
  // Endless loops: what each one moves over a cycle, sampled. Its element becomes a layer (or the
  // loop joins the element's entrance layer) and gets a repeating PowerPoint effect.
  const stageEl = document.getElementById("ipx-stage");
  const k = stageEl ? stageEl.getBoundingClientRect().width / 1600 || 1 : 1;
  // Each loop source moves its own clock: CSS animations through currentTime, SMIL through its
  // SVG's clock (paused, then set), which the Web Animations list does not include.
  const sources = new Map(); // element -> { period, at(t), reset(), alternate }
  const cssByEl = new Map();
  for (const a of onSlide) {
    if (Number.isFinite(a.effect.getComputedTiming().activeDuration)) continue;
    const list = cssByEl.get(a.effect.target) || [];
    list.push(a);
    cssByEl.set(a.effect.target, list);
  }
  const startOf = (a) => Math.max(0, Number(a.effect.getTiming().delay) || 0);
  for (const [el, anims] of cssByEl) {
    const period = Math.max(...anims.map((a) => Number(a.effect.getComputedTiming().duration) || 0));
    sources.set(el, {
      period,
      begin: Math.max(...anims.map(startOf)), // a staggered loop starts at its own CSS delay
      alternate: anims.some((a) => /alternate/.test(a.effect.getComputedTiming().direction || "")),
      at: (t) => anims.forEach((a) => { try { a.currentTime = startOf(a) + (t % (Number(a.effect.getComputedTiming().duration) || period)); } catch (_) { /* ignore */ } }),
      reset: () => anims.forEach((a) => { try { a.pause(); a.currentTime = startOf(a); } catch (_) { /* ignore */ } }),
    });
  }
  const SMIL = "animate,animateMotion,animateTransform,set";
  const endless = (n) => /indefinite/.test(n.getAttribute("repeatCount") || "") || n.getAttribute("repeatDur") === "indefinite";
  for (const anim of slide.querySelectorAll(SMIL)) {
    if (!endless(anim)) continue;
    const el = anim.targetElement || anim.parentElement;
    const svg = el && (el.ownerSVGElement || (el.tagName.toLowerCase() === "svg" ? el : null));
    if (!svg || typeof svg.setCurrentTime !== "function" || sources.has(el)) continue;
    // The SVG's clock is paused for good: set past the end of its one-time SMIL animations (a
    // stroke drawing in), so they show their finished state as the settled slide does.
    let period = 0, begin = 0;
    for (const n of svg.querySelectorAll(SMIL)) {
      let start = 0, dur = 0;
      try { start = n.getStartTime() * 1000; } catch (_) { /* not started */ }
      try { dur = n.getSimpleDuration() * 1000; } catch (_) { /* no simple duration */ }
      if (!endless(n)) begin = Math.max(begin, start + dur * (Number(n.getAttribute("repeatCount")) || 1));
      else if ((n.targetElement || n.parentElement) === el) { period = Math.max(period, dur); begin = Math.max(begin, start); }
    }
    sources.set(el, {
      period,
      begin: 0, // the SVG clock counts from page load: not a delay of this slide
      alternate: false,
      at: (t) => { svg.pauseAnimations(); svg.setCurrentTime((begin + t) / 1000); },
      reset: () => { svg.pauseAnimations(); svg.setCurrentTime(begin / 1000); },
    });
  }
  const loopEls = [...sources.keys()].sort((p, q) => (p.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  let added = 0;
  for (const el of loopEls) {
    const layerAt = el.getAttribute("data-ipx-layer");
    if (layerAt === null && (entrances.length >= max || added >= maxLoops)) continue;
    const { period, at, reset, alternate, begin: loopBegin } = sources.get(el);
    if (!(period >= 200)) { reset(); continue; }
    const clips = [];
    for (let p = el.parentElement; p && p !== slide && slide.contains(p); p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflow !== "visible" || cs.overflowX !== "visible" || cs.overflowY !== "visible" || (cs.clipPath && cs.clipPath !== "none")) clips.push(p.getBoundingClientRect());
    }
    const samples = [];
    for (let s = 0; s <= LOOP_SAMPLES; s++) {
      at(s === LOOP_SAMPLES ? period - 0.5 : (s * period) / LOOP_SAMPLES);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const m = cs.transform && cs.transform !== "none" ? new DOMMatrix(cs.transform) : new DOMMatrix();
      samples.push({ x: (r.left + r.width / 2) / k, y: (r.top + r.height / 2) / k, box: r, angle: (Math.atan2(m.b, m.a) * 180) / Math.PI, scale: Math.hypot(m.a, m.b), opacity: parseFloat(cs.opacity), dash: parseFloat(cs.strokeDashoffset) || 0, paint: RECOLOR_PROPS.map((p) => cs.getPropertyValue(p)).join("|") });
    }
    // A short opacity pulse between two even samples (a 0.7 s flash in an 18 s cycle) is lost
    // or flattened: the opacity is also read at each CSS keyframe of the cycle.
    let opacityAt = null;
    const keyTimes = [];
    for (const a of cssByEl.get(el) || []) {
      const dur = Number(a.effect.getComputedTiming().duration) || 0;
      if (!(dur > 0)) continue;
      let frames = [];
      try { frames = a.effect.getKeyframes(); } catch (_) { /* none */ }
      for (const f of frames) {
        if (!("opacity" in f) || !(f.computedOffset > 0 && f.computedOffset < 1)) continue;
        for (let t = f.computedOffset * dur; t < period; t += dur) keyTimes.push(t / period);
      }
    }
    if (keyTimes.length) {
      const times = [...Array.from({ length: LOOP_SAMPLES + 1 }, (_, s) => s / LOOP_SAMPLES), ...keyTimes]
        .sort((p, q) => p - q)
        .filter((t, j, all) => j === 0 || t - all[j - 1] > 0.002);
      const values = times.map((t) => { at(t >= 1 ? period - 0.5 : t * period); return parseFloat(getComputedStyle(el).opacity); });
      opacityAt = { times, values };
    }
    reset();
    // A loop that leaves a clipping box (a sheen across a card) cannot be clipped in PowerPoint.
    const clipped = clips.some((c) => samples.some(({ box: b }) => b.left < c.left - 2 || b.top < c.top - 2 || b.right > c.right + 2 || b.bottom > c.bottom + 2));
    const s0 = samples[0];
    if (clipped || s0.box.width * s0.box.height > 0.6 * 1600 * 900 * k * k || !(s0.box.width > 0 && s0.box.height > 0)) continue;
    const pts = samples.map((q) => ({ x: q.x - s0.x, y: q.y - s0.y }));
    const moves = pts.some((q) => Math.hypot(q.x, q.y) > 1.5);
    // Angles unwrapped across samples, so a full turn reads as 360°.
    const angles = [0];
    for (let s = 1; s < samples.length; s++) {
      let d = samples[s].angle - samples[s - 1].angle;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      angles.push(angles[s - 1] + d);
    }
    const turn = angles[angles.length - 1];
    // Dashes flowing round a circle look the same as the circle turning: dash travel over the
    // circumference, clockwise when the offset decreases.
    let ringTurn = 0;
    if (el.tagName.toLowerCase() === "circle" && el.r && getComputedStyle(el).strokeDasharray !== "none") {
      const travel = samples[samples.length - 1].dash - s0.dash;
      const circumference = 2 * Math.PI * el.r.baseVal.value;
      if (circumference > 0 && Math.abs(travel) > 0.5) ringTurn = (-travel / circumference) * 360;
    }
    const spin = Math.abs(turn) > 300 ? Math.sign(turn) * 360 : ringTurn;
    const swingAt = angles.reduce((b, v, s) => (Math.abs(v) > Math.abs(angles[b]) ? s : b), 0);
    const swing = !spin && Math.abs(angles[swingAt]) > 4 ? angles[swingAt] : 0;
    let ratios = samples.map((q) => (s0.scale > 0 ? q.scale / s0.scale : 1));
    // A size that changes without a transform (an SVG radius, a width): the box, when nothing turns.
    if (ratios.every((v) => Math.abs(v - 1) < 0.01) && !spin && !angles.some((v) => Math.abs(v) > 1)) {
      const area0 = s0.box.width * s0.box.height;
      ratios = samples.map((q) => (area0 > 0 ? Math.sqrt((q.box.width * q.box.height) / area0) : 1));
    }
    const scaleAt = ratios.reduce((b, v, s) => (Math.abs(v - 1) > Math.abs(ratios[b] - 1) ? s : b), 0);
    const scale = Math.abs(ratios[scaleAt] - 1) > 0.03 ? ratios[scaleAt] : 1;
    const opacities = samples.map((q) => q.opacity);
    const fades = Math.max(...opacities) - Math.min(...opacities) > 0.05;
    if (!moves && !spin && !swing && scale === 1 && !fades) {
      // Colour only (a node flashing mint in turn): a picture of its brightest state over the
      // element, its transparency following how far the colours are from the start.
      const nums = (str) => (String(str).match(/-?\d+(\.\d+)?/g) || []).map(Number);
      const base = nums(s0.paint);
      const dist = samples.map((q) => { const v = nums(q.paint); return v.length !== base.length ? 255 : v.reduce((t, x, j) => t + Math.abs(x - base[j]), 0); });
      const peakAt = dist.reduce((b, v, j) => (v > dist[b] ? j : b), 0);
      if (!(dist[peakAt] > 30) || el.closest("svg") && el.tagName.toLowerCase() === "svg") continue; // no PowerPoint equivalent
      const loop = { period: Math.round(period), begin: Math.round(loopBegin || 0), alternate, path: null, spin: 0, swing: 0, swingAt: 0, scale: 1, scaleAt: 0, scales: null, opacity: dist.map((v) => v / dist[peakAt]), glow: true };
      if (layerAt !== null) continue; // an entering element keeps its entrance; no flash then
      // In SVG, what is drawn over a shape (a node's number) is a sibling: the flash takes the
      // shape's small group, so the number stays on top.
      let target = el;
      const g = el.parentElement;
      if (el instanceof SVGGeometryElement && g && g.tagName.toLowerCase() === "g" && !g.hasAttribute("data-ipx-layer")) {
        const gb = g.getBoundingClientRect();
        if (gb.width <= s0.box.width * 1.6 + 2 && gb.height <= s0.box.height * 1.6 + 2) target = g;
      }
      const startPaint = Object.fromEntries(RECOLOR_PROPS.map((p) => [p, getComputedStyle(target).getPropertyValue(p)]));
      target.setAttribute("data-ipx-recolor", JSON.stringify(startPaint)); // its normal state is drawn around it
      target.setAttribute("data-ipx-glow", String(Math.round((peakAt / LOOP_SAMPLES) * period)));
      target.setAttribute("data-ipx-layer", String(entrances.length));
      entrances.push({ delay: 0, duration: 0, fade: false, wipe: null, dx: 0, dy: 0, scale: 1, still: true, recolor: true, glow: true, loop });
      added++;
      continue;
    }
    const loop = {
      period: Math.round(period),
      begin: Math.round(loopBegin || 0),
      alternate,
      path: moves ? pts : null,
      spin,
      swing,
      swingAt: swingAt / LOOP_SAMPLES,
      scale,
      scaleAt: scaleAt / LOOP_SAMPLES,
      scales: scale !== 1 ? ratios : null, // the pulse's shape (a quick peak, then a rest)
      opacity: fades ? (opacityAt ? opacityAt.values : opacities) : null,
      opacityAt: fades && opacityAt ? opacityAt.times : null, // when each opacity holds (fractions of the cycle); null = even steps
    };
    if (fades) el.setAttribute("data-ipx-loop-fade", "");
    if (layerAt !== null) {
      entrances[Number(layerAt)].loop = loop;
      continue;
    }
    el.setAttribute("data-ipx-layer", String(entrances.length));
    entrances.push({ delay: 0, duration: 0, fade: false, wipe: null, dx: 0, dy: 0, scale: 1, still: true, loop });
    added++;
  }
  // A nested element cannot show before the element it sits in; a loop starts once both are in.
  const outerOf = (i) => {
    const el = slide.querySelector(`[data-ipx-layer="${i}"]`);
    const outer = el && el.parentElement && el.parentElement.closest("[data-ipx-layer]");
    return outer ? Number(outer.getAttribute("data-ipx-layer")) : -1;
  };
  // Outer layers first, so a chain of nested layers takes its timing from the top.
  const depth = (i) => { let d = 0; for (let o = outerOf(i); o >= 0 && d < 50; o = outerOf(o)) d++; return d; };
  const order = entrances.map((_, i) => i).sort((p, q) => depth(p) - depth(q));
  for (const i of order) {
    const e = entrances[i];
    const oi = outerOf(i);
    const o = oi >= 0 ? entrances[oi] : null;
    if (o) e.delay = Math.max(e.delay, o.delay);
    // A layer that is only there for its loop enters with the element it sits in (not before it).
    // Unless the loop starts invisible (a highlight at opacity 0 that flashes in turn, its CSS
    // delay held at the first keyframe): it then waits, hidden, for its loop, like a flash.
    if (e.still && !e.glow && e.loop && e.loop.opacity && e.loop.opacity[0] < 0.05) e.hiddenTillLoop = true;
    if (e.still && !e.glow && !e.hiddenTillLoop && o && !o.still) Object.assign(e, { delay: o.delay, duration: o.duration, fade: true, wipe: null, dx: o.dx, dy: o.dy, scale: 1, still: false });
    if (e.loop) e.loop.at = Math.max(e.delay + e.duration, o ? o.delay + o.duration : 0, e.loop.begin || 0);
    // A flash shows only through its loop: it appears (fully transparent) when the loop starts.
    if (e.glow) Object.assign(e, { delay: e.loop.at, duration: 100, fade: true, still: false });
    // It appears at once (no fade to full opacity before its loop takes over: that blinks).
    if (e.hiddenTillLoop) Object.assign(e, { delay: e.loop.at, duration: 1, fade: false, wipe: null, dx: 0, dy: 0, scale: 1, appear: true, still: false });
    // A colour change inside an entering element: its starting state comes in with that element
    // (drawn in that element's picture), not in the background from the first frame.
    const el = slide.querySelector(`[data-ipx-layer="${i}"]`);
    if (e.recolor && el && oi >= 0) el.setAttribute("data-ipx-recolor-in", String(oi));
  }
  // A chase (loops of the same length, staggered by their CSS delays: each node 0.8 s after the
  // last) whose loops must wait for their elements waits whole cycles, so they stay in step.
  const loops = entrances.filter((e) => e.loop && e.loop.period > 0);
  for (const e of loops) {
    const chase = loops.some((x) => x !== e && x.loop.period === e.loop.period && (x.loop.begin || 0) !== (e.loop.begin || 0));
    const b = e.loop.begin || 0;
    if (chase && e.loop.at > b) e.loop.at = b + Math.ceil((e.loop.at - b) / e.loop.period) * e.loop.period;
    if (e.glow || e.hiddenTillLoop) e.delay = e.loop.at; // a flash appears when its loop starts
  }
  return entrances;
}

/**
 * Runs in the page around one layer's picture: a flash layer (data-ipx-glow = its brightest
 * moment, ms into the cycle) is drawn at that moment (`on`), then put back at its start.
 */
function glowPeak({ n, on }) {
  const el = document.querySelector(`[data-ipx-layer="${n}"][data-ipx-glow]`);
  if (!el) return;
  const peak = Number(el.getAttribute("data-ipx-glow")) || 0;
  for (const a of el.getAnimations({ subtree: true })) {
    try {
      if (Number.isFinite(a.effect.getComputedTiming().activeDuration)) continue;
      const start = Math.max(0, Number(a.effect.getTiming().delay) || 0);
      a.pause();
      a.currentTime = start + (on ? peak : 0);
    } catch (_) { /* ignore */ }
  }
}

/**
 * Runs in the page around the background / slide-art capture: elements whose colours change
 * (data-ipx-recolor, holding their starting paint as measured when the slide was entered) show
 * that paint there as inline styles (`start` true), removed again afterwards.
 */
function recolorStart(arg) {
  // `arg`: true / false, or { start, sel, show } for the elements drawn in one layer's picture.
  const start = typeof arg === "object" ? arg.start : arg;
  const sel = (typeof arg === "object" && arg.sel) || "[data-ipx-recolor]";
  document.querySelectorAll(sel).forEach((el) => {
    if (typeof arg === "object" && arg.show) { if (start) el.setAttribute("data-ipx-recolor-show", ""); else el.removeAttribute("data-ipx-recolor-show"); }
    if (start) {
      let paint = {};
      try { paint = JSON.parse(el.getAttribute("data-ipx-recolor") || "{}"); } catch (_) { /* none */ }
      el.setAttribute("data-ipx-recolor-style", el.getAttribute("style") || "");
      for (const [prop, value] of Object.entries(paint)) el.style.setProperty(prop, value, "important");
    } else if (el.hasAttribute("data-ipx-recolor-style")) {
      const before = el.getAttribute("data-ipx-recolor-style");
      if (before) el.setAttribute("style", before); else el.removeAttribute("style");
      el.removeAttribute("data-ipx-recolor-style");
    }
  });
}

/**
 * Runs inside the deck page once the slide has settled: each tagged layer's box
 * (stage px, padded for shadows / glows, clamped to the stage), or null if empty.
 */
function measureLayers({ count, pad, width, height }) {
  return Array.from({ length: count }, (_, i) => document.querySelector(`[data-ipx-layer="${i}"]`))
    .map((el) => {
      if (!el) return null; // taken over by a scripted unit
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (const n of [el, ...el.querySelectorAll("*")]) {
        const q = n.getBoundingClientRect();
        if (!q.width && !q.height) continue;
        l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
      }
      if (!(r >= l && b >= t)) return null; // (a straight line is 0 px wide or tall)
      l = Math.max(0, Math.floor(l - pad)); t = Math.max(0, Math.floor(t - pad));
      r = Math.min(width, Math.ceil(r + pad)); b = Math.min(height, Math.ceil(b + pad));
      return r - l < 2 || b - t < 2 ? null : { x: l, y: t, w: r - l, h: b - t };
    });
}

/**
 * Runs inside the deck page: the active slide's videos that can be embedded — the
 * file (data: URL, or fetched and turned into one) and where the picture shows
 * (an object-fit:contain video letterboxes inside its box). Each is tagged
 * data-ipx-video-at so its cover can be captured before it is hidden.
 */
async function collectVideos({ maxBytes }) {
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide) return [];
  const toDataUrl = async (src) => {
    if (/^data:video\//i.test(src)) return src;
    const res = await fetch(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size > maxBytes) return null;
    return await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === "string" && /^data:video\//i.test(r.result) ? r.result : null);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
  };
  const out = [];
  const videos = Array.from(slide.querySelectorAll("video"));
  for (let k = 0; k < videos.length; k++) {
    const v = videos[k];
    const src = v.currentSrc || v.getAttribute("src") || (v.querySelector("source[src]") || {}).src || "";
    if (!src) continue;
    if (!v.videoWidth && v.readyState < 1) {
      await new Promise((r) => { v.addEventListener("loadedmetadata", r, { once: true }); setTimeout(r, 4000); });
    }
    const b = v.getBoundingClientRect();
    if (b.width < 4 || b.height < 4) continue;
    let x = b.left, y = b.top, w = b.width, h = b.height;
    const fit = getComputedStyle(v).objectFit;
    if ((fit === "contain" || fit === "scale-down") && v.videoWidth && v.videoHeight) {
      const s = Math.min(w / v.videoWidth, h / v.videoHeight, fit === "scale-down" ? 1 : Infinity);
      const vw = v.videoWidth * s, vh = v.videoHeight * s;
      x += (w - vw) / 2; y += (h - vh) / 2; w = vw; h = vh;
    }
    let data = null;
    try { data = await toDataUrl(src); } catch (_) { data = null; }
    if (!data) continue; // stays as the picture in the slide's screenshot
    // Playing now (the slide started it): PowerPoint starts it with the slide too.
    const playing = !v.paused && !v.ended;
    // The cover: the poster (or first frame), without the browser's controls.
    v.pause();
    v.removeAttribute("controls");
    v.controls = false;
    v.load();
    await new Promise((r) => { v.addEventListener("loadeddata", r, { once: true }); setTimeout(r, 3000); });
    v.setAttribute("data-ipx-video-at", String(k));
    out.push({ k, x, y, w, h, data, playing, loop: v.loop, muted: v.muted || v.hasAttribute("muted"), label: v.getAttribute("aria-label") || v.getAttribute("title") || "" });
  }
  return out;
}

/** The active slide's videos with their cover pictures; then they are hidden from the screenshots. */
async function captureVideos(page) {
  const videos = await page.evaluate(collectVideos, { maxBytes: MAX_VIDEO_BYTES });
  for (const v of videos) {
    const clip = { x: Math.max(0, v.x), y: Math.max(0, v.y), width: Math.min(STAGE.width - Math.max(0, v.x), v.w), height: Math.min(STAGE.height - Math.max(0, v.y), v.h) };
    v.cover = Buffer.from(await page.screenshot({ type: "png", clip }));
  }
  await page.evaluate(() => document.querySelectorAll("[data-ipx-video-at]").forEach((n) => {
    n.setAttribute("data-ipx-video", "");
    n.removeAttribute("data-ipx-video-at");
  }));
  return videos;
}

/**
 * Background without the layers, then each layer alone on transparency. Editable exports pass
 * `painted` (layers that still draw something without their text) and keep every entrance,
 * with `image` null where there is no picture, so text-only layers still animate (R8); they
 * take no background (the slide art is captured in regions) and store an opaque layer as JPEG.
 */
async function captureLayers(page, entrances, painted = null, editable = false) {
  if (!editable) await page.evaluate(() => document.documentElement.classList.add("ipx-still")); // see captureEditable
  const boxes = await page.evaluate(editable ? layerBoxes : measureLayers, { count: entrances.length, pad: LAYER_PAD, ...STAGE });
  const all = entrances.map((e, i) => ({ ...e, ...(boxes[i] || {}), index: i, image: null }));
  const layers = painted ? all : all.filter((l, i) => boxes[i]);
  let background = null;
  if (!editable) {
    await page.evaluate(() => document.documentElement.classList.add("ipx-bg"));
    await page.evaluate(recolorStart, true);
    background = Buffer.from(await page.screenshot({ type: "jpeg", quality: JPEG_QUALITY }));
    await page.evaluate(recolorStart, false);
    await page.evaluate(() => document.documentElement.classList.remove("ipx-bg"));
  }
  await page.evaluate(() => document.documentElement.classList.add("ipx-isolate"));
  for (const layer of layers) {
    if (!boxes[layer.index] || (painted && !painted[layer.index])) continue;
    await page.evaluate((n) => document.querySelector(`[data-ipx-layer="${n}"]`).setAttribute("data-ipx-solo", ""), layer.index);
    // Colour changes inside this layer: drawn here in their starting colours (they fade to their
    // final state as layers of their own).
    const inside = { sel: `[data-ipx-recolor-in="${layer.index}"]`, show: true };
    await page.evaluate(recolorStart, { ...inside, start: true });
    await page.evaluate(glowPeak, { n: layer.index, on: true });
    const clip = { x: layer.x, y: layer.y, width: layer.w, height: layer.h };
    layer.format = editable && boxes[layer.index].opaque ? "jpeg" : "png";
    layer.image = Buffer.from(await page.screenshot(layer.format === "jpeg" ? { type: "jpeg", quality: EDITABLE_JPEG_QUALITY, clip } : { type: "png", omitBackground: true, clip }));
    if (editable && layer.format === "png") Object.assign(layer, await compactPicture(page, layer.image));
    await page.evaluate(glowPeak, { n: layer.index, on: false });
    await page.evaluate(recolorStart, { ...inside, start: false });
    await page.evaluate(() => document.querySelectorAll("[data-ipx-solo]").forEach((n) => n.removeAttribute("data-ipx-solo")));
  }
  await page.evaluate(() => document.documentElement.classList.remove("ipx-isolate"));
  if (!editable) await page.evaluate(() => document.documentElement.classList.remove("ipx-still"));
  return { background, layers };
}

/**
 * Editable capture of the settled slide (research R3–R11): measure the text (with the top bar and
 * rail), place original pictures natively, then — text hidden, frame hidden — take the slide's
 * art in regions and each layer alone. `after` runs before the classes are removed (demo slides:
 * the finished picture).
 */
async function captureEditable(page, entrances, usable, after = null) {
  // The slide has settled: no transition may replay the capture's own temporary changes
  // (an element with a delayed `transition: visibility` stays hidden for seconds after an
  // isolated picture, and then is not captured at all).
  await page.evaluate(() => document.documentElement.classList.add("ipx-still"));
  const text = await page.evaluate(collectText, { chrome: true });
  const allNatives = await page.evaluate(nativePictures, { usable });
  const { shapes: allShapes, notes: shapeNotes } = await page.evaluate(collectShapes);
  const allSvgs = await page.evaluate(collectSvgs, { maxBytes: MAX_SVG_BYTES });
  // Stacking order: what cannot be placed natively at the right depth goes back into the pictures.
  const dropped = await page.evaluate(zGuard);
  const natives = allNatives.filter((_, k) => !dropped.natives.includes(k));
  const shapes = allShapes.filter((_, k) => !dropped.shapes.includes(k));
  const svgs = allSvgs.filter((s) => !dropped.svgs.includes(s.k));
  // The slide's own background (whole stage, under everything): one picture at the bottom.
  let backdrop = null;
  if (dropped.backdrops) {
    await page.evaluate(() => document.documentElement.classList.add("ipx-backdrop"));
    const shot = Buffer.from(await page.screenshot({ type: "png", clip: { x: 0, y: 0, ...STAGE } }));
    await page.evaluate(() => document.documentElement.classList.remove("ipx-backdrop"));
    backdrop = { x: 0, y: 0, w: STAGE.width, h: STAGE.height, ...(await compactPicture(page, shot)) };
  }
  // Each SVG piece's PNG fallback, taken alone before the SVGs are hidden from the other pictures (R16).
  for (const { k, pieces } of svgs) {
    for (const piece of pieces) {
      await page.evaluate(soloSvgPiece, { k, child: piece.child, layer: piece.layer });
      piece.png = Buffer.from(await page.screenshot({ type: "png", omitBackground: true, clip: { x: piece.x, y: piece.y, width: piece.w, height: piece.h } }));
      await page.evaluate(unsoloSvgPiece);
    }
  }
  await page.evaluate(freezeFrame);
  await page.evaluate(() => document.documentElement.classList.add("ipx-notext", "ipx-noframe", "ipx-noshape", "ipx-nobackdrop"));
  const painted = await page.evaluate(paintedLayers, { count: entrances.length });
  try {
    await page.evaluate(() => document.documentElement.classList.add("ipx-bg"));
    await page.evaluate(recolorStart, true);
    const regions = await page.evaluate(artRegions, { pad: LAYER_PAD, gap: 24, ...STAGE });
    const art = [];
    for (const r of regions) {
      const clip = { x: r.x, y: r.y, width: r.w, height: r.h };
      const shot = Buffer.from(await page.screenshot(r.opaque ? { type: "jpeg", quality: EDITABLE_JPEG_QUALITY, clip } : { type: "png", omitBackground: true, clip }));
      art.push({ ...r, ...(r.opaque ? { image: shot, format: "jpeg" } : await compactPicture(page, shot)) });
    }
    await page.evaluate(recolorStart, false);
    await page.evaluate(() => document.documentElement.classList.remove("ipx-bg"));
    const { layers: captured } = await captureLayers(page, entrances, painted, true);
    // Stacked as the page paints them: a layer raised by its z-index (a progress line laid over
    // the cards it runs across) goes above layers that come after it in the page.
    const stack = await page.evaluate(layerStacking, captured.length ? Math.max(...captured.map((l) => l.index)) + 1 : 0);
    const layers = captured.map((l, k) => ({ l, k })).sort((a, b) => (stack[a.l.index] || 0) - (stack[b.l.index] || 0) || a.k - b.k).map(({ l }) => l);
    const extra = after ? await after() : null;
    return { art, layers, text, natives, shapes, shapeNotes, svgs, extra, backdrop };
  } finally {
    await page.evaluate(() => document.documentElement.classList.remove("ipx-notext", "ipx-noframe", "ipx-noshape", "ipx-nobackdrop", "ipx-bg", "ipx-still"));
  }
}

/**
 * Runs in the page: each entrance layer's stacking level on the slide — the z-index of its
 * outermost positioned ancestor (or itself) that sets one, below the slide; 0 when none does.
 * Layers in the same stacking context compare by it as the page paints them.
 */
function layerStacking(count) {
  const slide = document.querySelector(".ipx-slide.is-active");
  return Array.from({ length: count }, (_, i) => {
    const el = slide && slide.querySelector(`[data-ipx-layer="${i}"]`);
    let z = 0;
    for (let n = el; n && n !== slide; n = n.parentElement) {
      const cs = getComputedStyle(n);
      // z-index applies to positioned elements and to flex / grid items.
      const parent = n.parentElement && getComputedStyle(n.parentElement).display;
      const applies = cs.position !== "static" || /flex|grid/.test(parent || "");
      if (applies && cs.zIndex !== "auto") z = parseInt(cs.zIndex, 10) || 0;
    }
    return z;
  });
}

/**
 * Capture slide i: its background, its entrance layers and — when its script
 * plays a demo after it appears — the demo's segments (see pptx-timeline.cjs):
 * the slide is recorded once, then replayed and each segment's picture taken
 * at its moment. Editable (`opts.editable`): see captureEditable; a kept original
 * (007) is returned as its asset and place, nothing captured.
 */
async function captureSlide(page, i, opts = {}) {
  const editable = !!opts.editable;
  const usable = opts.usable || [];
  await page.evaluate(enterSlide, i);
  if (editable && (await page.evaluate((n) => { const s = document.querySelectorAll("#ipx-slides > section")[n]; return !!(s && s.classList.contains("ipx-original")); }, i))) {
    const notes = await page.evaluate(settleSlide, 200);
    const kept = await page.evaluate(keptOriginal, { usable });
    if (kept) return { kept, notes, layers: [], segments: [], videos: [], final: null, text: null, art: [], natives: [], shapes: [], shapeNotes: [], svgs: [] };
  }
  let entrances = await page.evaluate(collectEntrances, { max: MAX_LAYERS });
  const rec = await page.evaluate(recordTimeline, TIMELINE);
  if (!rec.scripted) {
    const notes = await page.evaluate(settleSlide, Math.max(0, SETTLE_MS - TIMELINE.graceMs));
    await page.evaluate(hideSweeps);
    const videos = await captureVideos(page);
    if (!editable) return { ...(await captureLayers(page, entrances)), segments: [], notes, videos };
    const shot = await captureEditable(page, entrances, usable);
    return { ...shot, segments: [], final: null, notes, videos };
  }
  const analysis = analyzeTimeline(rec);
  const { units, dropped, scrollers } = analysis;
  let segments = analysis.segments;

  // The replay runs on a clock the export drives: each demo picture is taken at
  // exactly its moment, with the demo holding still meanwhile.
  await page.evaluate(installClock);
  let shot, final, videos = [];
  try {
    await page.evaluate(enterSlide, i);
    entrances = await page.evaluate(collectEntrances, { max: MAX_LAYERS });
    await page.evaluate(markUnits, units, scrollers);
    // What the script changes inside a flash layer (a node turning "hit") is not a demo picture:
    // the flash keeps the node, and its final look is in the finished picture.
    const inFlash = await page.evaluate((ids) => ids.filter((id) => { const el = window.__ipxEls && window.__ipxEls[id]; return !!(el && el.closest("[data-ipx-glow]")); }), units);
    if (inFlash.length) segments = segments.filter((seg) => !inFlash.includes(seg.unit));
    // Everything else the script changes belongs to the demo: a colour change seen as the slide
    // was entered again (the script resetting its nodes and status) is not a layer of its own.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("[data-ipx-recolor]:not([data-ipx-glow])")) {
        if (/^u/.test(el.getAttribute("data-ipx-layer") || "") || el.closest('[data-ipx-layer^="u"]') || el.querySelector('[data-ipx-layer^="u"]')) {
          el.removeAttribute("data-ipx-recolor");
          el.removeAttribute("data-ipx-recolor-in");
        }
      }
    });
    await page.evaluate(hideSweeps);
    let clock = 0;
    for (const seg of [...segments].sort((a, b) => a.captureAt - b.captureAt)) {
      clock = Math.max(clock, seg.captureAt);
      await page.evaluate(advanceClock, clock);
      let box = await page.evaluate(soloUnit, { id: seg.unit, flash: seg.flash, pad: LAYER_PAD, ...STAGE });
      // Not showing yet (the recording saw it a little early): let the demo run on a bit.
      for (let tries = 0; box && !box.shown && tries < 5; tries++) {
        await page.evaluate(unsoloUnit);
        clock += 200;
        await page.evaluate(advanceClock, clock);
        box = await page.evaluate(soloUnit, { id: seg.unit, flash: seg.flash, pad: LAYER_PAD, ...STAGE });
      }
      if (box) {
        seg.image = Buffer.from(await page.screenshot({ type: "png", omitBackground: true, clip: { x: box.x, y: box.y, width: box.w, height: box.h } }));
        // Placed where the recording saw it (the replay can differ by a pixel or two).
        const dx = seg.flash ? 0 : seg.x - box.atX, dy = seg.flash ? 0 : seg.y - box.atY;
        Object.assign(seg, { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h });
      }
      await page.evaluate(unsoloUnit);
    }
    // Elements left out of the demo stay in the background: show them as the demo ends.
    if (dropped.length) await page.evaluate(advanceClock, Math.max(clock, rec.end));
    videos = await captureVideos(page);
    if (!editable) {
      shot = await captureLayers(page, entrances); // the rest of the slide does not change
      await page.evaluate(advanceClock, Math.max(clock, rec.end));
      final = Buffer.from(await page.screenshot({ type: "jpeg", quality: JPEG_QUALITY }));
    } else {
      // Editable: the finished state covers only the demo area, over the frame, so the static
      // text above it stays visible and editable (R9).
      shot = await captureEditable(page, entrances, usable, async () => {
        await page.evaluate(advanceClock, Math.max(clock, rec.end));
        const area = demoArea(segments);
        if (!area) return null;
        // Everything but the text (which goes on top as text boxes): native shapes, pictures and
        // the slide's backdrop lie under this picture, so it must show them, or a card in the
        // demo area would vanish when the demo ends.
        const SHOWN = ["ipx-noframe", "ipx-noshape", "ipx-nobackdrop"];
        await page.evaluate((c) => { document.documentElement.classList.remove(...c); document.documentElement.classList.add("ipx-shownative"); }, SHOWN);
        await page.evaluate(freezeFrame);
        const image = Buffer.from(await page.screenshot({ type: "jpeg", quality: EDITABLE_JPEG_QUALITY, clip: { x: area.x, y: area.y, width: area.w, height: area.h } }));
        await page.evaluate((c) => { document.documentElement.classList.add(...c); document.documentElement.classList.remove("ipx-shownative"); }, SHOWN);
        return { image, ...area };
      });
      final = shot.extra;
    }
  } finally {
    await page.evaluate(removeClock);
  }
  // Shown from the start but inside an element that enters: enter with it.
  for (const seg of segments) {
    const e = seg.layer != null ? entrances[seg.layer] : null;
    if (!seg.enter && e) seg.enter = { delay: e.delay, duration: e.duration, fade: true, wipe: null, dx: e.dx, dy: e.dy };
  }
  const notes = await page.evaluate(() => {
    const active = document.querySelector(".ipx-slide.is-active");
    return active ? active.innerText.replace(/\n{3,}/g, "\n\n").trim() : "";
  });
  return { ...shot, segments: segments.filter((s) => s.image), final, notes, videos };
}

/** The union box of a demo's pictures (stage px, clamped), or null when it has none. */
function demoArea(segments) {
  const boxes = segments.filter((s) => s.image && s.w && s.h);
  if (!boxes.length) return null;
  const l = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x))));
  const t = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y))));
  const r = Math.min(STAGE.width, Math.ceil(Math.max(...boxes.map((b) => b.x + b.w))));
  const b = Math.min(STAGE.height, Math.ceil(Math.max(...boxes.map((q) => q.y + q.h))));
  return r - l >= 2 && b - t >= 2 ? { x: l, y: t, w: r - l, h: b - t } : null;
}

/** The frame common to every slide (background, glows held still, grid), for the slide master (R10). */
async function captureFrame(page) {
  await page.evaluate(() => {
    document.documentElement.classList.add("ipx-frame");
    const stage = document.getElementById("ipx-stage");
    if (stage && stage.classList.contains("ipx-showing-original")) { stage.classList.remove("ipx-showing-original"); stage.setAttribute("data-ipx-was-original", ""); }
  });
  await page.evaluate(freezeFrame);
  const image = Buffer.from(await page.screenshot({ type: "jpeg", quality: EDITABLE_JPEG_QUALITY }));
  await page.evaluate(() => {
    document.documentElement.classList.remove("ipx-frame");
    const stage = document.getElementById("ipx-stage");
    if (stage && stage.hasAttribute("data-ipx-was-original")) { stage.classList.add("ipx-showing-original"); stage.removeAttribute("data-ipx-was-original"); }
  });
  return image;
}

/** An SVG larger than this (serialized) stays a picture (R16). */
const MAX_SVG_BYTES = 2 * 1024 * 1024;

/** Runs in the page: show only one SVG piece (the static rest of SVG k, or its animated child layer). */
function soloSvgPiece({ k, child, layer }) {
  document.documentElement.classList.add("ipx-isolate");
  const svg = document.querySelector(`[data-ipx-svg="${k}"]`);
  const target = svg && (child ? svg.querySelector(`[data-ipx-layer="${layer}"]`) : svg);
  if (target) target.setAttribute("data-ipx-solo", "");
}

/** Runs in the page: undo soloSvgPiece. */
function unsoloSvgPiece() {
  document.querySelectorAll("[data-ipx-solo]").forEach((n) => n.removeAttribute("data-ipx-solo"));
  document.documentElement.classList.remove("ipx-isolate");
}

/** PNGs at least this big are checked for transparency; fully opaque ones become JPEG (R11). */
const OPAQUE_CHECK_BYTES = 50 * 1024;

/** An editable picture: PNG, or JPEG when the PNG turns out to have no transparent pixel. */
async function compactPicture(page, png) {
  if (png.length < OPAQUE_CHECK_BYTES) return { image: png, format: "png" };
  const jpeg = await page.evaluate(jpegIfOpaque, { png: png.toString("base64"), quality: EDITABLE_JPEG_QUALITY / 100 }).catch(() => null);
  if (!jpeg) return { image: png, format: "png" };
  const image = Buffer.from(jpeg, "base64");
  return image.length < png.length ? { image, format: "jpeg" } : { image: png, format: "png" };
}

/** Device pixels per stage px: 2× for Pixel-exact (unchanged), 1.2× (1920×1080) for Editable (R11). */
const SCALE = { pixel: 2, editable: 1.2 };

/** Open the deck in a page sized to the stage; resolves with the slide count. */
async function openDeck(browser, html, scale = SCALE.pixel) {
  const page = await browser.newPage();
  await page.setViewport({ ...STAGE, deviceScaleFactor: scale });
  // "load" includes the Google Fonts stylesheet; offline, fonts fall back after the timeout.
  await page.setContent(html, { waitUntil: "load", timeout: 60000 }).catch(() => {});
  await page.addStyleTag({ content: CAPTURE_CSS + EDITABLE_CSS });
  await page.evaluate(instantScroll);
  await page.evaluate(trackTimers);
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  });
  const count = await page.evaluate(() => (window.ipx ? document.querySelectorAll("#ipx-slides > section").length : -1));
  if (count < 0) throw new Error("This is not a StoryMotion deck (the slide runtime did not start).");
  return { page, count };
}

/**
 * Capture every slide of an exported deck, reporting progress as
 * onProgress({ done, total }). Resolves in slide order with
 * [{ background: Buffer (jpeg), layers: [{ image: Buffer (png), x, y, w, h, delay, duration, fade, wipe, dx, dy, scale }], notes }];
 * editable captures (`editable`, `usable` asset ids) carry art, natives and text instead of a
 * background, and the array carries `frame` (the master picture).
 *
 * Each parallel worker gets its own browser: headless Chrome only runs
 * animation frames in the foreground tab, so tabs sharing a browser stall.
 */
async function captureSlides(html, signal, onProgress = () => {}, { editable = false, usable = [] } = {}) {
  const puppeteer = require("puppeteer-core");
  const executablePath = findBrowser();
  const scale = editable ? SCALE.editable : SCALE.pixel;
  const browsers = [];
  const launch = async () => {
    const browser = await puppeteer.launch({
      executablePath,
      headless: true,
      protocolTimeout: 120000, // a slide that never settles fails the export instead of hanging it
      args: ["--hide-scrollbars"],
    });
    browsers.push(browser);
    if (signal?.aborted) await browser.close();
    return browser;
  };
  // Closing a browser that holds a large deck can hang: give it a few seconds, then kill it.
  const closeAll = () =>
    Promise.all(browsers.map(async (b) => {
      const proc = b.process();
      await Promise.race([b.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
      if (proc && proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
    }));
  signal?.addEventListener("abort", closeAll);
  try {
    const first = await openDeck(await launch(), html, scale);
    const total = first.count;
    if (total === 0) throw new Error("The deck has no ready slides to export.");
    const shots = new Array(total);
    if (editable) shots.frame = await captureFrame(first.page);
    let next = 0;
    let done = 0;
    onProgress({ done, total });
    const worker = async (page) => {
      while (next < total) {
        if (signal?.aborted) throw new ExportAbortError("export cancelled");
        const i = next++;
        shots[i] = await captureSlide(page, i, { editable, usable });
        onProgress({ done: ++done, total });
      }
    };
    const extra = Math.min(CONCURRENCY, total) - 1;
    const more = await Promise.all(Array.from({ length: extra }, async () => (await openDeck(await launch(), html, scale)).page));
    await Promise.all([first.page, ...more].map(worker));
    return shots;
  } catch (e) {
    if (signal?.aborted) throw new ExportAbortError("export cancelled");
    throw e;
  } finally {
    signal?.removeEventListener("abort", closeAll);
    closeAll(); // in the background: the slides are captured, don't hold up the file
  }
}

/**
 * Wipe for a stroke that draws in the given direction: PowerPoint names the
 * edge it starts from (presetSubtype 1 top, 2 right, 4 bottom, 8 left) and
 * pairs each with a filter, as PowerPoint itself writes them.
 */
const WIPES = {
  right: { subtype: 8, filter: "wipe(left)" },
  left: { subtype: 2, filter: "wipe(right)" },
  down: { subtype: 1, filter: "wipe(up)" },
  up: { subtype: 4, filter: "wipe(down)" },
};

/** "#ppt_x+0.01234" style offset from a property's resting value. */
const offset = (attr, v) => `#${attr}${v < 0 ? "-" : "+"}${Math.abs(v).toFixed(5)}`;

/** Motion path coordinates: 1/100000 of the slide, as PowerPoint writes them. */
const pathUnit = (px, size) => Math.round((px / size) * 100000);

/**
 * PowerPoint animation markup for one slide. All effects start automatically
 * when the slide starts (one group, each with its own delay). `effects` is a
 * list of steps on pictures (ms, stage px):
 *   - entrance (default): { spid, delay, duration, fade, wipe, dx, dy, scale } —
 *     fade, a wipe for a drawn stroke / typing / growing, and the offset / scale
 *     travelled back to rest, decelerating like the HTML's ease-out;
 *   - { type: "path", spid, delay, duration, fromX, fromY, toX, toY } — a move,
 *     measured from the picture's original place (PowerPoint motion paths are
 *     not cumulative);
 *   - { type: "exit", spid, delay, duration } — fade out, then hidden.
 * Each step on the same picture gets the next build group, as PowerPoint does.
 */
function slideTimingXml(effects, media = []) {
  let id = 4; // 1–4: root, main sequence and the auto-start group below
  const groups = new Map();
  const target = (spid) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
  const move = (spid, attr, from, dur) =>
    `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${++id}" dur="${dur}" decel="100000" fill="hold"/>${target(spid)}` +
    `<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>` +
    `<p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#${attr}"/></p:val></p:tav></p:tavLst></p:anim>`;
  const filter = (spid, name, dur, transition = "in") =>
    `<p:animEffect transition="${transition}" filter="${name}"><p:cBhvr><p:cTn id="${++id}" dur="${dur}"/>${target(spid)}</p:cBhvr></p:animEffect>`;
  const visibility = (spid, value, at) =>
    `<p:set><p:cBhvr><p:cTn id="${++id}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${at}"/></p:stCondLst></p:cTn>${target(spid)}` +
    `<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${value}"/></p:to></p:set>`;
  const ordered = [...effects].sort((a, b) => a.delay - b.delay);
  const pars = ordered.map((step, i) => {
    if (step.type === "play") {
      // A video that starts with the slide (PowerPoint: Start Automatically).
      const grp = groups.get(step.spid) ?? 0;
      groups.set(step.spid, grp + 1);
      return (
        `<p:par><p:cTn id="${++id}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" grpId="${grp}" nodeType="${i === 0 ? "afterEffect" : "withEffect"}">` +
        `<p:stCondLst><p:cond delay="${Math.max(0, Math.round(step.delay))}"/></p:stCondLst><p:childTnLst>` +
        `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${++id}" dur="1" fill="hold"/>${target(step.spid)}</p:cBhvr></p:cmd>` +
        `</p:childTnLst></p:cTn></p:par>`
      );
    }
    const { spid, delay, duration, type = "entr" } = step;
    const dur = Math.max(100, Math.round(duration));
    const grp = groups.get(spid) ?? 0;
    groups.set(spid, grp + 1);
    // ids in document order, as PowerPoint writes them
    const head = (preset) =>
      `<p:par><p:cTn id="${++id}" ${preset} fill="hold" grpId="${grp}" nodeType="${i === 0 ? "afterEffect" : "withEffect"}">` +
      `<p:stCondLst><p:cond delay="${Math.max(0, Math.round(delay))}"/></p:stCondLst><p:childTnLst>`;
    const tail = `</p:childTnLst></p:cTn></p:par>`;
    if (type === "loop") {
      // An endless HTML animation: repeats until the end of the slide (and auto-reverses for
      // `alternate`), from the picture's place at the start of the cycle.
      const L = step.loop;
      const d = Math.max(200, Math.round(L.period));
      const preset = L.path ? `presetID="0" presetClass="path"` : L.spin || L.swing ? `presetID="8" presetClass="emph"` : L.scale !== 1 ? `presetID="6" presetClass="emph"` : `presetID="9" presetClass="emph"`;
      // A value reached mid-cycle and back again (a pulse, a swing): half the cycle each way.
      const there = (at) => !L.alternate && at > 0.2 && at < 0.8;
      const time = (half) => `dur="${half ? Math.round(d / 2) : d}"${half ? ` autoRev="1"` : ""}`;
      const parId = ++id; // ids in document order: the effect, then its behaviours
      const parts = [];
      if (L.path) {
        const path = `M 0 0 ${L.path.slice(1).map((q) => `L ${(q.x / STAGE.width).toFixed(5)} ${(q.y / STAGE.height).toFixed(5)}`).join(" ")} E`;
        parts.push(
          `<p:animMotion origin="layout" path="${path}" pathEditMode="relative" ptsTypes=""><p:cBhvr><p:cTn id="${++id}" dur="${d}" fill="hold"/>${target(spid)}` +
          `<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`);
      }
      if (L.spin || L.swing) {
        const half = !L.spin && there(L.swingAt);
        parts.push(
          `<p:animRot by="${Math.round((L.spin || L.swing) * 60000)}"><p:cBhvr><p:cTn id="${++id}" ${time(half)} fill="hold"/>${target(spid)}` +
          `<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`);
      }
      if (L.scale !== 1 && L.scales) {
        // Width and height through the sampled sizes: the pulse keeps its shape (a quick peak, then a rest).
        const n = L.scales.length - 1;
        for (const attr of ["ppt_w", "ppt_h"]) {
          parts.push(
            `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${++id}" dur="${d}" fill="hold"/>${target(spid)}` +
            `<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>` +
            L.scales.map((v, k) => `<p:tav tm="${Math.round((k / n) * 100000)}"><p:val><p:strVal val="#${attr}*${(+v).toFixed(4)}"/></p:val></p:tav>`).join("") +
            `</p:tavLst></p:anim>`);
        }
      } else if (L.scale !== 1) {
        const v = Math.round(L.scale * 100000);
        parts.push(`<p:animScale><p:cBhvr><p:cTn id="${++id}" ${time(there(L.scaleAt))} fill="hold"/>${target(spid)}</p:cBhvr><p:by x="${v}" y="${v}"/></p:animScale>`);
      }
      if (L.opacity) {
        const n = L.opacity.length - 1;
        parts.push(
          `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${++id}" dur="${d}" fill="hold"/>${target(spid)}` +
          `<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>` +
          L.opacity.map((v, k) => `<p:tav tm="${Math.round((L.opacityAt ? L.opacityAt[k] : k / n) * 100000)}"><p:val><p:fltVal val="${Math.max(0, Math.min(1, v)).toFixed(3)}"/></p:val></p:tav>`).join("") +
          `</p:tavLst></p:anim>`);
      }
      return (
        `<p:par><p:cTn id="${parId}" ${preset} presetSubtype="0" repeatCount="indefinite"${L.alternate ? ` autoRev="1"` : ""} fill="hold" grpId="${grp}" nodeType="${i === 0 ? "afterEffect" : "withEffect"}">` +
        `<p:stCondLst><p:cond delay="${Math.max(0, Math.round(delay))}"/></p:stCondLst><p:childTnLst>` +
        parts.join("") +
        tail
      );
    }
    if (type === "exit") {
      const h = head(`presetID="10" presetClass="exit" presetSubtype="0"`);
      return h + filter(spid, "fade", dur, "out") + visibility(spid, "hidden", dur - 1) + tail;
    }
    if (type === "path") {
      const h = head(`presetID="0" presetClass="path" presetSubtype="0"`);
      return (
        h +
        `<p:animMotion origin="layout" pathEditMode="relative"><p:cBhvr><p:cTn id="${++id}" dur="${dur}" decel="50000" fill="hold"/>${target(spid)}` +
        `<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr>` +
        `<p:from x="${pathUnit(step.fromX, STAGE.width)}" y="${pathUnit(step.fromY, STAGE.height)}"/>` +
        `<p:to x="${pathUnit(step.toX, STAGE.width)}" y="${pathUnit(step.toY, STAGE.height)}"/></p:animMotion>` +
        tail
      );
    }
    const { fade, wipe, dx = 0, dy = 0, scale = 1 } = step;
    // Appear: shown at once, its look left to the effect that follows (a loop that starts invisible).
    if (step.appear) return head(`presetID="1" presetClass="entr" presetSubtype="0"`) + visibility(spid, "visible", 0) + tail;
    const w = wipe ? WIPES[wipe] : null;
    // [attribute, start value]: the offset / scale the element travels back to rest
    const motion = [
      ...(dx ? [["ppt_x", offset("ppt_x", dx / STAGE.width)]] : []),
      ...(dy ? [["ppt_y", offset("ppt_y", dy / STAGE.height)]] : []),
      ...(scale !== 1 ? [["ppt_w", `#ppt_w*${+scale.toFixed(4)}`], ["ppt_h", `#ppt_h*${+scale.toFixed(4)}`]] : []),
    ];
    const h = head(w ? `presetID="22" presetClass="entr" presetSubtype="${w.subtype}"` : `presetID="${motion.length ? 42 : 10}" presetClass="entr" presetSubtype="0"`);
    const show = visibility(spid, "visible", 0);
    const reveal = (w ? filter(spid, w.filter, dur) : "") + (fade || !w ? filter(spid, "fade", dur) : "");
    return h + show + reveal + motion.map(([attr, from]) => move(spid, attr, from, dur)).join("") + tail;
  });
  return (
    `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>` +
    `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>` +
    `<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    pars.join("") +
    `</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>` +
    `</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>` +
    `<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>` +
    mediaNodes() +
    `</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`
  );
  /** Each video's playback settings (loop, mute), as PowerPoint writes them after the main sequence. */
  function mediaNodes() {
    return media
      .map((m) =>
        `<p:video><p:cMediaNode vol="80000"${m.muted ? ` mute="1"` : ""}><p:cTn id="${++id}"${m.loop ? ` repeatCount="indefinite"` : ""} fill="hold" display="0">` +
        `<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>` +
        `<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn>` +
        `${target(m.spid)}</p:cMediaNode></p:video>`)
      .join("");
  }
}

/** The fade between slides (the HTML cross-fades in 0.6 s). */
const SLIDE_TRANSITION_XML = `<p:transition spd="med"><p:fade/></p:transition>`;

/** The entrance fields of a layer or segment (what slideTimingXml reads). */
const entranceOf = ({ delay, duration, fade, wipe, dx = 0, dy = 0, scale = 1, appear = false }) => ({ delay, duration, fade, wipe, dx, dy, scale, ...(appear ? { appear: true } : {}) });

/**
 * A slide's animation steps from shape ids (008-editable-pptx, research R8):
 *   layers   [{ …entrance, ids: [shape id, …] }] — every shape of a layer (its picture and its
 *            text boxes) gets the layer's effect, delay and duration
 *   segments [{ id, enter, moves, exit }]       — demo pictures (pptx-timeline.cjs)
 *   finalId  — the finished-state picture, entering when everything else is done
 */
function editableSteps({ layers = [], segments = [], finalId = null }) {
  const steps = [];
  let end = 0;
  for (const l of layers) {
    end = Math.max(end, l.delay + l.duration);
    for (const id of l.ids || []) {
      if (!id) continue;
      // A layer that is only there for its loop is visible from the start: no entrance.
      if (!l.still) steps.push({ ...entranceOf(l), spid: id });
      if (l.loop) steps.push({ type: "loop", spid: id, delay: l.loop.at ?? l.delay + l.duration, duration: l.loop.period, loop: l.loop });
    }
  }
  // A demo picture replaced by the next one over the same place (text being typed, a panel
  // changing): fading both at once dims the place half-way (the slide shows through). The new
  // picture fades in on top; the old one goes once it is covered.
  const overlap = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
  };
  const exitOf = (seg) => {
    if (!seg.exit || !(seg.w > 0)) return seg.exit;
    const next = segments.find((n) => n !== seg && n.enter && n.w > 0 && Math.abs(n.enter.delay - seg.exit.delay) <= 40 && overlap(seg, n) > 0.5);
    return next ? { delay: next.enter.delay + Math.max(100, next.enter.duration), duration: 100 } : seg.exit;
  };
  for (const seg of segments) {
    const parts = [];
    if (seg.enter) parts.push({ ...entranceOf(seg.enter), scale: 1 });
    for (const m of seg.moves || []) parts.push({ type: "path", ...m });
    const exit = exitOf(seg);
    if (exit) parts.push({ type: "exit", ...exit });
    for (const part of parts) {
      end = Math.max(end, part.delay + part.duration);
      if (seg.id) steps.push({ ...part, spid: seg.id });
    }
  }
  if (finalId) steps.push({ spid: finalId, delay: end, duration: 150, fade: true, wipe: null, dx: 0, dy: 0, scale: 1 });
  return steps;
}

/**
 * A slide's animation steps, given the shape id of each of its pictures in
 * insertion order: background, entrance layers, demo segments, finished state.
 */
function slideSteps(shot, spids) {
  const nL = shot.layers.length;
  return editableSteps({
    layers: shot.layers.map((layer, k) => ({ ...layer, ids: [spids[k + 1]] })),
    segments: shot.segments.map((seg, k) => ({ ...seg, id: spids[1 + nL + k] })),
    finalId: shot.final ? spids[1 + nL + shot.segments.length] : null,
  });
}

/**
 * pptxgenjs cannot write animations: add the transition and each slide's
 * timing to the generated slide XML. Pictures are numbered in insertion order.
 */
function addAnimations(file, shots) {
  const AdmZip = require("adm-zip");
  const zip = new AdmZip(file);
  shots.forEach((shot, i) => {
    const name = `ppt/slides/slide${i + 1}.xml`;
    let xml = zip.readAsText(name);
    const spids = [...xml.matchAll(/<p:pic>[\s\S]*?<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
    const effects = slideSteps(shot, spids);
    // Videos come after every picture, in order (exportPptx adds them last).
    const videos = shot.videos || [];
    const media = videos.map((v, k) => ({ ...v, spid: spids[spids.length - videos.length + k] })).filter((m) => m.spid);
    for (const m of media) if (m.playing) effects.push({ type: "play", spid: m.spid, delay: 0, duration: 1 });
    const extra = SLIDE_TRANSITION_XML + (effects.length || media.length ? slideTimingXml(effects, media) : "");
    xml = xml.replace("</p:sld>", `${extra}</p:sld>`);
    zip.updateFile(name, Buffer.from(xml, "utf8"));
  });
  return zip.toBuffer();
}

/**
 * Build the .pptx from the deck's exported single-file HTML: resolves with
 * { file: Buffer, report } (008-editable-pptx). `mode` is "editable" (default) or "pixel".
 * onProgress receives { done, total } as slides are captured.
 */
async function exportPptx({ html, title, mode = "editable", templateLook = null, details = false }, signal, onProgress) {
  if (!html || typeof html !== "string") throw new Error("missing deck html");
  const started = Date.now();
  const editable = mode === "pixel" ? null : await exportEditable({ html, title, templateLook }, signal, onProgress);
  const file = editable ? editable.file : await exportPixel({ html, title }, signal, onProgress);
  const { buildReport } = require("./pptx/report.cjs");
  const report = buildReport(editable ? editable.notes : [], { mode: mode === "pixel" ? "pixel" : "editable", bytes: file.length });
  logExport({ mode, slides: countSlides(file), file, ms: Date.now() - started });
  // `details` (development tools only, e.g. scripts/pptx-fidelity.mjs): the measured text per slide.
  return details && editable ? { file, report, details: { blocks: editable.blocks, notes: editable.notes, fonts: editable.fonts } } : { file, report };
}

/** One structured line per export: sizes and timing only, never deck text or titles (Constitution VI). */
function logExport({ mode, slides, file, ms }) {
  const { sizeReport } = require("./pptx/size.cjs");
  const { bytes, parts } = sizeReport(file);
  require("./log.cjs").info("pptx_exported", { mode, slides, bytes, ms, parts });
}

/** Slides in a .pptx buffer. */
function countSlides(file) {
  const AdmZip = require("adm-zip");
  return new AdmZip(file).getEntries().filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName)).length;
}

/** The deck's editing data (`doc`) and pictures (`assets`) from the exported HTML's ipx-data JSON. */
function readDeckData(html) {
  const m = html.match(/<script type="application\/json" id="ipx-data">([\s\S]*?)<\/script>/);
  if (!m) return { doc: null, assets: {} };
  try {
    const data = JSON.parse(m[1]);
    return { doc: (data && data.doc) || null, assets: (data && data.assets) || {} };
  } catch (_) {
    return { doc: null, assets: {} };
  }
}

/** The deck's editing data (`doc`) from the exported HTML, or null. */
const readDeckDoc = (html) => readDeckData(html).doc;

/** Picture formats PowerPoint shows everywhere as native pictures (R11); others stay screenshots. */
const NATIVE_PICTURE = /^data:image\/(png|jpe?g|gif);base64,/i;

/**
 * Editable export (008-editable-pptx, research R2–R11): the frame in the slide master; per slide
 * the art in regions, original pictures as their own bytes, entrance layers and demo pictures
 * without the exported text, and native text boxes in paint order with their layer's entrance,
 * in the template's fonts. Kept originals (007) sit alone on a black master.
 */
async function exportEditable({ html, title, templateLook }, signal, onProgress) {
  const { exportFonts } = require("./pptx/fonts.cjs");
  const { textBoxXml, shapeXml } = require("./pptx/drawingml.cjs");
  const { pictureIds, insertNative, adjustPicture, svgPictures, NATIVE_MIN_ID } = require("./pptx/package.cjs");
  const { doc, assets } = readDeckData(html);
  // 010: WebP assets too; the capture page hands them back as PNG (research R2).
  const usable = Object.keys(assets).filter((id) => NATIVE_PICTURE.test(assets[id]) || /^data:image\/webp;base64,/i.test(assets[id]));
  const shots = await captureSlides(html, signal, onProgress, { editable: true, usable });
  const tokens = (shots.find((s) => s.text && s.text.tokens && s.text.tokens.display) || {}).text?.tokens || null;
  const fonts = exportFonts({ doc, tokens, templateLook });

  const PptxGenJS = require("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = title || "Presentation";
  pptx.company = "StoryMotion";
  pptx.defineSlideMaster({ title: "StoryMotion", background: { data: `image/jpeg;base64,${shots.frame.toString("base64")}` } });
  pptx.defineSlideMaster({ title: "Original", background: { color: "000000" } });
  const img = (buf, type) => `image/${type};base64,${buf.toString("base64")}`;
  const asset = (id) => String(assets[id]).replace(/^data:/, "");
  const at = (b) => ({ x: b.x / PX_PER_IN, y: b.y / PX_PER_IN, w: b.w / PX_PER_IN, h: b.h / PX_PER_IN });
  for (const shot of shots) {
    if (shot.kept) {
      const slide = pptx.addSlide({ masterName: "Original" });
      slide.addImage({ data: asset(shot.kept.assetId), ...at(shot.kept), objectName: "ipx-z:K" });
      if (shot.notes) slide.addNotes(shot.notes);
      continue;
    }
    const slide = pptx.addSlide({ masterName: "StoryMotion" });
    if (shot.backdrop) slide.addImage({ data: img(shot.backdrop.image, shot.backdrop.format), ...at(shot.backdrop), objectName: "ipx-z:B" });
    shot.art.forEach((a, k) => slide.addImage({ data: img(a.image, a.format), ...at(a), objectName: `ipx-z:A${k}` }));
    shot.natives.forEach((p, k) => slide.addImage({ data: p.src ? p.src.replace(/^data:/, "") : asset(p.assetId), ...at(p), objectName: `ipx-z:P${k}` }));
    for (const { k, pieces } of shot.svgs) pieces.forEach((piece, j) => slide.addImage({ data: img(piece.png, "png"), ...at(piece), objectName: `ipx-z:V${k}_${j}` }));
    for (const layer of shot.layers) if (layer.image) slide.addImage({ data: img(layer.image, layer.format || "png"), ...at(layer), objectName: `ipx-z:L${layer.index}` });
    shot.segments.forEach((seg, k) => slide.addImage({ data: img(seg.image, "png"), ...at(seg), objectName: `ipx-z:S${k}` }));
    if (shot.final) slide.addImage({ data: img(shot.final.image, "jpeg"), ...at(shot.final), objectName: "ipx-z:fin" });
    (shot.videos || []).forEach((v, k) => {
      slide.addMedia({
        type: "video",
        data: v.data.replace(/^data:/, ""),
        cover: `data:image/png;base64,${v.cover.toString("base64")}`,
        x: v.x / PX_PER_IN, y: v.y / PX_PER_IN, w: v.w / PX_PER_IN, h: v.h / PX_PER_IN,
        objectName: v.label ? `Video: ${v.label.slice(0, 60)}` : `Video ${k + 1}`,
      });
    });
    if (shot.notes) slide.addNotes(shot.notes);
  }

  const AdmZip = require("adm-zip");
  const zip = new AdmZip(await pptx.write({ outputType: "nodebuffer", compression: true }));
  const reportNotes = [...fonts.notes];
  shots.forEach((shot, i) => {
    const name = `ppt/slides/slide${i + 1}.xml`;
    let xml = zip.readAsText(name);
    if (shot.kept) {
      const out = insertNative(xml, [{ pic: "ipx-z:K", name: "Picture: original slide" }]);
      zip.updateFile(name, Buffer.from(out.replace("</p:sld>", `${SLIDE_TRANSITION_XML}</p:sld>`), "utf8"));
      return;
    }
    shot.natives.forEach((p, k) => {
      const roundAdj = p.radius ? (p.radius / Math.min(p.w, p.h)) * 100000 : 0;
      xml = adjustPicture(xml, `ipx-z:P${k}`, { crop: p.crop, roundAdj });
    });
    const ids = pictureIds(xml);
    let nextId = NATIVE_MIN_ID;
    const blocks = (shot.text && shot.text.blocks) || [];
    // Text inside an SVG exported as an SVG picture becomes editable with Convert to Shape: not "kept as a picture".
    let svgText = (shot.svgs || []).length;
    for (const n of (shot.text && shot.text.notes) || []) {
      if (n.reason === "in-illustration" && svgText > 0) { svgText--; continue; }
      reportNotes.push({ ...n, slide: i + 1 });
    }
    const textXml = (b) => {
      const id = nextId++;
      const wide = b.paragraphs.some((p) => p.runs.some((r) => fonts.wideRoles.has(r.role)));
      return { id: String(id), xml: textBoxXml(b, { id, fonts, wide }) };
    };
    const pictureName = (p) => `Picture: ${(p.alt || p.assetId || "image").slice(0, 60)}`;
    const known = new Set(shot.layers.map((l) => l.index));
    const isStatic = (layer) => layer === null || !known.has(layer);
    for (const n of shot.shapeNotes || []) reportNotes.push({ ...n, slide: i + 1 });
    let shapeNo = 0, illustrationNo = 0;
    const svgItems = []; // { name, svg } for svgPictures once the pictures carry their final names
    const shapeItems = (layer) => (shot.shapes || []).filter((sh) => (layer === null ? isStatic(sh.layer) : sh.layer === layer)).map((sh) => {
      const id = nextId++;
      return { id: String(id), xml: shapeXml(sh, { id, n: ++shapeNo }) };
    });
    const svgPieces = (layer) => {
      const out = [];
      for (const { k, pieces } of shot.svgs || []) {
        pieces.forEach((piece, j) => {
          if (layer === null ? !isStatic(piece.layer) : piece.layer !== layer) return;
          const name = `Illustration ${++illustrationNo}`;
          svgItems.push({ name, svg: piece.svg });
          out.push({ pic: `ipx-z:V${k}_${j}`, name });
        });
      }
      return out;
    };
    const sequence = [];
    if (shot.backdrop) sequence.push({ pic: "ipx-z:B", name: "Slide background" });
    for (const sh of shapeItems(null)) sequence.push({ xml: sh.xml });
    shot.art.forEach((a, k) => sequence.push({ pic: `ipx-z:A${k}`, name: `Slide art ${k + 1}` }));
    // A picture that lies after an entrance layer on the page goes above that layer's picture (see below).
    const aboveLayer = (p) => p.after !== null && p.after !== undefined && known.has(p.after);
    // The layer a picture is inserted with: the later (in stacking order) of the last layer before
    // it on the page and its own layer. A photo inside a panel that fades in (a <figure> with a
    // background) must go above that panel's shape, not with an earlier layer beneath it.
    const layerPos = new Map(shot.layers.map((l, j) => [l.index, j]));
    const slotOf = (p) => {
      const own = known.has(p.layer) ? p.layer : null;
      const before = aboveLayer(p) ? p.after : null;
      if (own === null) return before;
      if (before === null) return own;
      return layerPos.get(before) > layerPos.get(own) ? before : own;
    };
    shot.natives.forEach((p, k) => { if (isStatic(p.layer) && !aboveLayer(p)) sequence.push({ pic: `ipx-z:P${k}`, name: pictureName(p) }); });
    sequence.push(...svgPieces(null));
    // A demo slide's finished picture covers the demo area in normal view: every text box goes above it (R9).
    const textOnTop = [];
    const layers = [];
    let reveal = 0;
    const idsByLayer = new Map(shot.layers.map((l) => [l.index, []]));
    for (const layer of shot.layers) {
      const layerIds = idsByLayer.get(layer.index);
      // A flash (a node lighting up in turn) stays above a demo's finished picture, or the
      // chase would play under it once the demo is over.
      const into = shot.final && layer.glow ? textOnTop : sequence;
      for (const sh of shapeItems(layer.index)) {
        into.push({ xml: sh.xml });
        layerIds.push(sh.id);
      }
      if (layer.image) {
        into.push({ pic: `ipx-z:L${layer.index}`, name: `Reveal ${++reveal}` });
        layerIds.push(ids.get(`ipx-z:L${layer.index}`));
      }
      shot.natives.forEach((p, k) => {
        // Placed after the last layer before it on the page, animated with its own layer (if any).
        if (slotOf(p) !== layer.index) return;
        sequence.push({ pic: `ipx-z:P${k}`, name: pictureName(p) });
        const owner = idsByLayer.get(p.layer);
        if (owner) owner.push(ids.get(`ipx-z:P${k}`));
      });
      for (const v of svgPieces(layer.index)) {
        into.push(v);
        layerIds.push(ids.get(v.pic));
      }
      for (const b of blocks.filter((q) => q.layer === layer.index)) {
        const t = textXml(b);
        (shot.final ? textOnTop : sequence).push({ xml: t.xml });
        layerIds.push(t.id);
      }
      layers.push({ ...layer, ids: layerIds });
    }
    shot.segments.forEach((seg, k) => sequence.push({ pic: `ipx-z:S${k}`, name: `Demo ${k + 1}` }));
    if (shot.final) sequence.push({ pic: "ipx-z:fin", name: "Finished demo" });
    sequence.push(...textOnTop);
    // Static text (and text of a layer that was not captured) on top: whatever covered it kept it a picture (R3).
    for (const b of blocks.filter((q) => q.layer === null || !known.has(q.layer))) sequence.push({ xml: textXml(b).xml });
    let out = insertNative(xml, sequence);
    const effects = editableSteps({
      layers,
      segments: shot.segments.map((seg, k) => ({ ...seg, id: ids.get(`ipx-z:S${k}`) })),
      finalId: shot.final ? ids.get("ipx-z:fin") : null,
    });
    const videoIds = [...ids.entries()].filter(([n]) => /^Video/.test(n)).map(([, id]) => id);
    const media = (shot.videos || []).map((v, k) => ({ ...v, spid: videoIds[k] })).filter((m) => m.spid);
    for (const m of media) if (m.playing) effects.push({ type: "play", spid: m.spid, delay: 0, duration: 1 });
    const extra = SLIDE_TRANSITION_XML + (effects.length || media.length ? slideTimingXml(effects, media) : "");
    out = out.replace("</p:sld>", `${extra}</p:sld>`);
    zip.updateFile(name, Buffer.from(out, "utf8"));
    svgPictures(zip, i + 1, svgItems);
  });
  return { file: finishPackage(zip, html), notes: reportNotes, fonts, blocks: shots.map((s) => (s.text && s.text.blocks) || []) };
}

/** Today's export: pictures only (Pixel-exact). */
async function exportPixel({ html, title }, signal, onProgress) {
  const shots = await captureSlides(html, signal, onProgress);
  const PptxGenJS = require("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9"; // 10 × 5.625 in, same ratio as the 1600×900 stage
  pptx.title = title || "Presentation";
  pptx.company = "StoryMotion";
  for (const shot of shots) {
    const slide = pptx.addSlide();
    slide.addImage({ data: `image/jpeg;base64,${shot.background.toString("base64")}`, x: 0, y: 0, w: 10, h: 5.625, objectName: "Background" });
    shot.layers.forEach((layer, k) => {
      slide.addImage({
        data: `image/png;base64,${layer.image.toString("base64")}`,
        x: layer.x / PX_PER_IN, y: layer.y / PX_PER_IN, w: layer.w / PX_PER_IN, h: layer.h / PX_PER_IN,
        objectName: `Reveal ${k + 1}`,
      });
    });
    shot.segments.forEach((seg, k) => {
      slide.addImage({
        data: `image/png;base64,${seg.image.toString("base64")}`,
        x: seg.x / PX_PER_IN, y: seg.y / PX_PER_IN, w: seg.w / PX_PER_IN, h: seg.h / PX_PER_IN,
        objectName: `Demo ${k + 1}`,
      });
    });
    if (shot.final) slide.addImage({ data: `image/jpeg;base64,${shot.final.toString("base64")}`, x: 0, y: 0, w: 10, h: 5.625, objectName: "Finished slide" });
    // Videos: the real file, playable in PowerPoint, on top of everything (after the pictures,
    // so the animation numbering of the pictures is unchanged). Its cover is the slide's view of it.
    (shot.videos || []).forEach((v, k) => {
      slide.addMedia({
        type: "video",
        data: v.data.replace(/^data:/, ""),
        cover: `data:image/png;base64,${v.cover.toString("base64")}`,
        x: v.x / PX_PER_IN, y: v.y / PX_PER_IN, w: v.w / PX_PER_IN, h: v.h / PX_PER_IN,
        objectName: v.label ? `Video: ${v.label.slice(0, 60)}` : `Video ${k + 1}`,
      });
    });
    if (shot.notes) slide.addNotes(shot.notes);
  }
  return finishPackage(addAnimations(await pptx.write({ outputType: "nodebuffer", compression: true }), shots), html);
}

/** "Continue editing" data inside the .pptx: see server/pptx/package.cjs (embedDeck, readEmbeddedDeck). */
const { embedDeck, readEmbeddedDeck, dedupeMedia } = require("./pptx/package.cjs");

/** The finished package: each media part once (R12), then the deck embedded with its pictures as parts (R13). */
function finishPackage(zipOrBuffer, html) {
  const AdmZip = require("adm-zip");
  const zip = Buffer.isBuffer(zipOrBuffer) ? new AdmZip(zipOrBuffer) : zipOrBuffer;
  dedupeMedia(zip);
  return embedDeck(zip.toBuffer(), html);
}

module.exports = { exportPptx, slideTimingXml, slideSteps, editableSteps, readDeckDoc, ExportAbortError, findBrowser, embedDeck, readEmbeddedDeck, CAPTURE_CSS, enterSlide, settleSlide, collectEntrances };
