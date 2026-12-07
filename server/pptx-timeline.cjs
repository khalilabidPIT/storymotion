/*
 * Scripted slides for the PowerPoint export.
 *
 * Many slides run a little demo from their script after they appear: a cursor
 * moves and clicks, text is typed, panels and toasts come and go, counters
 * change — driven by timers, so there is nothing to read up front. Such a slide
 * is played twice in the browser:
 *
 *   1. recordTimeline (in the page) watches it in real time until it goes
 *      quiet, sampling every element that the script touches: its own look,
 *      text, size, position and whether it is visible or mid-transition.
 *   2. analyzeTimeline (here) turns that into "segments": one picture of an
 *      element in one look, with when it appears and how (fade, wipe for
 *      typing or growing, a quick flash for a click ripple), where it moves
 *      (motion paths, for a cursor), and when it goes away.
 *   3. The slide is played again and each segment's picture is taken at its
 *      moment (captureUnit), with nested changing elements cut out.
 *
 * The export turns segments into PowerPoint entrance / motion path / exit
 * effects. Looping effects stay still and the demo plays once.
 *
 * A list that scrolls is clipped by its box, which pictures moving on a slide
 * cannot be: its rows would slide over whatever is around the list. So a scrolled
 * element is one unit, pictured whole at each stage of what happens inside it,
 * and the stages crossfade. The same goes for any clipping box that something
 * moves out of (a panel pushing its last rows past its edge).
 */

/**
 * Runs in the deck page once: scripted scrolling jumps instead of gliding, so a
 * list is never pictured mid-scroll (smooth scrolling runs on real time, not on
 * the replay's clock).
 */
function instantScroll() {
  for (const name of ["scrollTo", "scrollBy", "scrollIntoView"]) {
    const real = Element.prototype[name];
    Element.prototype[name] = function (arg, ...rest) {
      if (arg && typeof arg === "object") return real.call(this, { ...arg, behavior: "instant" }, ...rest);
      return name === "scrollIntoView" ? real.call(this, { behavior: "instant", block: arg === false ? "end" : "start" }) : real.call(this, arg, ...rest);
    };
  }
}

/**
 * Runs in the deck page right after the slide is entered: record what its
 * script changes over time. Elements get ids (window.__ipxEls) so the replay
 * can find them again. Returns { scripted: false } when nothing changes within
 * graceMs, otherwise every element's states (delta encoded: a new entry only
 * when something differs) up to the moment the slide has been quiet for
 * quietMs (or maxMs).
 */
