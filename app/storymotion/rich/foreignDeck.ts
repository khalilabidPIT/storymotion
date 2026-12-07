import { DEFAULT_TEMPLATE_ID } from "../templates.ts";
import { BRAND_FONTS } from "../fonts.ts";
import { SCOPE_TOKEN, type RichDeck, type RichSlide } from "./shell.ts";

/**
 * Open an HTML slide deck made outside StoryMotion as it is, without the AI: each
 * `<section class="slide">` becomes one slide with its own markup, pictures and animations.
 *
 * The deck's stylesheet is scoped to each slide (`.ipx-IPXID`, swapped per slide by the shell):
 * - `:root`, `html`, `body`, `#stage` and `#vp` become the slide itself;
 * - `.is-active` follows the shell's active slide;
 * - each slide keeps only the rules its own classes can match.
 * The deck's own frame (dots, progress, navigation) and its script are left out: StoryMotion's
 * shell draws its frame and runs count-ups (`data-count`, `data-suffix`) itself.
 * Works for decks laid out on a 1600×900 stage, like StoryMotion's.
 */

const SCOPE = `.ipx-${SCOPE_TOKEN}`;
/** Elements that are the page or the stage in the original deck: the slide stands in for them. */
const STAGE = /^(?::root|html|body|#stage|#vp)$/i;
const STAGE_START = /^(?::root|html|body|#stage|#vp)(?=[^\w-]|$)/i;

type CssItem = { kind: "rule"; prelude: string; body: string } | { kind: "statement"; text: string };

/** Split a stylesheet into top-level statements and `prelude { body }` blocks. */
export function cssBlocks(css: string): CssItem[] {
  const items: CssItem[] = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    let start = i;
    let prelude = "";
    // Read up to "{" or ";", skipping comments and strings.
    while (i < n && css[i] !== "{" && css[i] !== ";") {
      if (css.startsWith("/*", i)) {
        prelude += css.slice(start, i);
        const end = css.indexOf("*/", i + 2);
        i = end < 0 ? n : end + 2;
        start = i;
        continue;
      }
      if (css[i] === '"' || css[i] === "'") i = skipString(css, i);
      else if (css[i] === "}") {
        i++; // a stray closing brace
        start = i;
        prelude = "";
      } else i++;
    }
    prelude += css.slice(start, i);
    if (i >= n) break;
    if (css[i] === ";") {
      if (prelude.trim()) items.push({ kind: "statement", text: prelude.trim() + ";" });
      i++;
      continue;
    }
    const open = i;
    let depth = 0;
    for (; i < n; i++) {
      const c = css[i];
      if (css.startsWith("/*", i)) {
        const end = css.indexOf("*/", i + 2);
        i = (end < 0 ? n : end + 2) - 1;
      } else if (c === '"' || c === "'") i = skipString(css, i) - 1;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    items.push({ kind: "rule", prelude: prelude.trim(), body: css.slice(open + 1, i) });
    i++;
  }
  return items;
}

function skipString(s: string, i: number): number {
  const q = s[i];
  for (i++; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === q) return i + 1;
  }
  return s.length;
}

/** Split a selector list on top-level commas (not inside brackets or parentheses). */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(list.slice(start, i));
      start = i + 1;
    }
  }
  out.push(list.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const CLASS = /\.(-?[_a-zA-Z][\w-]*)/g;
const classesOf = (selector: string) => [...selector.replace(/\[[^\]]*\]/g, "").matchAll(CLASS)].map((m) => m[1]);

/**
 * One selector scoped to the slide, or null when it cannot match on this slide (a class the
 * slide does not use, or a page state such as `body.still`).
 */
