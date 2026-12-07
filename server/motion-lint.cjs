/**
 * A static check of a generated slide's motion (009-faithful-futuristic-import, research R5).
 *
 * It reads the fragment's <style> blocks and inline styles with regular expressions, before the
 * IPXID token is replaced, and lists the problems in words the AI can act on:
 * - an animation whose @keyframes is defined neither in the slide nor in the deck frame;
 * - a selector or @keyframes name that is not scoped to the slide (FR-014);
 * - an endless animation that animates anything but transform, opacity and a few cheap
 *   properties (FR-016), or that cycles faster than 6 s (FR-018);
 * - more than 120 animated elements (FR-017);
 * - an entrance that ends more than 2.5 s after the slide appears (FR-018);
 * - with tier A, more than one signature animation (FR-007, research R4).
 *
 * An empty list means the motion is fine.
 */
"use strict";

const SCOPE_TOKEN = "IPXID";
/** The deck frame's own keyframes (app/storymotion/rich/shell.ts). */
const SHELL_KEYFRAMES = ["ipx-drift", "ipx-pulse", "ipx-rot", "ipx-shimmer", "ipx-breathe"];
/** What an endless animation may change: it moves, turns, scales or fades, or slides a texture. */
const LOOP_PROPERTIES = new Set(["transform", "translate", "rotate", "scale", "opacity", "fill-opacity", "stroke-opacity", "stroke-dashoffset", "offset-distance", "background-position", "animation-timing-function"]);
const MIN_LOOP_S = 6;
const MAX_ENTRANCE_S = 2.5;
const MAX_ANIMATED = 120;