async function recordTimeline({ graceMs, quietMs, maxMs, sampleMs, timerAheadMs = 0, timerExtraMs = 0 }) {
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide) return { scripted: false };
  const t0 = window.__ipxEnteredAt || performance.now();
  const now = () => Math.round(performance.now() - t0);
  const untracked = window.__ipxUntrackedTimeout || setTimeout;
  const sleep = (ms) => new Promise((r) => untracked.call(window, r, ms));
  // A timer of the slide's script due soon: the demo is pausing, not over (see trackTimers).
  const waiting = () => {
    if (!timerAheadMs || !window.__ipxTimers) return false;
    const at = performance.now();
    for (const due of window.__ipxTimers.values()) if (due - at <= timerAheadMs) return true;
    return false;
  };

  const els = [];
  const ids = new Map();
  const meta = [];
  const register = (el) => {
    if (ids.has(el)) return ids.get(el);
    const parentEl = el.parentElement && el.parentElement !== slide && slide.contains(el.parentElement) ? el.parentElement : null;
    const parent = parentEl ? register(parentEl) : -1;
    const id = els.length;
    ids.set(el, id);
    els.push(el);
    const own = el.getAttribute("data-ipx-layer");
    const layerEl = el.closest("[data-ipx-layer]");
    // Which way a stroke runs, for drawing it in as a wipe.
    let dir = null;
    if (el instanceof SVGGeometryElement) {
      try {
        const len = el.getTotalLength();
        const p0 = el.getPointAtLength(0), p1 = el.getPointAtLength(len);
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up";
      } catch (_) { /* not measurable */ }
    }
    meta.push({
      parent,
      layer: layerEl && slide.contains(layerEl) ? Number(layerEl.getAttribute("data-ipx-layer")) : null,
      selfLayer: own != null ? Number(own) : null,
      dir,
      states: [],
    });
    return id;
  };
  slide.querySelectorAll("*").forEach(register);
  window.__ipxEls = els;

  // Everything a mutation touches (and everything inside it) is sampled from then on.
  const dirty = new Set();
  const changedItself = new Set(); // ids the script changed directly (not just something inside)
  let lastChange = -1;
  // A count-up (a number counting to its value, by the template's [data-count] or by a deck's
  // own script) is not a demo: the export waits until it stops and keeps its final value.
  let lastCount = -1;
  const COUNTING = /^[^\p{L}\d]{0,3}\d[\d\s.,]*[^\p{L}\d]{0,3}\p{L}{0,2}[^\p{L}\d]{0,2}$/u;
  const counting = (el) => el.closest("[data-count]") || (el.children.length === 0 && COUNTING.test((el.textContent || "").trim()));
  const touch = (node) => {
    const el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el || !slide.contains(el)) return false;
    if (counting(el)) { lastCount = now(); return false; }
    changedItself.add(register(el));
    dirty.add(el);
    el.querySelectorAll("*").forEach((n) => { register(n); dirty.add(n); });
    for (let p = el.parentElement; p && p !== slide; p = p.parentElement) dirty.add(p); // its text / size around it
    return true;
  };
  const scrolled = new Set();
  const onScroll = (e) => {
    if (e.target === document || !slide.contains(e.target)) return;
    scrolled.add(register(e.target));
    lastChange = now();
  };
  slide.addEventListener("scroll", onScroll, true);
  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "attributes" && m.attributeName && m.attributeName.startsWith("data-ipx")) continue;
      let hit = touch(m.target);
      if (m.type === "childList") m.addedNodes.forEach((n) => { hit = touch(n) || hit; });
      if (hit) lastChange = now();
    }
  });

  // Start from the slide as shown: its own fade-in (the PowerPoint slide transition)
  // and any entrance still playing (captured separately) are jumped to their end.
  slide.getAnimations({ subtree: true }).forEach((a) => {
    try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch (_) { /* ignore */ }
  });
  let tick = new Map(); // per sample: element -> { op, hidden } up the ancestor chain (below the slide)
  // Per sample: element -> its animations (its own and its ::before / ::after), read once.
  // el.getAnimations() walks every animation of the document, so calling it per element
  // is quadratic: a slide with 1,800 animated dots took minutes per sample.
  let byTarget = null;
  const animationsOf = (el) => {
    if (!byTarget) {
      byTarget = new Map();
      for (const a of slide.getAnimations({ subtree: true })) {
        const target = a.effect && a.effect.target;
        if (!target) continue;
        if (!byTarget.has(target)) byTarget.set(target, []);
        byTarget.get(target).push(a);
      }
    }
    return byTarget.get(el) || [];
  };
  const chain = (el) => {
    if (!el || el === slide) return { op: 1, hidden: false };
    if (tick.has(el)) return tick.get(el);
    const cs = getComputedStyle(el);
    const up = chain(el.parentElement);
    const loops = animationsOf(el).some((a) => !a.effect.pseudoElement && !Number.isFinite(a.effect.getComputedTiming().activeDuration) && a.effect.getKeyframes().some((k) => "opacity" in k));
    const v = {
      op: up.op * (loops ? 1 : parseFloat(cs.opacity)),
      hidden: up.hidden || cs.display === "none" || cs.visibility === "hidden",
    };
    tick.set(el, v);
    return v;
  };
  // Animated properties that show, hide, move or resize an element ("moving");
  // anything else animating (shadow, colours…) is just a change of look.
  const GEOMETRY = /^(opacity|visibility|display|transform|translate|scale|rotate|width|height|max|min|left|top|right|bottom|inset|margin|padding|clipPath|strokeDash|flexBasis|offset)/;
  const sample = (el) => {
    const cs = getComputedStyle(el);
    const looping = new Set(); // animated forever: left out of the look
    const easing = new Set(); // look properties mid-animation: left out until they settle
    let moving = false;
    // its own animations and those of its ::before / ::after
    const loopingPseudo = new Set();
    for (const a of animationsOf(el)) {
      const timing = a.effect.getComputedTiming();
      const props = a.effect.getKeyframes().flatMap((k) => Object.keys(k)).filter((p) => !["offset", "easing", "composite", "computedOffset"].includes(p));
      if (!Number.isFinite(timing.activeDuration) && a.effect.pseudoElement) loopingPseudo.add(a.effect.pseudoElement);
      else if (!Number.isFinite(timing.activeDuration)) props.forEach((p) => looping.add(p));
      else if (a.playState === "running") {
        if (props.some((p) => GEOMETRY.test(p))) moving = true;
        props.forEach((p) => easing.add(p));
      }
    }
    const skip = (prop, value) => (looping.has(prop) || (!moving && easing.has(prop)) ? "~" : value);
    const borderEasing = [...easing].some((p) => p.startsWith("border"));
    const m = cs.transform && cs.transform !== "none" && !looping.has("transform") ? new DOMMatrix(cs.transform) : null;
    const r = el.getBoundingClientRect();
    const c = chain(el);
    const up = chain(el.parentElement);
    const w = Math.round(r.width), h = Math.round(r.height);
    let own = "";
    el.childNodes.forEach((n) => { if (n.nodeType === 3) own += n.nodeValue; });
    // ::before / ::after draw part of the element (a connector filling up, a ring)
    const pseudo = ["::before", "::after"].map((p) => {
      if (loopingPseudo.has(p)) return "~"; // animated forever: left out of the look
      const ps = getComputedStyle(el, p);
      if (!ps.content || ps.content === "none" || ps.content === "normal") return "";
      return [ps.content.slice(0, 40), ps.opacity, ps.transform, ps.width, ps.height, ps.backgroundColor, ps.backgroundImage.slice(0, 60)].join(",");
    }).join("/");
    // An SVG line can be 0 px wide or tall and still show; anything else needs an area.
    const area = el instanceof SVGGeometryElement ? (w >= 1 || h >= 1) : w >= 1 && h >= 1;
    // How much of a dashed stroke is still undrawn (stroke-dashoffset "drawing" a line).
    let undrawn = 0;
    if (el instanceof SVGGeometryElement && !looping.has("strokeDashoffset") && cs.strokeDasharray && cs.strokeDasharray !== "none") {
      const dash = parseFloat(cs.strokeDasharray);
      if (dash > 0) undrawn = Math.min(1, Math.abs(parseFloat(cs.strokeDashoffset) || 0) / dash);
    }
    return {
      vis: !c.hidden && c.op > 0.05 && area && undrawn < 0.98,
      undrawn: Math.round(undrawn * 100) / 100,
      // hidden by an ancestor (its own size / place then mean nothing)
      up: up.hidden || up.op <= 0.05,
      op: Math.round(c.op * 100) / 100,
      moving,
      x: Math.round(r.left), y: Math.round(r.top), w, h,
      sig: [
        looping.has("opacity") ? "~" : cs.opacity, cs.display, cs.visibility, skip("color", cs.color), skip("backgroundColor", cs.backgroundColor),
        skip("backgroundImage", cs.backgroundImage.slice(0, 120)), !moving && borderEasing ? "~" : cs.borderTopColor, skip("boxShadow", cs.boxShadow),
        skip("filter", cs.filter), skip("fill", cs.fill), skip("stroke", cs.stroke),
        m ? [m.a, m.b, m.c, m.d].map((v) => v.toFixed(3)).join(",") : "",
        moving ? "~" : pseudo,
        moving ? "~" : Math.round(undrawn * 20), // a stroke drawn in steps of 5 %
      ].join("|"),
      own: own.trim(),
      text: (el.textContent || "").slice(0, 2000),
    };
  };
  const snap = (el, t, sampled) => {
    const id = register(el);
    const s = sampled || sample(el);
    const key = JSON.stringify(s);
    const list = meta[id].states;
    if (list.length && list[list.length - 1].key === key) return;
    list.push({ t, key, ...s });
  };

  const start = now();
  els.slice().forEach((el) => snap(el, start));
  observer.observe(slide, { subtree: true, attributes: true, characterData: true, childList: true });
  for (;;) {
    await sleep(sampleMs);
    // Stamped when the tick is done: sampling can take a while on a busy machine,
    // and a change must never be dated before it was seen.
    tick = new Map();
    byTarget = null;
    const seen = [];
    // Elements pushed or resized by others (a sibling opening up) change without being touched.
    for (let id = 0; id < els.length; id++) {
      const el = els[id];
      if (dirty.has(el) || !el.isConnected) continue;
      const last = meta[id].states[meta[id].states.length - 1];
      const r = el.getBoundingClientRect();
      if (last && (Math.abs(r.left - last.x) > 1 || Math.abs(r.top - last.y) > 1 || Math.abs(r.width - last.w) > 1 || Math.abs(r.height - last.h) > 1)) dirty.add(el);
    }
    for (const el of dirty) if (el.isConnected) seen.push([el, sample(el)]);
    const t = now();
    for (const [el, s] of seen) snap(el, t, s);
    if (lastChange < 0 && t >= graceMs && (lastCount < 0 || t - lastCount >= 300) && !(waiting() && t < graceMs + timerExtraMs)) break;
    if (lastChange >= 0 && t - lastChange >= quietMs && !(waiting() && t - lastChange < quietMs + timerExtraMs)) break;
    if (t >= maxMs) break;
  }
  observer.disconnect();
  slide.removeEventListener("scroll", onScroll, true);
  // Back to the top while still on screen: a slide's own reset on entering does
  // nothing if the list is hidden then, and the replay would start scrolled down.
  scrolled.forEach((id) => { els[id].scrollTop = 0; els[id].scrollLeft = 0; });
  if (lastChange < 0) return { scripted: false };
  const out = {};
  meta.forEach((m, id) => {
    const cs = getComputedStyle(els[id]);
    out[id] = {
      clips: els[id] instanceof HTMLElement && (cs.overflowX !== "visible" || cs.overflowY !== "visible"),
      // what a clipping box holds: not placed on top of it (a cursor), not a drawing inside it (a node overshooting)
      held: els[id] instanceof HTMLElement && cs.position !== "absolute" && cs.position !== "fixed",
      parent: m.parent, layer: m.layer, selfLayer: m.selfLayer, dir: m.dir, self: changedItself.has(id), scroller: scrolled.has(id), states: m.states.map(({ key, ...s }) => s) };
  });
  return { scripted: true, end: now(), els: out };
}