export function scopeSelector(selector: string, slideClasses: Set<string>): string | null {
  const active = /\.is-active(?![\w-])/.test(selector);
  let s = selector.replace(/\.is-active(?![\w-])/g, "").trim();
  if (!s) return active ? `${SCOPE}.is-active` : SCOPE;
  if (!classesOf(s).every((c) => slideClasses.has(c))) return null;
  const scope = active ? `${SCOPE}.is-active` : SCOPE;
  const first = /^[^\s>+~]+/.exec(s);
  if (first && STAGE_START.test(first[0])) {
    if (!STAGE.test(first[0])) return null; // body.still, html[data-x]: a page state the slide never has
    s = s.slice(first[0].length).trim();
    return s ? `${scope} ${s}` : scope;
  }
  return `${scope} ${s}`;
}

/** The deck's stylesheet, scoped to one slide and trimmed to what can match on it. */
export function scopeCss(css: string, slideClasses: Set<string>, inlineText = ""): string {
  const imports: string[] = [];
  const keyframes = new Map<string, string>();
  const out: string[] = [];
  const walk = (items: CssItem[], into: string[]) => {
    for (const item of items) {
      if (item.kind === "statement") {
        if (/^@import\b/i.test(item.text)) imports.push(item.text);
        continue;
      }
      const p = item.prelude;
      if (/^@(?:-webkit-)?keyframes\s/i.test(p)) {
        keyframes.set(p.replace(/^@(?:-webkit-)?keyframes\s+/i, "").trim(), `${p}{${item.body}}`);
        continue;
      }
      if (/^@font-face\b/i.test(p)) {
        into.push(`${p}{${item.body}}`);
        continue;
      }
      if (/^@(?:media|supports|container|layer)\b/i.test(p)) {
        const inner: string[] = [];
        walk(cssBlocks(item.body), inner);
        if (inner.length) into.push(`${p}{${inner.join("\n")}}`);
        continue;
      }
      if (p.startsWith("@")) continue; // @page and the like: nothing for a slide
      const selectors = splitSelectors(p)
        .map((s) => scopeSelector(s, slideClasses))
        .filter((s): s is string => !!s);
      if (selectors.length && item.body.trim()) into.push(`${[...new Set(selectors)].join(",")}{${item.body.trim()}}`);
    }
  };
  walk(cssBlocks(css), out);
  const kept = out.join("\n");
  // Only the animations this slide's rules (or its inline styles) name.
  const names = `${kept}\n${inlineText}`;
  const used = [...keyframes].filter(([name]) => new RegExp(`(^|[^\\w-])${escapeRegExp(name)}([^\\w-]|$)`).test(names)).map(([, k]) => k);
  return [...imports, kept, ...used].filter(Boolean).join("\n");
}