const KEYWORDS = new Set(["infinite", "alternate", "alternate-reverse", "reverse", "normal", "forwards", "backwards", "both", "none", "running", "paused", "linear", "ease", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end", "initial", "inherit", "unset", "revert"]);
const TIME = /^(-?\d*\.?\d+)(ms|s)$/;

/** Split on commas that are not inside brackets. */
function splitTop(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Split on spaces that are not inside brackets. */
function tokens(text) {
  const out = [];
  let depth = 0, cur = "";
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (/\s/.test(c) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

const seconds = (t) => {
  const m = TIME.exec(t);
  return m ? Number(m[1]) / (m[2] === "ms" ? 1000 : 1) : null;
};

/** The declarations of a block, as [property, value] pairs (lower-case properties). */
function declarations(body) {
  return body.split(";").map((d) => {
    const i = d.indexOf(":");
    return i < 0 ? null : [d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/i, "").trim()];
  }).filter((d) => d && d[0] && d[1]);
}

/**
 * The style rules of a stylesheet: { selector, body } for ordinary rules (inside @media and
 * @supports too) and { keyframes, body } for each @keyframes block.
 */
function rules(css) {
  const out = [];
  const walk = (text) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      let depth = 1, j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      const kf = /^@(?:-webkit-)?keyframes\s+([^\s{]+)/i.exec(head);
      if (kf) out.push({ keyframes: kf[1], body });
      else if (/^@(media|supports|layer|container)/i.test(head)) walk(body);
      else if (!head.startsWith("@")) out.push({ selector: head, body });
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  return out;
}

/**
 * The animations a declaration list starts: { name, duration, delay, count } per animation
 * (seconds; count is Infinity for endless ones, null when unknown).
 */
function animations(decls) {
  const out = [];
  for (const [prop, value] of decls) {
    if (prop !== "animation") continue;
    for (const one of splitTop(value)) {
      const a = { name: null, duration: null, delay: null, count: 1 };
      for (const t of tokens(one)) {
        const s = seconds(t);
        if (s !== null) {
          if (a.duration === null) a.duration = s;
          else if (a.delay === null) a.delay = s;
        } else if (t === "infinite") a.count = Infinity;
        else if (/^\d*\.?\d+$/.test(t)) a.count = Number(t);
        else if (/\(/.test(t)) {
          if (/^var\(/i.test(t) && !a.name) a.name = "";
        } else if (!KEYWORDS.has(t.toLowerCase()) && a.name === null) a.name = t;
      }
      if (a.name) out.push(a);
    }
  }
  // Longhands complete (or are) the animation of the rule.
  const long = (p) => {
    const d = decls.filter(([k]) => k === p).pop();
    return d ? splitTop(d[1]) : null;
  };
  const names = long("animation-name");
  if (names) {
    for (const n of names) if (n !== "none" && !/\(/.test(n)) out.push({ name: n, duration: null, delay: null, count: 1 });
  }
  const at = (list, k) => (list ? list[k % list.length] : undefined);
  const durations = long("animation-duration"), delays = long("animation-delay"), counts = long("animation-iteration-count");
  out.forEach((a, k) => {
    if (durations) a.duration = seconds(at(durations, k)) ?? a.duration;
    if (delays) a.delay = seconds(at(delays, k)) ?? a.delay;
    if (counts) {
      const c = at(counts, k);
      a.count = c === "infinite" ? Infinity : /^\d*\.?\d+$/.test(c) ? Number(c) : a.count;
    }
  });
  return out;
}

/** The longest transition (delay + duration, seconds) of a declaration list, or 0. */
function transitionEnd(decls) {
  let end = 0;
  for (const [prop, value] of decls) {
    if (prop === "transition") {
      for (const one of splitTop(value)) {
        const times = tokens(one).map(seconds).filter((s) => s !== null);
        end = Math.max(end, (times[0] || 0) + (times[1] || 0));
      }
    }
  }
  const dur = decls.filter(([k]) => k === "transition-duration").pop();
  const del = decls.filter(([k]) => k === "transition-delay").pop();
  if (dur || del) {
    const ds = dur ? splitTop(dur[1]).map(seconds).filter((s) => s !== null) : [0];
    const ls = del ? splitTop(del[1]).map(seconds).filter((s) => s !== null) : [0];
    end = Math.max(end, Math.max(0, ...ds) + Math.max(0, ...ls));
  }
  return end;
}

/** The last compound of a selector (the element it styles): { tag, classes }. */
function target(selector) {
  const parts = selector.replace(/::?[\w-]+(\([^)]*\))?/g, "").replace(/\[[^\]]*\]/g, "").trim().split(/[\s>+~]+/).filter(Boolean);
  const last = parts[parts.length - 1] || "";
  const tag = (/^[a-zA-Z][\w-]*/.exec(last) || [""])[0].toLowerCase();
  const classes = (last.match(/\.[\w-]+/g) || []).map((c) => c.slice(1));
  return { tag, classes };
}

/** The elements of the markup (outside <style> and <script>): { tag, classes, style }. */
function elements(markup) {
  const out = [];
  const re = /<([a-zA-Z][\w-]*)([^>]*)>/g;
  let m;
  while ((m = re.exec(markup))) {
    const attrs = m[2];
    const cls = /\sclass\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    const sty = /\sstyle\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
    out.push({
      tag: m[1].toLowerCase(),
      classes: cls ? (cls[2] ?? cls[3]).split(/\s+/).filter(Boolean) : [],
      style: sty ? (sty[2] ?? sty[3]) : "",
    });
  }
  return out;
}

/** Whether a keyframes body looks like an entrance: it starts hidden (opacity 0). */
function isEntrance(body) {
  const first = /(?:^|\})\s*(from|0%)[^{]*\{([^}]*)\}/i.exec(body);
  return !!first && /opacity\s*:\s*0(\.0*)?\s*(;|$)/i.test(first[2]);
}

/** The properties a keyframes body animates. */
function keyframeProps(body) {
  const props = new Set();
  for (const m of body.matchAll(/\{([^}]*)\}/g)) for (const [p] of declarations(m[1])) props.add(p);
  return props;
}

const unscoped = (sel) => !sel.includes(`.ipx-${SCOPE_TOKEN}`);
const fmt = (s) => `${Math.round(s * 100) / 100}s`;

/**
 * The motion problems of a slide fragment (`tier` "A" also counts the signatures).
 * @param {string} html the fragment, IPXID not yet replaced
 * @param {"A"|"B"|null} [tier]
 * @returns {string[]}
 */
function motionLint(html, tier = null) {
  const s = String(html || "");
  const css = [...s.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  const markup = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const all = rules(css);
  const keyframes = new Map();
  for (const r of all) if (r.keyframes) keyframes.set(r.keyframes, r.body);
  const styleRules = all.filter((r) => r.selector);
  const problems = [];

  // Where animations start: style rules, and inline styles.
  const uses = [];
  for (const r of styleRules) {
    const decls = declarations(r.body);
    for (const a of animations(decls)) uses.push({ ...a, selector: r.selector });
  }
  const els = elements(markup);
  for (const e of els) if (e.style) for (const a of animations(declarations(e.style))) uses.push({ ...a, selector: null });

  // FR-014: scoped selectors and keyframe names.
  const loose = [...new Set(styleRules.flatMap((r) => splitTop(r.selector)).filter(unscoped))];
  if (loose.length) problems.push(`these CSS selectors are not scoped to the slide, so they can change other slides: ${loose.slice(0, 5).join(" , ")}${loose.length > 5 ? " …" : ""}. Start every selector with .ipx-${SCOPE_TOKEN}`);
  const looseKf = [...keyframes.keys()].filter((n) => !n.startsWith(`${SCOPE_TOKEN}-`));
  if (looseKf.length) problems.push(`these @keyframes names are not unique to the slide: ${looseKf.join(", ")}. Name every @keyframes ${SCOPE_TOKEN}-something`);

  // FR-015: every animation used is defined.
  const undefinedNames = [...new Set(uses.map((u) => u.name).filter((n) => !keyframes.has(n) && !SHELL_KEYFRAMES.includes(n)))];
  if (undefinedNames.length) problems.push(`these animations are used but have no @keyframes in the slide's <style>, so they do not play: ${undefinedNames.join(", ")}. Define each one (named ${SCOPE_TOKEN}-…) or remove it`);

  // FR-016 and FR-018: endless animations are cheap and slow.
  const endless = uses.filter((u) => u.count === Infinity);
  const heavy = new Map();
  for (const u of endless) {
    const body = keyframes.get(u.name);
    if (!body) continue;
    const bad = [...keyframeProps(body)].filter((p) => !LOOP_PROPERTIES.has(p) && !p.startsWith("--"));
    if (bad.length) heavy.set(u.name, bad);
  }
  if (heavy.size) problems.push(`these endless animations change ${[...new Set([...heavy.values()].flat())].join(", ")}, which is slow to draw: ${[...heavy.keys()].join(", ")}. Endless loops animate only transform and opacity (put a glow or blur on a layer and fade or scale that layer)`);
  const fast = [...new Set(endless.filter((u) => u.duration !== null && u.duration < MIN_LOOP_S).map((u) => `${u.name} (${fmt(u.duration)})`))];
  if (fast.length) problems.push(`these endless animations cycle too fast: ${fast.join(", ")}. Endless loops are slow and subtle: 6 to 40 seconds per cycle`);

  // FR-018: entrances end within 2.5 s.
  let lastEnd = 0;
  for (const u of uses) {
    if (u.count === Infinity || u.count === null) continue;
    lastEnd = Math.max(lastEnd, (u.delay || 0) + (u.duration || 0) * u.count);
  }
  for (const r of styleRules) lastEnd = Math.max(lastEnd, transitionEnd(declarations(r.body)));
  for (const e of els) {
    if (!e.style) continue;
    const decls = declarations(e.style);
    lastEnd = Math.max(lastEnd, transitionEnd(decls));
    for (const [p, v] of decls) if (p === "animation-delay" || p === "transition-delay") lastEnd = Math.max(lastEnd, seconds(v) || 0);
  }
  if (lastEnd > MAX_ENTRANCE_S) problems.push(`the entrance lasts too long (the last effect ends ${fmt(lastEnd)} after the slide appears): every entrance effect, delay included, ends within 2 seconds`);

  // FR-017: not hundreds of animated elements.
  const targets = uses.filter((u) => u.selector).flatMap((u) => splitTop(u.selector).map(target)).filter((t) => t.tag || t.classes.length);
  let animated = 0;
  for (const e of els) {
    const hit = targets.some((t) => (!t.tag || t.tag === e.tag) && t.classes.every((c) => e.classes.includes(c)))
      || /(^|;)\s*animation(-name)?\s*:/i.test(e.style);
    if (hit) animated++;
  }
  if (animated > MAX_ANIMATED) problems.push(`it animates ${animated} separate elements, which makes the slide stutter: draw a dot or particle field as one picture (one SVG pattern or one background layer) and animate that one layer`);

  // FR-007: a faithful slide has one signature animation.
  if (tier === "A") {
    const groups = new Set();
    const group = (n) => n.replace(new RegExp(`^${SCOPE_TOKEN}-`), "").replace(/[-_](\d+|[a-z])$|\d+$/i, "");
    for (const u of endless) groups.add(`loop:${group(u.name)}`);
    for (const u of uses) {
      if (u.count === Infinity || !keyframes.has(u.name)) continue;
      if (!isEntrance(keyframes.get(u.name))) groups.add(`effect:${group(u.name)}`);
    }
    if (groups.size > 1) problems.push(`this faithful slide has ${groups.size} signature animations (${[...groups].map((g) => g.split(":")[1]).join(", ")}): keep exactly ONE on the slide's main element, besides the entrances`);
  }
  return problems;
}

module.exports = { motionLint, SHELL_KEYFRAMES, LOOP_PROPERTIES };