/** The state an element was in at time t (states are sorted, delta encoded). */
function stateAt(states, t) {
  let s = states[0];
  for (const e of states) {
    if (e.t <= t) s = e;
    else break;
  }
  return s;
}

/**
 * Turn a recording into segments. A "unit" is an element whose own look, own
 * text, size or position within its parent changes (elements that merely move
 * or fade with an ancestor are part of the ancestor's picture). Per unit:
 *   - stable runs of one look at one place, separated by transitions;
 *   - runs that only differ by text growing are typing → one wipe-in;
 *   - runs that only differ by place are a move → motion paths;
 *   - a transition from hidden back to hidden that shows something is a flash;
 *   - very short runs (a button press) are dropped.
 * Returns { units: [id], segments: [...] } where a segment is
 *   { unit, captureAt, flash, x, y, enter, moves, exit, layer }
 * with enter { delay, duration, fade, wipe, dx, dy } or null (shown from the
 * start), moves [{ delay, duration, fromX, fromY, toX, toY }] (stage px, from
 * the segment's first place) and exit { delay, duration } or null.
 * Over maxSegments, whole units are left out and listed in dropped: they are not
 * in units, so they stay in the slide's background, visible but not animated.
 */
function analyzeTimeline(rec, { minRun = 150, maxSegments = 600, appearMs = 150, stageGapMs = 250, stageMaxMs = 700, stageMergeMs = 150 } = {}) {
  const els = rec.els;
  const ids = Object.keys(els).map(Number).sort((a, b) => a - b);
  const posIn = (id, e) => {
    const p = els[id].parent;
    const ps = p >= 0 && els[p] ? stateAt(els[p].states, e.t) : { x: 0, y: 0 };
    return [e.x - ps.x, e.y - ps.y];
  };
  // Own style or own text changing always counts, and so does moving within its
  // parent (pushed by a sibling opening up). A size change counts only for an
  // element the script changed itself (a wrapper growing with its text does
  // not). Size and place only count while no ancestor hides the element (that
  // collapses it to 0 × 0).
  const units = new Set();
  for (const id of ids) {
    // Showing / hiding by itself (not because of an ancestor), even only mid-animation (a click ripple).
    const selfShown = els[id].states.filter((e) => !e.up).map((e) => e.vis);
    if (selfShown.some((v) => v !== selfShown[0])) { units.add(id); continue; }
    const L = els[id].states.filter((e) => !e.moving);
    if (L.length < 2) continue;
    const first = L[0];
    if (L.some((e) => e.sig !== first.sig || e.own !== first.own)) { units.add(id); continue; }
    const own = L.filter((e) => !e.up);
    const resized = els[id].self && own.some((e) => Math.abs(e.w - own[0].w) > 1 || Math.abs(e.h - own[0].h) > 1);
    const shown = own.filter((e) => e.vis);
    const [rx, ry] = shown.length ? posIn(id, shown[0]) : [0, 0];
    const moved = shown.some((e) => {
      const [x, y] = posIn(id, e);
      return Math.abs(x - rx) > 1 || Math.abs(y - ry) > 1;
    });
    if (resized || moved) units.add(id);
  }
  // A short inline piece whose text is replaced (a counter: 275 → 0) is swapped
  // together with its line, or the text around it would keep the old spacing.
  for (const id of [...units]) {
    const L = els[id].states.filter((e) => !e.moving && e.vis);
    const inline = L.length && L[0].sig.split("|")[1] === "inline";
    const replaced = L.some((e, i) => i > 0 && e.own !== L[i - 1].own && !e.own.startsWith(L[i - 1].own));
    if (inline && replaced && els[id].parent >= 0) {
      units.delete(id);
      units.add(els[id].parent);
    }
  }
  const ancestors = (id) => {
    const out = [];
    for (let p = els[id].parent; p >= 0 && els[p]; p = els[p].parent) out.push(p);
    return out;
  };
  // A scrolled element stands for everything inside it (see the top of this file).
  // A picture cannot be clipped, so a box that something leaves is treated the same.
  const stands = new Set(ids.filter((id) => els[id].scroller));
  for (const u of units) {
    if (!els[u].held) continue;
    const box = ancestors(u).find((p) => els[p] && els[p].clips);
    if (box == null) continue;
    const leaves = els[u].states.some((e) => {
      if (!e.vis || e.up || e.moving) return false;
      const b = stateAt(els[box].states, e.t);
      return b.vis && (e.x < b.x - 2 || e.y < b.y - 2 || e.x + e.w > b.x + b.w + 2 || e.y + e.h > b.y + b.h + 2);
    });
    if (leaves) stands.add(box);
  }
  const scrollers = [...stands].filter((id) => !ancestors(id).some((p) => stands.has(p))).sort((a, b) => a - b);
  for (const u of [...units]) if (ancestors(u).some((p) => scrollers.includes(p))) units.delete(u);
  scrollers.forEach((u) => units.add(u));
  const inner = new Map([...units].map((u) => [u, [...units].filter((d) => d !== u && ancestors(d).includes(u))]));
  const lookText = (u, e) => {
    let text = e.text;
    for (const d of inner.get(u)) {
      const dt = stateAt(els[d].states, e.t).text;
      if (dt) text = text.replace(dt, "");
    }
    return text.replace(/\s+/g, " ").trim();
  };

  // Looks match when every style field matches; "~" (still easing) matches anything.
  const sameSig = (a, b) => {
    if (a === b) return true;
    const p = a.split("|"), q = b.split("|");
    return p.length === q.length && p.every((v, i) => v === q[i] || v === "~" || q[i] === "~");
  };
  const sameLook = (r, e, text) =>
    r.vis === e.vis && (!e.vis || (sameSig(r.sig, e.sig) && r.text === text && Math.abs(r.w - e.w) <= 1 && Math.abs(r.h - e.h) <= 1));

  const segments = [];
  // One picture per stage of what happens inside a scrolled element. A stage starts
  // when something inside starts changing: a row keeps changing while it fades in,
  // so only its first change counts, and long changes (typing) step every stageMaxMs.
  const scrollerSegments = (u) => {
    const starts = [];
    for (const id of [u, ...ids.filter((d) => ancestors(d).includes(u))]) {
      let burst = -Infinity, last = -Infinity;
      els[id].states.forEach((e, i, list) => {
        const p = list[i - 1];
        if (!p || !["vis", "sig", "own", "x", "y", "w", "h"].some((k) => p[k] !== e[k])) return;
        if (e.t - last >= stageGapMs || e.t - burst >= stageMaxMs) { starts.push(e.t); burst = e.t; }
        last = e.t;
      });
    }
    const first = els[u].states[0].t;
    const stages = [first];
    for (const t of starts.sort((p, q) => p - q)) if (t - stages[stages.length - 1] >= stageMergeMs) stages.push(t);
    // Just before the next stage (the recording sees a change up to a sample late), but at most
    // 1 s into a long stage: the next stage can be registered well after its first change (a
    // chat bubble fading in), and "just before" it would then already show it.
    const moments = stages.map((t, i) => (i + 1 < stages.length ? Math.max(t + 20, Math.min(stages[i + 1] - 120, t + 1000)) : rec.end));
    const shown = moments.map((t) => stateAt(els[u].states, t).vis);
    stages.forEach((t, i) => {
      if (!shown[i]) return;
      const at = stateAt(els[u].states, moments[i]);
      segments.push({
        unit: u, flash: false, layer: els[u].layer, captureAt: moments[i], x: at.x, y: at.y, moves: [],
        enter: i === 0 ? null : { delay: t, duration: shown[i - 1] ? appearMs : 2 * appearMs, fade: true, wipe: null, dx: 0, dy: 0 },
        exit: i + 1 < stages.length ? { delay: stages[i + 1], duration: appearMs } : null,
      });
    });
  };
  for (const u of [...units].sort((a, b) => a - b)) {
    if (scrollers.includes(u)) { scrollerSegments(u); continue; }
    const L = els[u].states;
    const runs = [];
    const flashes = [];
    let trans = null;
    for (const e of L) {
      if (e.moving) {
        if (!trans) trans = { start: e.t, first: e, peak: null };
        if (e.vis && (!trans.peak || e.op > trans.peak.op)) trans.peak = e;
        continue;
      }
      const text = e.vis ? lookText(u, e) : "";
      const last = runs[runs.length - 1];
      if (last && sameLook(last, e, text) && (!e.vis || (last.x === e.x && last.y === e.y))) {
        if (!e.vis && trans && trans.peak) flashes.push({ start: trans.start, duration: Math.max(100, e.t - trans.start) });
        if (e.vis && !e.sig.includes("~")) last.sig = e.sig; // settled: keep the concrete look
        trans = null;
        continue;
      }
      runs.push({ start: e.t, vis: e.vis, sig: e.sig, text, x: e.x, y: e.y, w: e.w, h: e.h, transIn: trans ? { start: trans.start, duration: e.t - trans.start, first: trans.first } : null });
      trans = null;
    }
    const setEnds = (list) =>
      list.forEach((r, i) => { r.end = i + 1 < list.length ? (list[i + 1].transIn ? list[i + 1].transIn.start : list[i + 1].start) : rec.end; });
    setEnds(runs);

    // Merge typing (text growing in place) and moves (same look, new place).
    const merged = [];
    for (const r of runs) {
      const prev = merged[merged.length - 1];
      // Typing: the text grows (its box may shift when it wraps); the picture is the finished text.
      // A few characters per sample (typing is ~3–7 per 100 ms, more on a busy machine): a whole message appearing at once
      // (empty → "What does this class inherit?") is a new picture, not typing.
      const grow = r.text.length - prev?.text.length;
      if (prev && prev.vis && r.vis && sameSig(prev.sig, r.sig) && grow > 0 && grow <= 20 && r.text.startsWith(prev.text)) {
        prev.typed = { start: prev.typed ? prev.typed.start : prev.start, end: r.start };
        Object.assign(prev, { sig: r.sig, text: r.text, x: r.x, y: r.y, w: r.w, h: r.h, end: r.end, captureRun: r });
        continue;
      }
      if (prev && prev.vis && r.vis && sameLook(prev, r, r.text) && (prev.x !== r.x || prev.y !== r.y)) {
        const delay = r.transIn ? r.transIn.start : r.start;
        const duration = Math.max(100, r.transIn ? r.transIn.duration : 100);
        const last = prev.moves[prev.moves.length - 1];
        if (last && delay - (last.delay + last.duration) < 150) {
          // back-to-back moves (a caret following the typing): one glide
          Object.assign(last, { toX: r.x - prev.x0, toY: r.y - prev.y0, duration: delay + duration - last.delay });
        } else {
          prev.moves.push({ delay, duration, fromX: last ? last.toX : 0, fromY: last ? last.toY : 0, toX: r.x - prev.x0, toY: r.y - prev.y0 });
        }
        prev.end = r.end;
        continue;
      }
      merged.push({ ...r, x0: r.x, y0: r.y, moves: [], captureRun: r });
    }
    // What is left that is very short (a button press, a blip) is not a state of its own.
    const kept = merged.filter((r, i) => !(r.vis && !r.typed && !r.moves.length && i > 0 && i + 1 < merged.length && r.end - r.start < minRun));
    setEnds(kept);

    const firstT = L[0].t;
    kept.forEach((r, i) => {
      if (!r.vis) return;
      const next = kept[i + 1];
      let enter = null;
      if (r.typed) {
        enter = { delay: r.typed.start, duration: Math.max(200, r.typed.end - r.typed.start), fade: false, wipe: "right", dx: 0, dy: 0 };
      } else if (r.start > firstT || r.transIn) {
        const from = r.transIn && r.transIn.first;
        const drawn = from && from.undrawn > 0.5; // a stroke drawing itself in
        const grewX = !drawn && from && from.w < r.w * 0.5, grewY = !drawn && from && from.h < r.h * 0.5;
        enter = {
          delay: r.transIn ? r.transIn.start : r.start,
          duration: Math.max(appearMs, r.transIn ? r.transIn.duration : 0),
          fade: !(drawn || grewX || grewY) || (from && from.op < 0.95),
          wipe: drawn ? els[u].dir || "right" : grewX ? "right" : grewY ? "down" : null,
          dx: from && from.vis && !grewX ? from.x - r.x : 0,
          dy: from && from.vis && !grewY ? from.y - r.y : 0,
        };
      }
      const exit = next ? { delay: next.transIn ? next.transIn.start : next.start, duration: Math.max(appearMs, next.transIn ? next.transIn.duration : 0) } : null;
      const cr = r.captureRun;
      segments.push({
        unit: u, flash: false, layer: els[u].layer,
        // well inside the stable stretch, so recording jitter cannot land it before the change
        captureAt: Math.round(cr.start + Math.min(1000, Math.max(0, (cr.end - cr.start) / 2))),
        x: r.x, y: r.y, enter, moves: r.moves, exit,
      });
    });
    for (const f of flashes) {
      const rise = Math.round(f.duration * 0.3);
      segments.push({
        unit: u, flash: true, layer: els[u].layer, captureAt: f.start + 30, x: 0, y: 0,
        enter: { delay: f.start, duration: Math.max(80, rise), fade: true, wipe: null, dx: 0, dy: 0 },
        moves: [],
        exit: { delay: f.start + rise, duration: Math.max(100, f.duration - rise) },
      });
    }
  }
  segments.sort((a, b) => a.unit - b.unit || a.captureAt - b.captureAt);
  const dropped = new Set();
  let room = maxSegments;
  for (const u of [...units].sort((a, b) => a - b)) {
    const n = segments.filter((s) => s.unit === u).length;
    if (n > room) dropped.add(u);
    else room -= n;
  }
  return {
    units: [...units].filter((u) => !dropped.has(u)).sort((a, b) => a - b),
    segments: segments.filter((s) => !dropped.has(s.unit)),
    dropped: [...dropped],
    scrollers,
  };
}