/** Every `<section>` whose class list has "slide", outer HTML, nested sections included. */
export function slideSections(html: string): string[] {
  const out: string[] = [];
  const tag = /<(\/?)section\b[^>]*>/gi;
  let depth = 0;
  let start = -1;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(html))) {
    if (!m[1]) {
      if (depth === 0) {
        if (/\bclass\s*=\s*["'][^"']*(?<![\w-])slide(?![\w-])/i.test(m[0])) start = m.index;
        else start = -1;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(html.slice(start, tag.lastIndex));
        start = -1;
      }
    }
  }
  return out;
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return m ? decodeEntities(m[2] ?? m[3] ?? "") : "";
};
const decodeEntities = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " })[e as string] ?? m).trim();

/** The page's own inline scripts (no src, JavaScript only), in order. */
function deckScript(page: string): string {
  return [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\ssrc\s*=/i.test(attrs) && (!/\stype\s*=/i.test(attrs) || /\stype\s*=\s*["']?(text|application)\/javascript/i.test(attrs)))
    .map(([, , code]) => code.trim())
    .filter(Boolean)
    .join(";\n");
}

/**
 * Runs the original deck's script for one slide (shell slide script: `slide`, `ipx`). The script
 * sees a page that holds only this slide:
 * - look-ups outside it (the deck's dots, progress, stage) get a harmless stand-in element whose
 *   size is the slide's;
 * - its key and touch handlers are dropped, since the shell navigates;
 * - its `window.ipx` is kept to itself.
 * It starts when the slide is first shown. Each later visit replays it through the deck's own
 * `ipx.go`, when it has one.
 */
export const SCRIPT_RUNNER = `(function (slide, ipx, run) {
  var ignored = /^(key|touch)|^resize$/;
  function standIn() {
    var d = document.createElement("div");
    d.getBoundingClientRect = function () { return slide.getBoundingClientRect(); };
    return d;
  }
  var body = standIn();
  try { if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) body.classList.add("still"); } catch (e) {}
  function bound(target, name) { var v = target[name]; return typeof v === "function" ? v.bind(target) : v; }
  var doc = new Proxy(document, { get: function (t, p) {
    if (p === "querySelectorAll") return function (sel) { return Array.prototype.slice.call(slide.querySelectorAll(sel)); };
    if (p === "querySelector") return function (sel) { return slide.querySelector(sel) || standIn(); };
    if (p === "getElementById") return function (id) { return slide.querySelector("#" + CSS.escape(String(id))) || standIn(); };
    if (p === "body") return body;
    if (p === "addEventListener") return function (type, fn, o) { if (!ignored.test(type)) document.addEventListener(type, fn, o); };
    return bound(t, p);
  } });
  var api = null;
  var win = new Proxy(window, {
    get: function (t, p) {
      if (p === "ipx") return api;
      if (p === "document") return doc;
      if (p === "addEventListener") return function (type, fn, o) { if (!ignored.test(type)) window.addEventListener(type, fn, o); };
      return bound(t, p);
    },
    set: function (t, p, v) { if (p === "ipx") api = v; else t[p] = v; return true; },
  });
  var hist = { replaceState: function () {}, pushState: function () {} };
  var loc = { hash: "", search: "", href: "" };
  var started = false;
  ipx.onEnter(function () {
    if (!started) {
      started = true;
      try { run(doc, win, hist, loc); } catch (e) { console.error("imported deck script:", e); }
    } else if (api && typeof api.go === "function") {
      try { api.go(0); } catch (e) { console.error("imported deck script:", e); }
    }
  });
})`;

/**
 * The deck, or null when the page has no `<section class="slide">` (then it can only be rebuilt
 * by the AI). The page's own pictures become deck pictures, so the deck saves them once.
 */
export function parseForeignDeck(html: string, fileName: string): RichDeck | null {
  const sections = slideSections(html);
  if (!sections.length) return null;
  // Styles and scripts of the page; the deck's own frame (outside the slides) is not carried over.
  const withoutSections = html.replace(/<section\b[\s\S]*<\/section>/i, "");
  const css = [...withoutSections.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  const script = deckScript(withoutSections);
  // Classes the script adds while it runs ("show", "on"…) keep their rules.
  const scriptClasses = script
    ? [...script.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^\w-]+/)).filter((c) => /^-?[_a-zA-Z][\w-]*$/.test(c))
    : [];
  const fonts = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((l) => /rel\s*=\s*["']?stylesheet/i.test(l))
    .map((l) => attr(l, "href"))
    .filter((h) => /^https:\/\/fonts\.googleapis\.com\//.test(h))
    .map((h) => `@import url("${h}");`);

  const assets: Record<string, string> = {};
  const byUrl = new Map<string, string>();
  const used = new Set<string>();
  const slides: RichSlide[] = sections.map((section, i) => {
    let markup = section
      .replace(/<script\b[\s\S]*?<\/script>/gi, "") // the original deck's script drove its own frame
      .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, "");
    const ownCss = [...section.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
    // Pictures: stored once in the deck, shown with data-ipx-asset (as imported slides do).
    markup = markup.replace(/<img\b[^>]*>/gi, (img) => {
      const src = /\ssrc\s*=\s*("(data:image\/[^"]+)"|'(data:image\/[^']+)')/i.exec(img);
      if (!src) return img;
      const url = src[2] ?? src[3];
      let id = byUrl.get(url);
      if (!id) {
        id = `h${byUrl.size + 1}`;
        byUrl.set(url, id);
        assets[id] = url;
      }
      return img.replace(src[0], ` data-ipx-asset="${id}"`);
    });
    // The first slide may be marked active in the file; the shell decides which one is.
    const open = /^<section\b[^>]*>/i.exec(markup)![0];
    const cleanOpen = open.replace(/(\sclass\s*=\s*["'])([^"']*)/i, (_m, a, list) => a + list.split(/\s+/).filter((c: string) => c && c !== "is-active").join(" "));
    markup = cleanOpen + markup.slice(open.length);

    const classes = new Set([
      ...[...markup.matchAll(/\sclass\s*=\s*("([^"]*)"|'([^']*)')/gi)].flatMap((m) => (m[2] ?? m[3] ?? "").split(/\s+/).filter(Boolean)),
      ...scriptClasses,
    ]);
    const scoped = scopeCss([...fonts, css, ownCss].join("\n"), classes, markup.replace(/data:[^"')]+/g, ""));
    let id = `h${i + 1}`;
    while (used.has(id)) id += "x";
    used.add(id);
    const title = attr(open, "data-title") || headline(markup) || `Slide ${i + 1}`;
    const chapter = attr(open, "data-chapter");
    return {
      id,
      title: title.slice(0, 160),
      ...(chapter ? { chapter: chapter.slice(0, 60) } : {}),
      status: "ready" as const,
      html: `<style data-ipx-foreign>\n${scoped}\n</style>\n${markup}${script ? `\n<script>\n${SCRIPT_RUNNER}(slide, ipx, function (document, window, history, location) {\n${script}\n});\n</script>` : ""}`,
    };
  });

  const font = deckFont(css);
  const pageTitle = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return {
    title: (pageTitle && decodeEntities(pageTitle[1].replace(/\s+/g, " "))) || fileName.replace(/\.html?$/i, "") || "Imported presentation",
    templateId: DEFAULT_TEMPLATE_ID,
    slides,
    source: { kind: "html", fileName },
    // The deck's own font as its Brand panel font: the frame uses it, and the PowerPoint export
    // writes it in the text boxes (not the default template's fonts).
    ...(font ? { brand: { font } } : {}),
    ...(Object.keys(assets).length ? { assets } : {}),
  };
}

/**
 * The deck's font: the first family of its body (or html) font, `var(--x)` resolved from `:root`,
 * when the app knows it (fonts.json). Null otherwise.
 */
export function deckFont(css: string): string | null {
  const vars = new Map<string, string>();
  const families: string[] = [];
  for (const item of cssBlocks(css)) {
    if (item.kind !== "rule") continue;
    const sel = item.prelude.split(",").map((x) => x.trim());
    if (sel.includes(":root")) for (const m of item.body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars.set(m[1], m[2].trim());
    if (!sel.some((x) => x === "body" || x === "html")) continue;
    const ff = /(?:^|;)\s*font-family\s*:\s*([^;]+)/.exec(item.body);
    const shorthand = /(?:^|;)\s*font\s*:\s*([^;]+)/.exec(item.body);
    if (ff) families.push(ff[1]);
    // `font: 300 22px/1.4 "Ubuntu", sans-serif`: the families follow the size.
    else if (shorthand) families.push(shorthand[1].replace(/^.*?\d[\d.]*(?:px|r?em|pt|%|v[wh])(?:\/\S+)?\s+/, ""));
  }
  const known = new Map(BRAND_FONTS.map((f) => [f.name.toLowerCase(), f.name]));
  for (let value of families) {
    for (let k = 0; k < 4 && /var\(\s*--[\w-]+/.test(value); k++) value = value.replace(/var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)/, (_m, v: string) => vars.get(v) || "");
    const first = value.split(",")[0].trim().replace(/^["']|["']$/g, "").toLowerCase();
    if (known.has(first)) return known.get(first)!;
  }
  return null;
}

/** The first heading's text, for a slide without data-title. */
function headline(markup: string): string {
  const h = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(markup);
  return h ? decodeEntities(h[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")) : "";
}