/**
 * Runs in the deck page before the replay: put the page's timers on a clock the
 * export drives (window.__ipxClock). Slide scripts schedule their demo with
 * setTimeout / setInterval / requestAnimationFrame; with the clock the replay
 * can jump straight to each picture's moment and hold still while it is taken,
 * however long that takes. The real functions stay on window.__ipxReal.
 */
/**
 * Runs in the deck page once it has loaded, before any slide is entered: note each pending
 * setTimeout and when it is due (window.__ipxTimers, id -> performance.now() due time). A demo
 * that is waiting (a cursor that moves after 3 s, a step held for 3.5 s) has a timer pending, so
 * recordTimeline keeps recording through the pause instead of taking it for the end.
 */
function trackTimers() {
  if (window.__ipxTimers) return;
  const pending = new Map();
  const realSet = window.setTimeout, realClear = window.clearTimeout;
  window.setTimeout = function (fn, ms, ...args) {
    if (typeof fn !== "function") return realSet.call(window, fn, ms, ...args);
    // The export's own page helpers (settleSlide's 10 s image wait…) are not the slide's demo:
    // puppeteer-evaluated code shows as "pptr:" in the frame that called setTimeout.
    const caller = (new Error().stack || "").split("\n")[2] || "";
    if (caller.includes("pptr:")) return realSet.call(window, fn, ms, ...args);
    let id = 0;
    id = realSet.call(window, function () { pending.delete(id); return fn.apply(this, arguments); }, ms, ...args);
    pending.set(id, performance.now() + Math.max(0, Number(ms) || 0));
    return id;
  };
  window.clearTimeout = function (id) { pending.delete(id); return realClear.call(window, id); };
  window.__ipxTimers = pending;
  window.__ipxUntrackedTimeout = realSet; // the recorder's own sleeps are not a demo waiting
}

function installClock() {
  if (window.__ipxClock) return;
  const real = {
    setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    setInterval: window.setInterval, clearInterval: window.clearInterval,
    requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame,
  };
  const queue = [];
  let now = 0;
  let seq = 0;
  const add = (fn, ms, args, every, frame) => {
    const id = 1e7 + ++seq;
    queue.push({ id, at: now + Math.max(0, Number(ms) || 0), fn, args, every, frame });
    return id;
  };
  const cancel = (id) => {
    const i = queue.findIndex((x) => x.id === id);
    if (i >= 0) queue.splice(i, 1);
  };
  // Timers started before the clock (the recording pass) are real: cancel those for real,
  // or the slide's cleanup would leave them running into the replay.
  const cancelEither = (realCancel) => (id) => (id > 1e7 ? cancel(id) : realCancel.call(window, id));
  // performance.now follows the clock too: a script that times itself with it (a count-up
  // comparing frame times with its start) moves with the replay instead of standing still.
  const realNow = performance.now.bind(performance);
  const base = realNow();
  real.performanceNow = realNow;
  performance.now = () => base + now;
  window.setTimeout = (fn, ms, ...args) => (typeof fn === "function" ? add(fn, ms, args) : 0);
  window.setInterval = (fn, ms, ...args) => (typeof fn === "function" ? add(fn, Math.max(1, Number(ms) || 0), args, Math.max(1, Number(ms) || 0)) : 0);
  window.requestAnimationFrame = (fn) => add(fn, 16, [], 0, true);
  window.clearTimeout = cancelEither(real.clearTimeout);
  window.clearInterval = cancelEither(real.clearInterval);
  window.cancelAnimationFrame = cancelEither(real.cancelAnimationFrame);
  window.__ipxReal = real;
  window.__ipxClock = {
    reset() { queue.length = 0; now = 0; },
    /**
     * Run everything due up to t (ms since the slide was entered), then settle what it started.
     * After each timer the page's promise continuations run before the next due timer is picked:
     * a script that types with `await wait(38)` schedules each next character from such a
     * continuation, and would otherwise fall behind by one step per advance.
     */
    async advance(t) {
      const settle = () => new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); });
      await settle();
      for (let guard = 0; guard < 100000; guard++) {
        let next = null;
        for (const x of queue) if (!next || x.at < next.at || (x.at === next.at && x.id < next.id)) next = x;
        if (!next || next.at > t) break;
        cancel(next.id);
        now = next.at;
        if (next.every) queue.push({ ...next, at: now + next.every });
        try { next.frame ? next.fn(performance.now()) : next.fn(...next.args); } catch (e) { console.error(e); }
        await settle();
      }
      now = Math.max(now, t);
      document.getAnimations().forEach((a) => {
        try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch (_) { /* ignore */ }
      });
    },
  };
}

/** Runs in the deck page after the replay: back to real timers (pending clock timers are dropped). */
function removeClock() {
  if (!window.__ipxClock) return;
  const { performanceNow, ...timers } = window.__ipxReal;
  if (performanceNow) performance.now = performanceNow;
  Object.assign(window, timers);
  delete window.__ipxClock;
  delete window.__ipxReal;
}

/** Runs in the deck page during the replay: jump the demo to t. */
function advanceClock(t) {
  return window.__ipxClock.advance(t); // a promise: the caller waits for the script to catch up
}

/** Runs in the deck page during the replay: tag the units so other pictures leave them out. */
function markUnits(units, scrollers = []) {
  // What enters inside a scrolled element is part of that element's pictures.
  for (const id of scrollers) {
    const el = window.__ipxEls && window.__ipxEls[id];
    if (el) el.querySelectorAll("[data-ipx-layer]").forEach((n) => n.removeAttribute("data-ipx-layer"));
  }
  for (const id of units) {
    const el = window.__ipxEls && window.__ipxEls[id];
    // A flash layer (a node lighting up in turn, pptx-export collectEntrances) keeps its own
    // picture; its final demo state is in the demo's finished picture.
    if (el && el.closest("[data-ipx-glow]")) continue;
    if (el) el.setAttribute("data-ipx-layer", `u${id}`);
  }
}

/**
 * Runs in the deck page: isolate one unit for its picture — settled (finite
 * animations finished, transitions snapped by CAPTURE_CSS), forced visible for
 * a flash — and return its padded box, or null if it has nothing to show.
 */
function soloUnit({ id, flash, pad, width, height }) {
  const el = window.__ipxEls && window.__ipxEls[id];
  if (!el || !el.isConnected) return null;
  document.documentElement.classList.add("ipx-isolate");
  el.setAttribute("data-ipx-solo", "");
  if (flash) el.setAttribute("data-ipx-flash", "");
  el.getAnimations({ subtree: true }).forEach((a) => {
    try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch (_) { /* ignore */ }
  });
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const n of [el, ...el.querySelectorAll("*")]) {
    const q = n.getBoundingClientRect();
    if (!q.width && !q.height) continue;
    l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
  }
  if (!(r >= l && b >= t)) return null;
  l = Math.max(0, Math.floor(l - pad)); t = Math.max(0, Math.floor(t - pad));
  r = Math.min(width, Math.ceil(r + pad)); b = Math.min(height, Math.ceil(b + pad));
  const own = el.getBoundingClientRect(); // where the element is now (the picture may be taken late)
  let op = 1;
  for (let n = el; n && n !== document.body; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity);
  return r - l < 2 || b - t < 2 ? null : { x: l, y: t, w: r - l, h: b - t, atX: Math.round(own.left), atY: Math.round(own.top), shown: flash || op > 0.05 };
}

/** Runs in the deck page: undo soloUnit. */
function unsoloUnit() {
  document.querySelectorAll("[data-ipx-solo],[data-ipx-flash]").forEach((n) => { n.removeAttribute("data-ipx-solo"); n.removeAttribute("data-ipx-flash"); });
  document.documentElement.classList.remove("ipx-isolate");
}

module.exports = { instantScroll, trackTimers, recordTimeline, analyzeTimeline, installClock, removeClock, advanceClock, markUnits, soloUnit, unsoloUnit, stateAt };
