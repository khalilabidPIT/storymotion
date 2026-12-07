/*
 * Functions that run inside the deck page during an editable export (008-editable-pptx).
 * Each is passed to page.evaluate, so it must not use anything outside its own body.
 *
 *   collectText   — the active slide's text blocks that can be native text boxes (research R3)
 *   paintedLayers — which entrance layers still draw something once their text is gone (R8)
 *   EDITABLE_CSS  — capture classes: ipx-notext hides exported text from every picture (R4)
 */

/** Capture-only styles of the editable export (added to the page with the base capture CSS). */
const EDITABLE_CSS = `
html.ipx-notext [data-ipx-text]{color:transparent!important;-webkit-text-fill-color:transparent!important;-webkit-text-stroke-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}
html.ipx-notext [data-ipx-textbg]{background:none!important}
html.ipx-notext [data-ipx-bullet]::before,html.ipx-notext [data-ipx-bullet]::marker{visibility:hidden!important}
html.ipx-notext:not(.ipx-shownative) [data-ipx-native]{object-position:-100000px -100000px!important}
html.ipx-frame #ipx-slides,html.ipx-frame #ipx-slides *,html.ipx-frame .ipx-top,html.ipx-frame .ipx-top *,html.ipx-frame .ipx-rail,html.ipx-frame .ipx-rail *{visibility:hidden!important}
html.ipx-noframe,html.ipx-noframe body,html.ipx-noframe #ipx-viewport,html.ipx-noframe #ipx-stage{background:transparent!important}
html.ipx-noframe .ipx-ambient,html.ipx-noframe .ipx-grid{visibility:hidden!important}
html.ipx-noshape [data-ipx-shape]{background:none!important;border-color:transparent!important;box-shadow:none!important}
html.ipx-noshape [data-ipx-svg],html.ipx-noshape [data-ipx-svg] *{visibility:hidden!important}
html.ipx-nobackdrop [data-ipx-backdrop]{opacity:0!important}
html.ipx-backdrop .ipx-slide.is-active *,html.ipx-backdrop .ipx-top,html.ipx-backdrop .ipx-top *,html.ipx-backdrop .ipx-rail,html.ipx-backdrop .ipx-rail *{visibility:hidden!important}
html.ipx-backdrop .ipx-slide.is-active [data-ipx-backdrop],html.ipx-backdrop .ipx-slide.is-active [data-ipx-backdrop] *{visibility:visible!important}
`;

/**
 * Runs in the page after the slide has settled and collectEntrances has tagged its layers.
 * Returns { blocks: TextBlock[], notes: [{ kind: "picture-text", reason }], tokens: { display, body, mono } }
 * (specs/008-editable-pptx/data-model.md). Tags exported text data-ipx-text / data-ipx-textbg /
 * data-ipx-bullet; text that stays in the pictures keeps its colour pinned so hiding the
 * exported text cannot hide it by inheritance.
 */
function collectText({ chrome = false } = {}) {
  const root = document.documentElement;
  const tokenOf = (name) => getComputedStyle(root).getPropertyValue(name).trim();
  const tokens = { display: tokenOf("--font-display"), body: tokenOf("--font-body"), mono: tokenOf("--font-mono") };
  for (const attr of ["data-ipx-text", "data-ipx-textbg", "data-ipx-bullet", "data-ipx-pinned"]) {
    document.querySelectorAll(`[${attr}]`).forEach((n) => {
      if (attr === "data-ipx-pinned") { n.style.removeProperty("color"); n.style.removeProperty("-webkit-text-fill-color"); }
      n.removeAttribute(attr);
    });
  }
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide || slide.classList.contains("ipx-original")) return { blocks: [], notes: [], tokens };

  const first = (stack) => {
    for (const raw of String(stack || "").split(",")) {
      const n = raw.trim().replace(/^["']|["']$/g, "").trim().toLowerCase();
      if (n && !["serif", "sans-serif", "monospace", "system-ui"].includes(n)) return n;
    }
    return "";
  };
  const fam = { display: first(tokens.display), body: first(tokens.body), mono: first(tokens.mono) };
  const foreignSlide = slide.classList.contains("ipx-foreign");
  /** The first named family of a font stack, as written ("Consolas"), or null. */
  const ownFamily = (stack) => {
    for (const raw of String(stack || "").split(",")) {
      const n = raw.trim().replace(/^["']|["']$/g, "").trim();
      if (n && !["serif", "sans-serif", "monospace", "system-ui", "ui-monospace", "ui-sans-serif", "-apple-system"].includes(n.toLowerCase())) return n;
    }
    return null;
  };
  const roleOf = (cs) => {
    const f = first(cs.fontFamily);
    if (f && f === fam.mono && fam.mono !== fam.body) return "mono";
    if (f && f === fam.display && fam.display !== fam.body) return "display";
    return "body";
  };

  /** Effective size factor of an element: CSS zoom (the deck enlarges short slides) × ancestor scale transforms. */
  const scaleOf = (el) => {
    let k = el.currentCSSZoom || 1;
    for (let n = el; n && n !== root; n = n.parentElement) {
      const t = getComputedStyle(n).transform;
      if (t && t !== "none") { const m = new DOMMatrix(t); k *= Math.hypot(m.a, m.b) || 1; }
    }
    return k;
  };
  const clear = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
  // An inline-block that is only text (no background, border or padding of its own, no block
  // inside): a word of a headline split for a word-by-word entrance. It is part of the line
  // around it, so the heading stays one text box (and finds a gradient its parent paints).
  const plainWord = (el, cs) => {
    if (!clear(cs.backgroundColor)) return false;
    if (cs.backgroundImage !== "none" && !/\btext\b/.test(`${cs.backgroundClip} ${cs.webkitBackgroundClip || ""}`)) return false;
    if (["Top", "Right", "Bottom", "Left"].some((s) => (parseFloat(cs[`border${s}Width`]) || 0) > 0 && !clear(cs[`border${s}Color`]))) return false;
    if ((parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) > 4) return false;
    for (const c of el.children) if (!/^(inline|contents|inline-block)$/.test(getComputedStyle(c).display)) return false;
    return true;
  };
  const isInline = (el) => {
    const cs = getComputedStyle(el);
    const d = cs.display;
    return d === "inline" || d === "contents" || (d === "inline-block" && plainWord(el, cs));
  };
  const blockOf = (node, top) => {
    let el = node.parentElement;
    while (el && el !== top && isInline(el)) el = el.parentElement;
    return el;
  };
  const opacityOf = (el) => {
    let o = 1;
    for (let n = el; n && n !== root; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 0;
    return o;
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && opacityOf(el) >= 0.05;
  };
  const hasEffect = (el, top) => {
    for (let n = el; n && n !== top.parentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.filter && cs.filter !== "none") return true;
      if ((cs.maskImage && cs.maskImage !== "none") || (cs.webkitMaskImage && cs.webkitMaskImage !== "none")) return true;
      if (cs.clipPath && cs.clipPath !== "none") return true;
      if (cs.mixBlendMode && cs.mixBlendMode !== "normal") return true;
      if (cs.writingMode && cs.writingMode !== "horizontal-tb") return true;
      if (cs.transform && cs.transform !== "none") {
        const m = new DOMMatrix(cs.transform);
        if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) return true; // rotate / skew
      }
    }
    return false;
  };

  // Text nodes of the slide (and, with `chrome`, of the top bar and rail: deck title, chapter,
  // slide count — research R10), grouped by their block, in document order.
  const roots = [slide];
  if (chrome) for (const sel of [".ipx-top", ".ipx-rail"]) { const r = document.querySelector(sel); if (r) roots.push(r); }
  const groups = new Map();
  const rootOf = new Map();
  const notes = [];
  const illustrations = new Set();
  for (const top of roots) {
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (!t.data.trim()) continue;
      const parent = t.parentElement;
      if (!parent || parent.closest("script,style,noscript,template,button")) continue;
      const svg = parent.closest("svg");
      if (svg) { illustrations.add(svg); continue; }
      if (parent.closest('[data-ipx-layer^="u"]')) continue; // a demo unit: stays in its pictures
      if (!visible(parent)) continue;
      const block = blockOf(t, top);
      if (!block || block === top.parentElement) continue;
      if (!groups.has(block)) { groups.set(block, []); rootOf.set(block, top); }
      groups.get(block).push(t);
    }
  }
  illustrations.forEach((svg) => notes.push({ kind: "picture-text", reason: "in-illustration", chars: (svg.textContent || "").replace(/\s+/g, "").length }));

  const pin = (el) => {
    const cs = getComputedStyle(el);
    el.setAttribute("data-ipx-pinned", "");
    el.style.setProperty("color", cs.color, "important");
    el.style.setProperty("-webkit-text-fill-color", cs.webkitTextFillColor || cs.color, "important");
  };

  const lineRects = (nodes) => {
    const rects = [];
    for (const n of nodes) {
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 0.5 && q.height > 0.5) rects.push(q);
    }
    return rects;
  };
  // Lines by vertical centre: tight line-heights (0.98 on headlines) make glyph boxes of
  // consecutive lines overlap, so top/bottom overlap would merge them.
  const countLines = (rects) => {
    const sorted = [...rects].sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
    let lines = 0, centre = -Infinity, height = 0;
    for (const q of sorted) {
      const c = (q.top + q.bottom) / 2;
      if (c - centre > 0.45 * Math.min(height || q.height, q.height)) { lines++; centre = c; height = q.height; }
    }
    return lines;
  };
  const covered = (block, rects) => {
    for (const q of rects) {
      const x = q.left + q.width / 2, y = q.top + q.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === block || block.contains(el) || el.contains(block)) break;
        return true; // something that is not the block, nor around it, is painted above it
      }
    }
    return false;
  };
  const EMOJI = /\p{Extended_Pictographic}/u;
  const NOWRAP = "h1,h2,h3,.title,.h2,.h3,.statement,.kicker,.kicker b,.chip,.metric-value,.metric-label";

  const canvas = document.createElement("canvas").getContext("2d");
  const fontMetrics = (cs, k) => {
    canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = canvas.measureText("Hg");
    const size = parseFloat(cs.fontSize);
    return { ascentPx: (m.fontBoundingBoxAscent || size * 0.8) * k, descentPx: (m.fontBoundingBoxDescent || size * 0.2) * k };
  };
  const gradientOf = (el, block) => {
    for (let n = el; n && n !== block.parentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const clip = `${cs.backgroundClip} ${cs.webkitBackgroundClip || ""}`;
      if (/\btext\b/.test(clip) && /linear-gradient\(/.test(cs.backgroundImage)) {
        const s = cs.backgroundImage;
        const start = s.indexOf("linear-gradient(");
        let depth = 0, end = start;
        for (let i = start; i < s.length; i++) {
          if (s[i] === "(") depth++;
          else if (s[i] === ")" && --depth === 0) { end = i + 1; break; }
        }
        return { css: s.slice(start, end), el: n };
      }
    }
    return null;
  };
  const lineHeightOf = (cs, rects, lines, k) => {
    const lh = parseFloat(cs.lineHeight);
    if (Number.isFinite(lh) && cs.lineHeight.endsWith("px")) return lh * k;
    if (lines > 1 && rects.length) {
      const top = Math.min(...rects.map((q) => q.top)), bottom = Math.max(...rects.map((q) => q.bottom));
      return (bottom - top) / lines;
    }
    return parseFloat(cs.fontSize) * 1.2 * k;
  };
  const alignOf = (cs) => (cs.textAlign === "center" ? "ctr" : cs.textAlign === "right" || cs.textAlign === "end" ? "r" : cs.textAlign === "justify" ? "just" : "l");

  /** Runs of a block in document order; <br> becomes "\n". Nested blocks are skipped. */
  const runsOf = (block, own) => {
    const runs = [];
    const ownSet = new Set(own);
    const visit = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          // The space between two words of the block (between word spans): kept as a space.
          if (!c.data.trim() && runs.length && !runs[runs.length - 1].br) { if (!/\s$/.test(runs[runs.length - 1].text)) runs[runs.length - 1].text += " "; continue; }
          if (!ownSet.has(c)) continue;
          const el = c.parentElement;
          const cs = getComputedStyle(el);
          const pre = /^pre/.test(cs.whiteSpace);
          const text = pre ? c.data : c.data.replace(/\s+/g, " ");
          const g = gradientOf(el, block);
          if (g) g.el.setAttribute("data-ipx-textbg", "");
          el.setAttribute("data-ipx-text", "");
          const ls = parseFloat(cs.letterSpacing);
          const k = scaleOf(el);
          runs.push({
            text,
            role: roleOf(cs),
            sizePx: parseFloat(cs.fontSize) * k,
            bold: (parseInt(cs.fontWeight, 10) || 400) >= 600,
            weight: parseInt(cs.fontWeight, 10) || 400,
            shadow: cs.textShadow && cs.textShadow !== "none" ? cs.textShadow : null,
            italic: cs.fontStyle === "italic" || cs.fontStyle === "oblique",
            color: cs.color,
            gradient: g ? g.css : null,
            // Outlined text: its stroke, and whether its fill is transparent (a hollow number).
            stroke: (parseFloat(cs.webkitTextStrokeWidth) || 0) > 0 ? { color: cs.webkitTextStrokeColor, widthPx: parseFloat(cs.webkitTextStrokeWidth) * k } : null,
            noFill: !g && clear(cs.webkitTextFillColor || cs.color),
            // An HTML deck made elsewhere (.ipx-foreign) keeps each run's own font (its labels in
            // Consolas, its headings in Ubuntu), not the default template's.
            family: foreignSlide ? ownFamily(cs.fontFamily) : null,
            letterSpacingPx: Number.isFinite(ls) ? ls * k : 0,
            caps: cs.textTransform === "uppercase",
            underline: /underline/.test(cs.textDecorationLine),
            strike: /line-through/.test(cs.textDecorationLine),
            _cs: cs,
            _k: k,
          });
        } else if (c.nodeType === 1) {
          if (c.tagName === "BR") { runs.push({ br: true }); continue; }
          if (c !== block && !isInline(c)) continue; // a nested block
          visit(c);
        }
      }
    };
    visit(block);
    // Line breaks join the previous run; whitespace trimmed at the block's edges; equal runs merged.
    const out = [];
    for (const r of runs) {
      if (r.br) { if (out.length) out[out.length - 1].text += "\n"; continue; }
      const prev = out[out.length - 1];
      const same = prev && ["role", "sizePx", "bold", "weight", "italic", "color", "gradient", "shadow", "letterSpacingPx", "caps", "underline", "strike"].every((k) => prev[k] === r[k]);
      if (same) prev.text += r.text;
      else out.push(r);
    }
    if (out.length) {
      out[0].text = out[0].text.replace(/^ +/, "");
      out[out.length - 1].text = out[out.length - 1].text.replace(/ +$/, "");
    }
    return out.filter((r) => r.text.length);
  };

  const bulletOf = (li, k) => {
    const list = li.parentElement;
    const cs = getComputedStyle(li);
    const pad = (parseFloat(cs.paddingLeft) || 0) * k;
    if (list && list.classList.contains("list")) {
      // The accent dot: its colour, or the first colour of its gradient.
      const dot = getComputedStyle(li, "::before");
      const transparent = /rgba\(.*,\s*0\)$|^transparent$/.test(dot.backgroundColor);
      const fromImage = (dot.backgroundImage.match(/rgba?\([^)]*\)|color\([^)]*\)/) || [])[0];
      return { char: "•", autonum: false, color: transparent && fromImage ? fromImage : dot.backgroundColor, indentPx: pad || 24, inside: true };
    }
    if (list && list.classList.contains("checks")) return { char: "✓", autonum: false, color: getComputedStyle(li, "::before").color, indentPx: pad || 24, inside: true };
    const type = cs.listStyleType;
    if (!type || type === "none") {
      // The deck's own marker drawn with ::before (a dot, a glyph): a native bullet in its colour.
      const mark = getComputedStyle(li, "::before");
      if (!mark.content || mark.content === "none" || mark.content === "normal" || mark.display === "none") return null;
      const glyph = mark.content.replace(/^["']|["']$/g, "").trim();
      const transparentBg = /rgba\(.*,\s*0\)$|^transparent$/.test(mark.backgroundColor);
      const fromImage = (mark.backgroundImage.match(/rgba?\([^)]*\)|color\([^)]*\)/) || [])[0];
      const color = glyph ? mark.color : transparentBg ? fromImage || mark.color : mark.backgroundColor;
      const char = glyph && [...glyph].length === 1 ? glyph : "•";
      return { char, autonum: false, color, indentPx: pad || 24, inside: true };
    }
    const indent = parseFloat(cs.fontSize) * 1.25 * k;
    if (/decimal|numer/.test(type)) return { char: null, autonum: true, color: cs.color, indentPx: indent, inside: false };
    return { char: "•", autonum: false, color: cs.color, indentPx: indent, inside: false };
  };

  const blocks = [];
  let z = 0;
  for (const [block, own] of groups) {
    z++;
    const text = own.map((n) => n.data).join("");
    const rects = lineRects(own);
    let reason = null;
    if (EMOJI.test(text)) reason = "emoji";
    else if (hasEffect(block, rootOf.get(block))) reason = "effect"; // a text shadow or glow is written as a PowerPoint text effect
    else if (covered(block, rects)) reason = "covered";
    if (reason) {
      notes.push({ kind: "picture-text", reason, chars: text.replace(/\s+/g, "").length });
      pin(block);
      continue;
    }
    const runs = runsOf(block, own);
    if (!runs.length || !rects.length) continue;
    const cs = getComputedStyle(block);
    const kb = scaleOf(block);
    const lines = countLines(rects);
    const box = block.getBoundingClientRect();
    const padL = (parseFloat(cs.paddingLeft) || 0) * kb, padR = (parseFloat(cs.paddingRight) || 0) * kb;
    const bL = (parseFloat(cs.borderLeftWidth) || 0) * kb, bR = (parseFloat(cs.borderRightWidth) || 0) * kb;
    const textTop = Math.min(...rects.map((q) => q.top));
    const textBottom = Math.max(...rects.map((q) => q.bottom));
    const textLeft = Math.min(...rects.map((q) => q.left));
    const textRight = Math.max(...rects.map((q) => q.right));
    const balance = /balance/.test(cs.textWrap || cs.textWrapStyle || "");
    let x = box.left + bL + padL, w = box.width - bL - bR - padL - padR;
    if (balance || lines === 1) {
      // Balanced headings and single lines: the text's own width (PowerPoint wraps greedily).
      if (alignOf(cs) === "ctr") { const c = (textLeft + textRight) / 2, half = Math.max(textRight - textLeft, 1) / 2; x = c - half; w = half * 2; }
      else if (alignOf(cs) === "r") { x = textLeft; w = textRight - textLeft; }
      else { x = textLeft; w = textRight - textLeft; }
    }
    const isLi = block.tagName === "LI";
    const bullet = isLi ? bulletOf(block, kb) : null;
    if (bullet) {
      block.setAttribute("data-ipx-bullet", "");
      if (bullet.inside) { x = box.left + bL; w += padL; }
      else { x -= bullet.indentPx; w += bullet.indentPx; }
    }
    const lh = lineHeightOf(cs, rects, lines, kb);
    const fm = fontMetrics(runs[0]._cs, runs[0]._k);
    runs.forEach((r) => { delete r._cs; delete r._k; });
    const layerEl = block.closest("[data-ipx-layer]:not([data-ipx-glow])");
    const layer = layerEl && /^\d+$/.test(layerEl.getAttribute("data-ipx-layer")) ? Number(layerEl.getAttribute("data-ipx-layer")) : null;
    const item = {
      x, y: textTop, w: Math.max(w, 1), h: Math.max(textBottom - textTop, lh * lines),
      align: alignOf(cs), lines, noWrap: lines === 1 && (block.matches(NOWRAP) || rootOf.get(block) !== slide || runs.reduce((n, r) => n + r.text.length, 0) <= 30), layer, z, chrome: rootOf.get(block) !== slide,
      firstLine: fm,
      paragraphs: [{ bullet: bullet ? { char: bullet.char, autonum: bullet.autonum, color: bullet.color, indentPx: bullet.indentPx } : null, spaceBeforePx: 0, lineHeightPx: lh, runs }],
      _li: isLi ? block : null,
    };
    // Consecutive items of one list, in the same layer: one text box, one paragraph each.
    const prev = blocks[blocks.length - 1];
    if (isLi && prev && prev._li && prev._li.parentElement === block.parentElement && prev.layer === layer) {
      const prevBox = prev._li.getBoundingClientRect();
      const gap = Math.max(0, box.top - prevBox.bottom) + ((parseFloat(cs.paddingTop) || 0) + (parseFloat(getComputedStyle(prev._li).paddingBottom) || 0)) * kb;
      item.paragraphs[0].spaceBeforePx = gap;
      prev.paragraphs.push(item.paragraphs[0]);
      const right = Math.max(prev.x + prev.w, item.x + item.w);
      prev.x = Math.min(prev.x, item.x);
      prev.w = right - prev.x;
      prev.h = item.y + item.h - prev.y;
      prev.lines += lines;
      prev.noWrap = false;
      prev._li = block;
      continue;
    }
    blocks.push(item);
  }
  blocks.forEach((b) => delete b._li);
  return { blocks, notes, tokens };
}

/**
 * Runs in the page after collectText: for each tagged entrance layer (data-ipx-layer="n"),
 * whether anything but its exported text paints (a background, border, shadow, picture,
 * SVG, a pseudo-element, or text that stays a picture). Layers that only held text get no picture.
 */
function paintedLayers({ count }) {
  const paints = (el) => {
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") return false;
    if (el.hasAttribute("data-ipx-native")) return cs.boxShadow !== "none"; // its own picture: only its shadow or glow stays here
    if (/^(IMG|SVG|VIDEO|CANVAS|PICTURE|IFRAME|svg)$/.test(el.tagName)) return true;
    // A drawing inside an SVG left in the pictures (a path, a circle): its fill or stroke paints.
    if (el instanceof SVGGraphicsElement && !el.closest("[data-ipx-svg]")) return true;
    if (cs.backgroundImage !== "none" && !el.hasAttribute("data-ipx-textbg")) return true;
    const bg = cs.backgroundColor;
    if (bg && !/rgba\(.*,\s*0\)$/.test(bg) && bg !== "transparent") return true;
    if (cs.boxShadow !== "none") return true;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if ((parseFloat(cs[`border${side}Width`]) || 0) > 0 && !/rgba\(.*,\s*0\)$/.test(cs[`border${side}Color`])) return true;
    }
    if (cs.outlineStyle !== "none" && (parseFloat(cs.outlineWidth) || 0) > 0) return true;
    for (const pseudo of ["::before", "::after"]) {
      const p = getComputedStyle(el, pseudo);
      if (p.content && p.content !== "none" && p.content !== "normal" && p.display !== "none") return true;
    }
    // Text that is not exported (it stays in the pictures).
    for (const c of el.childNodes) if (c.nodeType === 3 && c.data.trim() && !el.hasAttribute("data-ipx-text")) return true;
    return false;
  };
  return Array.from({ length: count }, (_, i) => {
    const layer = document.querySelector(`[data-ipx-layer="${i}"]`);
    if (!layer) return false;
    const stack = [layer];
    while (stack.length) {
      const el = stack.pop();
      if (el !== layer && el.hasAttribute("data-ipx-layer")) continue; // a nested layer has its own picture
      if (paints(el)) return true;
      stack.push(...el.children);
    }
    return false;
  });
}

/**
 * Runs in the page: hold the frame's drifting glows at their first frame, so the master picture
 * and every slide picture taken over the frame agree (R10).
 */
function freezeFrame() {
  const ambient = document.querySelector(".ipx-ambient");
  if (!ambient) return;
  document.getAnimations().forEach((a) => {
    const t = a.effect && a.effect.target;
    if (t && ambient.contains(t)) { try { a.pause(); a.currentTime = 0; } catch (_) { /* ignore */ } }
  });
}

/**
 * Runs in the page after nativePictures, collectShapes and collectSvgs: keep the slide's stacking
 * order right. Native items are stacked by kind in the slide (shapes under the pictures, native
 * pictures and SVGs above them), not by their place in the page, so an item is placed natively
 * only when that cannot put it on the wrong side of something that stays in a picture:
 *   - a shape: nothing painted before it (beneath it) overlaps it, nor a native picture;
 *   - a native picture: nothing painted after it (above it) overlaps it;
 *   - an SVG: nothing painted after it overlaps it, nor a native picture after it.
 * The others go back into the pictures (their tag is removed). Elements covering the whole stage
 * at the very bottom of the slide (its own background, with no content) are tagged
 * data-ipx-backdrop: captured once, under everything, and left out of the other pictures.
 * Returns { natives, shapes, svgs }: the indices / keys dropped, and the backdrop count.
 */
function zGuard() {
  const slide = document.querySelector(".ipx-slide.is-active");
  const none = { natives: [], shapes: [], svgs: [], backdrops: 0 };
  if (!slide || slide.classList.contains("ipx-original")) return none;
  document.querySelectorAll("[data-ipx-backdrop]").forEach((n) => n.removeAttribute("data-ipx-backdrop"));
  const W = innerWidth, H = innerHeight;
  const transparent = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
  const shown = (el) => (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true);
  const paintsItself = (el, cs) => {
    if (/^(IMG|svg|VIDEO|CANVAS|PICTURE|IFRAME)$/.test(el.tagName)) return true;
    if (cs.backgroundImage !== "none" && !el.hasAttribute("data-ipx-textbg")) return true;
    if (!transparent(cs.backgroundColor) || cs.boxShadow !== "none") return true;
    for (const side of ["Top", "Right", "Bottom", "Left"]) if ((parseFloat(cs[`border${side}Width`]) || 0) > 0 && !transparent(cs[`border${side}Color`])) return true;
    for (const p of ["::before", "::after"]) {
      const q = getComputedStyle(el, p);
      if (q.content && q.content !== "none" && q.content !== "normal" && q.display !== "none" && q.visibility !== "hidden" && parseFloat(q.opacity) > 0.02) return true;
    }
    for (const c of el.childNodes) if (c.nodeType === 3 && c.data.trim() && !el.hasAttribute("data-ipx-text")) return true; // text kept in the picture
    return false;
  };
  // Painting elements in page order; an SVG counts as one (its insides are drawn with it).
  const items = [];
  const walk = (el) => {
    for (const c of el.children) {
      const cs = getComputedStyle(c);
      if (cs.display === "none") continue;
      const r = c.getBoundingClientRect();
      const kind = c.hasAttribute("data-ipx-native") ? "native" : c.hasAttribute("data-ipx-shape") ? "shape" : c.hasAttribute("data-ipx-svg") ? "svg" : null;
      if (kind) items.push({ el: c, r, kind, key: c.getAttribute(kind === "native" ? "data-ipx-native" : kind === "shape" ? "data-ipx-shape" : "data-ipx-svg") });
      // A whole-stage texture laid over everything with a blend mode (a paper / light-leak overlay,
      // pointer-events: none) tints what is under it; it must not push every photo and shape
      // back into the slide picture. It stays in the art, beneath the native pieces.
      const texture = cs.mixBlendMode !== "normal" && cs.pointerEvents === "none" && r.width >= 0.95 * W && r.height >= 0.95 * H && !(c.textContent || "").trim();
      if (kind === "native" ? cs.boxShadow !== "none" : !kind && !texture && shown(c) && paintsItself(c, cs) && r.width > 0 && r.height > 0) items.push({ el: c, r, kind: "paint" });
      // A shape's children paint on their own (its text, its icons); an SVG is drawn whole.
      if (c.tagName !== "svg" && !c.closest("svg")) walk(c);
    }
  };
  walk(slide);
  // The slide's own background: whole-stage painting elements with no content, before anything else.
  let backdrops = 0;
  for (const it of items) {
    if (it.kind !== "paint") break;
    const r = it.r;
    const cover = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0));
    if (cover < 0.95 * W * H || (it.el.textContent || "").trim() || it.el.querySelector("img,svg,video,canvas,iframe")) break;
    // Inside an entrance layer (a whole scene fading in) it stays in that layer's picture, which
    // stays one compact opaque picture; what lies on it then goes back into that picture too.
    if (it.el.closest("[data-ipx-layer]")) break;
    it.el.setAttribute("data-ipx-backdrop", "");
    it.backdrop = true;
    backdrops++;
  }
  const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const blocking = (it) => !it.backdrop && (it.kind === "paint" || it.kind === "native" || it.kind === "svg");
  const dropped = { natives: [], shapes: [], svgs: [], backdrops };
  // Until nothing changes: an item sent back into the pictures paints there, so an item checked
  // before it may now be on the wrong side (a full-slide veil that stays a picture lies over a
  // native photo, which must then go back into the picture beneath the veil too).
  let changed = true;
  const check = (it, i) => {
    if (it.kind === "paint" || it.backdrop) return;
    const before = items.slice(0, i).filter((o) => o.el !== it.el), after = items.slice(i + 1).filter((o) => o.el !== it.el);
    let wrong = false;
    if (it.kind === "shape") wrong = before.some((o) => blocking(o) && !it.el.contains(o.el) && overlap(o.r, it.r));
    else if (it.kind === "native") wrong = after.some((o) => o.kind === "paint" && !o.backdrop && overlap(o.r, it.r));
    else wrong = after.some((o) => (o.kind === "paint" || o.kind === "native") && !o.backdrop && !it.el.contains(o.el) && overlap(o.r, it.r));
    if (!wrong) return;
    if (it.kind === "native") { dropped.natives.push(Number(it.key)); it.el.removeAttribute("data-ipx-native"); }
    else if (it.kind === "shape") { dropped.shapes.push(Number(it.key)); it.el.removeAttribute("data-ipx-shape"); }
    else { dropped.svgs.push(Number(it.key)); it.el.removeAttribute("data-ipx-svg"); }
    it.kind = "paint"; // back in the picture: it now blocks the items after it like any painting
    changed = true;
  };
  while (changed) {
    changed = false;
    items.forEach(check);
  }
  return dropped;
}

/**
 * Runs in the page once the slide has settled: hide what an endless animation sweeps across the
 * slide by moving its box (left / top / right / bottom: a light beam, a scan line). Paused at an
 * arbitrary moment it would sit mid-way, a stripe the live slide only flashes. Every endless
 * pseudo-element animation (a sweep, a sheen) goes back to its first keyframe instead (where it
 * starts, off the box or transparent).
 */
function hideSweeps() {
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide) return 0;
  const MOVES = /^(left|top|right|bottom|inset|insetInline|insetBlock)/;
  let hidden = 0;
  for (const a of slide.getAnimations({ subtree: true })) {
    const fx = a.effect;
    if (!fx || !fx.target || Number.isFinite(fx.getComputedTiming().activeDuration)) continue;
    // An endless pseudo-element animation (a sheen gliding across a badge with transform) is never
    // a looping layer of its own: paused mid-way it would be baked into the slide picture, a frozen
    // streak. It goes back to its first keyframe (its rest: off the box or transparent).
    if (fx.pseudoElement) {
      try { a.pause(); a.currentTime = 0; } catch (_) { /* ignore */ }
      continue;
    }
    const moves = fx.getKeyframes().some((k) => Object.keys(k).some((p) => MOVES.test(p)));
    if (!moves) continue;
    const el = fx.target;
    if (el.querySelector("img,svg,video") || (el.textContent || "").trim()) continue; // content, not a sweep
    if (el.hasAttribute("data-ipx-layer")) continue; // exported as a looping layer (it stays inside its box)
    el.style.setProperty("visibility", "hidden", "important");
    hidden++;
  }
  return hidden;
}

/**
 * Runs in the page with html.ipx-notext ipx-noframe ipx-bg on: the regions of the active slide
 * (and top bar / rail) that still draw something, as clips (stage px). Boxes of painting
 * elements, padded for shadows and glows, are merged when they overlap or are close. A region
 * is `opaque` when it lies inside one element with an opaque, square background that is fully
 * opaque itself (R11: JPEG then, PNG otherwise).
 */
function artRegions({ pad, gap, width, height }) {
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide) return [];
  const roots = [slide, document.querySelector(".ipx-top"), document.querySelector(".ipx-rail")].filter(Boolean);
  const transparent = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
  const opacityChain = (el) => { let o = 1; for (let n = el; n && n !== document.documentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 0; return o; };
  const hidden = (el) => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.matches("[data-ipx-layer]:not([data-ipx-recolor]),[data-ipx-svg],[data-ipx-video],.ipx-nav,.ipx-dots")) return true;
    }
    const cs = getComputedStyle(el);
    // A native picture is placed on its own; only its shadow or glow (rings) stays in the art.
    if (el.hasAttribute("data-ipx-native") && cs.boxShadow === "none") return true;
    return cs.visibility === "hidden" || cs.display === "none" || opacityChain(el) < 0.02;
  };
  const glows = (el, cs) => cs.boxShadow !== "none" || (cs.filter && cs.filter !== "none") || (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
    ["::before", "::after"].some((p) => { const q = getComputedStyle(el, p); return q.content && q.content !== "none" && q.content !== "normal"; }) ||
    /^(svg|SVG)$/.test(el.tagName);
  const paints = (el, cs) => {
    if (el.hasAttribute("data-ipx-native")) return cs.boxShadow !== "none";
    if (/^(IMG|svg|SVG|VIDEO|CANVAS|PICTURE|IFRAME)$/.test(el.tagName)) return true;
    if (cs.backgroundImage !== "none" && !el.hasAttribute("data-ipx-textbg")) return true;
    if (!transparent(cs.backgroundColor)) return true;
    if (cs.boxShadow !== "none") return true;
    for (const side of ["Top", "Right", "Bottom", "Left"]) if ((parseFloat(cs[`border${side}Width`]) || 0) > 0 && !transparent(cs[`border${side}Color`])) return true;
    if (cs.outlineStyle !== "none" && (parseFloat(cs.outlineWidth) || 0) > 0) return true;
    for (const p of ["::before", "::after"]) {
      const q = getComputedStyle(el, p);
      if (q.content && q.content !== "none" && q.content !== "normal" && q.display !== "none" && q.visibility !== "hidden") return true;
    }
    for (const c of el.childNodes) if (c.nodeType === 3 && c.data.trim() && !el.hasAttribute("data-ipx-text")) return true; // text kept in the picture
    return false;
  };
  const boxes = [];
  const solid = [];
  for (const top of roots) {
    for (const el of [top, ...top.querySelectorAll("*")]) {
      if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue; // the <svg> box covers its children
      if (hidden(el)) continue;
      const cs = getComputedStyle(el);
      if (!paints(el, cs)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 0.5 && r.height < 0.5) continue;
      const p = glows(el, cs) ? pad : 2;
      boxes.push({ l: r.left - p, t: r.top - p, r: r.right + p, b: r.bottom + p });
      const radius = ["TopLeft", "TopRight", "BottomLeft", "BottomRight"].some((k) => parseFloat(cs[`border${k}Radius`]) > 0);
      const bg = cs.backgroundColor.match(/[\d.]+/g);
      const alphaOne = bg && (bg.length < 4 || parseFloat(bg[3]) >= 1);
      if (!transparent(cs.backgroundColor) && alphaOne && !radius && opacityChain(el) >= 1) solid.push(r);
    }
  }
  // Merge boxes that overlap or are within `gap` px, until nothing changes.
  let merged = boxes.map((b) => ({ ...b }));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const a = merged[i], c = merged[j];
        if (a.l - gap <= c.r && c.l - gap <= a.r && a.t - gap <= c.b && c.t - gap <= a.b) {
          merged[i] = { l: Math.min(a.l, c.l), t: Math.min(a.t, c.t), r: Math.max(a.r, c.r), b: Math.max(a.b, c.b) };
          merged.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  return merged
    .map((m) => {
      const l = Math.max(0, Math.floor(m.l)), t = Math.max(0, Math.floor(m.t));
      const r = Math.min(width, Math.ceil(m.r)), b = Math.min(height, Math.ceil(m.b));
      return { x: l, y: t, w: r - l, h: b - t };
    })
    .filter((q) => q.w >= 2 && q.h >= 2)
    .map((q) => {
      // A region that is one opaque element (within the 2 px padding, rounded outwards) is clipped to it exactly: JPEG.
      const s = solid.find((e) => e.left <= q.x + 3.5 && e.top <= q.y + 3.5 && e.right >= q.x + q.w - 3.5 && e.bottom >= q.y + q.h - 3.5);
      return s ? { x: s.left, y: s.top, w: s.width, h: s.height, opaque: true } : { ...q, opaque: false };
    });
}

/**
 * Runs in the page after collectText: the active slide's original pictures (<img data-ipx-asset>)
 * that become native pictures of their own bytes (R11): visible, not inside a demo unit or an
 * SVG, without filters or partial opacity. Each is tagged data-ipx-native (hidden from the other
 * pictures) and returned with its place, crop (object-fit: cover) and corner rounding.
 */
function nativePictures({ usable = [] } = {}) {
  const allowed = new Set(usable);
  document.querySelectorAll("[data-ipx-native]").forEach((n) => n.removeAttribute("data-ipx-native"));
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide || slide.classList.contains("ipx-original")) return [];
  const out = [];
  // Original pictures (assets) and pictures written inline as data: URLs (imported HTML decks).
  const INLINE = /^data:image\/(png|jpe?g|gif|webp);base64,/i;
  const WEBP = /^data:image\/webp;base64,/i;
  // 010 (research R2): PowerPoint does not read WebP everywhere, so a WebP picture (the
  // transparent pictures of a lighter import, or one written inline) is redrawn as PNG, with its
  // transparency, at most 2400 px on its long side. Null when it cannot be drawn.
  const toPng = (img) => {
    try {
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    } catch (_) {
      return null;
    }
  };
  // A photo's gentle colour grade (saturate(1.08) contrast(1.04)) is no reason to flatten it
  // into the slide art: only saturate / contrast / brightness within 15% of neutral count as gentle.
  const mildFilter = (f) => {
    const fns = String(f).match(/[a-z-]+\([^)]*\)/g) || [];
    return fns.length > 0 && fns.every((fn) => {
      const m = /^(saturate|contrast|brightness)\(\s*([\d.]+)(%?)\s*\)$/.exec(fn);
      if (!m) return false;
      const v = parseFloat(m[2]) / (m[3] ? 100 : 1);
      return v >= 0.85 && v <= 1.15;
    });
  };
  const imgs = Array.from(slide.querySelectorAll("img"));
  for (const img of imgs) {
    const id = img.getAttribute("data-ipx-asset");
    const inline = !id && INLINE.test(img.getAttribute("src") || "") ? img.getAttribute("src") : null;
    if (id ? !allowed.has(id) : !inline) continue;
    if (img.closest('[data-ipx-layer^="u"]') || img.closest("svg") || !img.complete || !img.naturalWidth) continue;
    let ok = true, opacity = 1;
    for (let n = img; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      opacity *= parseFloat(cs.opacity) || 0;
      if ((cs.filter && cs.filter !== "none" && !mildFilter(cs.filter)) || (cs.maskImage && cs.maskImage !== "none") || (cs.clipPath && cs.clipPath !== "none") || (cs.mixBlendMode && cs.mixBlendMode !== "normal")) ok = false;
      if (cs.transform && cs.transform !== "none") { const m = new DOMMatrix(cs.transform); if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) ok = false; }
    }
    const cs = getComputedStyle(img);
    if (!ok || opacity < 0.98 || cs.visibility === "hidden" || cs.display === "none") continue;
    const r = img.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const nw = img.naturalWidth, nh = img.naturalHeight;
    const fit = cs.objectFit;
    const [px, py] = (cs.objectPosition || "50% 50%").split(/\s+/).map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : 0.5));
    let box = { x: r.left, y: r.top, w: r.width, h: r.height };
    let crop = null;
    if (fit === "contain" || fit === "scale-down" || fit === "none") {
      const s = Math.min(r.width / nw, r.height / nh, fit === "contain" ? Infinity : 1);
      const w = nw * s, h = nh * s;
      box = { x: r.left + (r.width - w) * px, y: r.top + (r.height - h) * py, w, h };
    } else if (fit === "cover") {
      const s = Math.max(r.width / nw, r.height / nh);
      const vw = r.width / s, vh = r.height / s; // visible part, in image px
      const l = (nw - vw) * px, t = (nh - vh) * py;
      crop = { l: l / nw, t: t / nh, r: (nw - vw - l) / nw, b: (nh - vh - t) / nh };
    }
    // Corner rounding from the picture or a clipping frame around it (.shot).
    // (a percentage radius, 50% = a circle, is a share of the smaller side; a frame with a ring or
    // border around the picture is up to 8 px larger than it)
    const radiusOf = (css, box) => (/%$/.test(css) ? (parseFloat(css) / 100) * Math.min(box.width, box.height) : parseFloat(css) || 0);
    let radius = radiusOf(cs.borderTopLeftRadius, r);
    const frame = img.parentElement;
    if (!radius && frame && getComputedStyle(frame).overflow !== "visible") {
      const fb = frame.getBoundingClientRect();
      if (Math.abs(fb.width - r.width) < 8 && Math.abs(fb.height - r.height) < 8) radius = radiusOf(getComputedStyle(frame).borderTopLeftRadius, r);
    }
    const layerEl = img.closest("[data-ipx-layer]:not([data-ipx-glow])");
    const layer = layerEl && /^\d+$/.test(layerEl.getAttribute("data-ipx-layer")) ? Number(layerEl.getAttribute("data-ipx-layer")) : null;
    // Depth: the last entrance layer that comes before this picture in the page and does not
    // contain it. The picture must sit above that layer's picture, as it does on the page
    // (a photo laid over a card that fades in), whatever scene layer it animates with.
    let after = null;
    document.querySelectorAll("[data-ipx-layer]").forEach((le) => {
      const ix = le.getAttribute("data-ipx-layer");
      if (!/^\d+$/.test(ix) || le.contains(img)) return;
      if (le.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING && (after === null || Number(ix) > after)) after = Number(ix);
    });
    // A WebP picture goes in as PNG (src); any other asset as its own bytes (assetId).
    const webp = WEBP.test(img.currentSrc || img.getAttribute("src") || "");
    const src = webp ? toPng(img) : inline;
    if (webp && !src) continue;
    img.setAttribute("data-ipx-native", String(out.length));
    out.push({ assetId: id, src, alt: img.getAttribute("alt") || "", ...box, crop, radius: radius * (img.currentCSSZoom || 1), layer, after });
  }
  return out;
}

/**
 * Runs in the page (editable): each tagged layer's box — padded only when something in it glows
 * or casts a shadow — and whether it is opaque (one opaque, square, fully opaque element covers
 * it: JPEG), or null when the layer draws nothing (R11).
 */
function layerBoxes({ count, pad, width, height }) {
  const transparent = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
  const opacityChain = (el) => { let o = 1; for (let n = el; n && n !== document.documentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 0; return o; };
  const glows = (el, cs) => cs.boxShadow !== "none" || (cs.filter && cs.filter !== "none") || (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
    ["::before", "::after"].some((p) => { const q = getComputedStyle(el, p); return q.content && q.content !== "none" && q.content !== "normal"; }) ||
    /^(svg|SVG)$/.test(el.tagName) || cs.textShadow !== "none";
  return Array.from({ length: count }, (_, i) => document.querySelector(`[data-ipx-layer="${i}"]`)).map((el) => {
    if (!el) return null;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, p = 2;
    for (const n of [el, ...el.querySelectorAll("*")]) {
      if (n.hasAttribute("data-ipx-native")) continue;
      const q = n.getBoundingClientRect();
      if (!q.width && !q.height) continue;
      l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
      if (p < pad && glows(n, getComputedStyle(n))) p = pad;
    }
    if (!(r >= l && b >= t)) return null;
    const box = { l: Math.max(0, Math.floor(l - p)), t: Math.max(0, Math.floor(t - p)), r: Math.min(width, Math.ceil(r + p)), b: Math.min(height, Math.ceil(b + p)) };
    if (box.r - box.l < 2 || box.b - box.t < 2) return null;
    const cs = getComputedStyle(el);
    const bg = cs.backgroundColor.match(/[\d.]+/g);
    const square = !["TopLeft", "TopRight", "BottomLeft", "BottomRight"].some((k) => parseFloat(cs[`border${k}Radius`]) > 0);
    const er = el.getBoundingClientRect();
    const tol = p + 1.5; // the padded box is rounded outwards
    const opaque = !transparent(cs.backgroundColor) && bg && (bg.length < 4 || parseFloat(bg[3]) >= 1) && square && opacityChain(el) >= 1 && p === 2 &&
      er.left <= box.l + tol && er.top <= box.t + tol && er.right >= box.r - tol && er.bottom >= box.b - tol;
    // An opaque layer is clipped to the element itself: a JPEG has no transparency for a margin.
    if (opaque) return { x: er.left, y: er.top, w: er.width, h: er.height, opaque: true };
    return { x: box.l, y: box.t, w: box.r - box.l, h: box.b - box.t, opaque: false };
  });
}

/**
 * Runs in the page: a PNG screenshot (base64) re-encoded as JPEG (base64) when every pixel is
 * opaque — photos and full-bleed backgrounds, however they are drawn — else null (R11). The
 * browser decodes and encodes; no image library on the server.
 */
async function jpegIfOpaque({ png, quality }) {
  const img = new Image();
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = `data:image/png;base64,${png}`; });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let k = 3; k < data.length; k += 4) if (data[k] < 255) return null;
  return canvas.toDataURL("image/jpeg", quality).replace(/^data:image\/jpeg;base64,/, "");
}

/** Runs in the page: the kept original on the active slide (007) — its asset and where the picture shows — or null. */
function keptOriginal({ usable = [] } = {}) {
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide || !slide.classList.contains("ipx-original")) return null;
  const img = slide.querySelector("img[data-ipx-asset]");
  if (!img || !img.naturalWidth || !usable.includes(img.getAttribute("data-ipx-asset"))) return null;
  const r = img.getBoundingClientRect();
  const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
  const w = img.naturalWidth * s, h = img.naturalHeight * s;
  return { assetId: img.getAttribute("data-ipx-asset"), x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h };
}

/**
 * Runs in the page after collectText (research R15): plain boxes that become native shapes —
 * a solid or single linear-gradient background, uniform corners and solid border, at most one
 * outer shadow without spread, no blur / mask / clip / blend, no rotation. Tagged data-ipx-shape
 * (html.ipx-noshape removes only their own background, border and shadow from the pictures).
 * Returns { shapes: NativeShape[], notes: [{ kind: "effect", reason }] }.
 */
function collectShapes() {
  document.querySelectorAll("[data-ipx-shape]").forEach((n) => n.removeAttribute("data-ipx-shape"));
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide || slide.classList.contains("ipx-original")) return { shapes: [], notes: [] };
  const root = document.documentElement;
  const transparent = (c) => !c || c === "transparent" || /rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
  const scaleOf = (el) => {
    let k = el.currentCSSZoom || 1;
    for (let n = el; n && n !== root; n = n.parentElement) {
      const t = getComputedStyle(n).transform;
      if (t && t !== "none") { const m = new DOMMatrix(t); k *= Math.hypot(m.a, m.b) || 1; }
    }
    return k;
  };
  const splitTop = (s) => { const out = []; let d = 0, start = 0; for (let i = 0; i < s.length; i++) { if (s[i] === "(") d++; else if (s[i] === ")") d--; else if (s[i] === "," && d === 0) { out.push(s.slice(start, i).trim()); start = i + 1; } } out.push(s.slice(start).trim()); return out; };
  const effectOf = (el) => {
    for (let n = el; n && n !== root; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (n === el && cs.backdropFilter && cs.backdropFilter !== "none") return "blur";
      if (cs.filter && cs.filter !== "none") return /blur/.test(cs.filter) ? "blur" : "effect";
      if ((cs.maskImage && cs.maskImage !== "none") || (cs.webkitMaskImage && cs.webkitMaskImage !== "none") || (cs.clipPath && cs.clipPath !== "none") || (cs.mixBlendMode && cs.mixBlendMode !== "normal")) return "effect";
      if (cs.transform && cs.transform !== "none") { const m = new DOMMatrix(cs.transform); if (Math.abs(m.b) > 1e-3 || Math.abs(m.c) > 1e-3) return "effect"; }
    }
    return null;
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n && n !== root; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity) || 0; return o; };
  const withAlpha = (c, k) => {
    if (k >= 0.999) return c;
    const m = String(c).match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
    return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${(m[4] === undefined ? 1 : +m[4]) * k})` : c;
  };
  const roots = [slide, document.querySelector(".ipx-rail")].filter(Boolean);
  const shapes = [], notes = [];
  let z = 0;
  for (const top of roots) {
    for (const el of top.querySelectorAll("*")) {
      z++;
      if (el.closest("svg") || el.closest('[data-ipx-layer^="u"]') || el.closest(".ipx-nav,.ipx-dots")) continue;
      // An element whose colours change as the slide plays stays a picture: its starting state is
      // in the background and its final state fades in over it (collectEntrances, recolor).
      if (el.closest("[data-ipx-recolor]")) continue;
      if (/^(IMG|VIDEO|CANVAS|IFRAME|PICTURE)$/.test(el.tagName) || el.hasAttribute("data-ipx-textbg")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      // A background clipped to the text is the text's colour, not a box.
      if (/\btext\b/.test(`${cs.backgroundClip} ${cs.webkitBackgroundClip || ""}`)) continue;
      const bgImg = cs.backgroundImage;
      const gradient = bgImg !== "none" && splitTop(bgImg).length === 1 && /^linear-gradient\(/.test(bgImg) ? bgImg : null;
      const hasBg = !transparent(cs.backgroundColor) || bgImg !== "none";
      const borders = ["Top", "Right", "Bottom", "Left"].map((s) => ({ w: parseFloat(cs[`border${s}Width`]) || 0, c: cs[`border${s}Color`], st: cs[`border${s}Style`] }));
      const hasBorder = borders.some((b) => b.w > 0 && b.st !== "none" && !transparent(b.c));
      const hasShadow = cs.boxShadow !== "none";
      if (!hasBg && !hasBorder && !hasShadow) continue; // draws nothing of its own
      const effect = effectOf(el);
      if (effect) { notes.push({ kind: "effect", reason: effect }); continue; }
      if (bgImg !== "none" && !gradient) continue; // pictures, radial / conic gradients, several layers: stay a picture
      if (gradient && !transparent(cs.backgroundColor)) continue; // a colour under a gradient: two fills
      const uniform = borders.every((b) => b.w === borders[0].w && b.c === borders[0].c && (b.st === borders[0].st || b.w === 0));
      if (hasBorder && (!uniform || borders[0].st !== "solid")) continue;
      const radii = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map((k) => cs[`border${k}Radius`]);
      if (radii.some((r) => r !== radii[0]) || /\s/.test(radii[0].trim())) continue; // elliptical or uneven corners
      let shadow = null;
      if (hasShadow) {
        const list = splitTop(cs.boxShadow);
        if (list.length > 1 || /inset/.test(cs.boxShadow)) continue;
        const color = (list[0].match(/rgba?\([^)]*\)|color\([^)]*\)/) || [])[0];
        const nums = list[0].replace(/rgba?\([^)]*\)|color\([^)]*\)/, "").trim().split(/\s+/).map(parseFloat);
        if (!color || nums.length < 3 || (nums[3] || 0) !== 0) continue; // a spread has no DrawingML equivalent
        shadow = { color, dx: nums[0], dy: nums[1], blurPx: nums[2] };
      }
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const k = scaleOf(el);
      const o = opacityOf(el);
      if (o < 0.02) continue;
      let radiusPx = radii[0].endsWith("%") ? (parseFloat(radii[0]) / 100) * Math.min(r.width, r.height) : (parseFloat(radii[0]) || 0) * k;
      const thin = Math.min(r.width, r.height) <= 2.5 && !hasBorder && !hasShadow && !gradient;
      const fill = gradient ? { type: "gradient", css: gradient } : !transparent(cs.backgroundColor) ? { type: "solid", color: withAlpha(cs.backgroundColor, o) } : null;
      const layerEl = el.closest("[data-ipx-layer]:not([data-ipx-glow])");
      const layer = layerEl && /^\d+$/.test(layerEl.getAttribute("data-ipx-layer")) ? Number(layerEl.getAttribute("data-ipx-layer")) : null;
      el.setAttribute("data-ipx-shape", String(shapes.length));
      shapes.push({
        x: r.left, y: r.top, w: r.width, h: r.height,
        geometry: thin ? "line" : radiusPx > 0.5 ? "roundRect" : "rect",
        radiusPx,
        fill,
        border: hasBorder ? { color: withAlpha(borders[0].c, o), widthPx: borders[0].w * k } : null,
        shadow: shadow ? { color: withAlpha(shadow.color, o), dx: shadow.dx * k, dy: shadow.dy * k, blurPx: shadow.blurPx * k } : null,
        layer, z, chrome: top !== slide,
      });
    }
  }
  return { shapes, notes };
}

/**
 * Runs in the page (research R16): each inline <svg> of the active slide as standalone SVG text
 * with its computed presentation properties inlined (the slide's scoped CSS does not travel).
 * An SVG whose children enter on their own (strokes drawing in) is split: one piece per
 * animated child — cropped to it, keeping its entrance — and one for the static rest.
 * Each kept SVG is tagged data-ipx-svg="k". SVGs over `maxBytes`, or moved by CSS transforms,
 * stay pictures. Returns [{ k, pieces: [{ svg, x, y, w, h, layer, child }] }].
 */
function collectSvgs({ maxBytes }) {
  document.querySelectorAll("[data-ipx-svg]").forEach((n) => n.removeAttribute("data-ipx-svg"));
  const slide = document.querySelector(".ipx-slide.is-active");
  if (!slide || slide.classList.contains("ipx-original")) return [];
  const PROPS = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing", "visibility", "display", "marker-start", "marker-mid", "marker-end", "stop-color", "stop-opacity"];
  const DRAWN = "path,line,polyline,polygon,rect,circle,ellipse,text,image,use";
  const layerOf = (el) => { const l = el.closest("[data-ipx-layer]:not([data-ipx-glow])"); return l && /^\d+$/.test(l.getAttribute("data-ipx-layer")) ? Number(l.getAttribute("data-ipx-layer")) : null; };
  const moved = (el) => { const t = getComputedStyle(el).transform; if (!t || t === "none") return false; const m = new DOMMatrix(t); return !m.isIdentity; };
  const out = [];
  const svgs = Array.from(slide.querySelectorAll("svg")).filter((s) => !s.parentElement.closest("svg") && !s.closest('[data-ipx-layer^="u"]')
    // A drawing with a flash, a colour change or a demo piece in it (a graph whose nodes a script
    // adds one by one) stays a picture: its pieces are written as they are now, so the demo's
    // nodes would be in it from the first frame instead of entering as the demo plays.
    && !s.querySelector('[data-ipx-glow],[data-ipx-recolor],[data-ipx-layer^="u"]') && !s.closest("[data-ipx-glow],[data-ipx-recolor]"));
  svgs.forEach((svg, k) => {
    const cs = getComputedStyle(svg);
    const box = svg.getBoundingClientRect();
    if (cs.visibility === "hidden" || cs.display === "none" || box.width < 2 || box.height < 2) return;
    const all = [svg, ...svg.querySelectorAll("*")];
    if (all.some((n) => n !== svg && moved(n))) return;
    all.forEach((n, i) => n.setAttribute("data-ipx-k", String(i)));
    const clone = svg.cloneNode(true);
    const cloned = [clone, ...clone.querySelectorAll("*")];
    all.forEach((src, i) => {
      const dst = cloned[i];
      if (/^(style|script)$/i.test(src.tagName)) return;
      const c = getComputedStyle(src);
      for (const p of PROPS) {
        const v = c.getPropertyValue(p);
        if (v && v !== "normal" && !(p === "display" && v === "inline")) dst.setAttribute(p, v.replace(/(\d)px\b/g, "$1"));
      }
      dst.removeAttribute("class");
      dst.removeAttribute("style");
    });
    clone.querySelectorAll("style,script").forEach((n) => n.remove());
    all.forEach((n) => n.removeAttribute("data-ipx-k"));
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    if (!clone.getAttribute("viewBox")) clone.setAttribute("viewBox", `0 0 ${svg.width.baseVal.value || box.width} ${svg.height.baseVal.value || box.height}`);
    const viewBox = clone.getAttribute("viewBox");
    const strip = (node) => { for (const n of [node, ...node.querySelectorAll("*")]) for (const a of [...n.attributes]) if (/^data-ipx/.test(a.name)) n.removeAttribute(a.name); return node; };
    const serialize = (node, w, h) => { node.setAttribute("width", String(Math.round(w * 100) / 100)); node.setAttribute("height", String(Math.round(h * 100) / 100)); return new XMLSerializer().serializeToString(strip(node)); };
    // Children that enter on their own: their own piece, cropped to them.
    const kids = all.filter((n, i) => i > 0 && n.hasAttribute("data-ipx-layer") && /^\d+$/.test(n.getAttribute("data-ipx-layer")) && n.parentElement.closest("svg") === svg);
    const pieces = [];
    const inv = svg.getScreenCTM() && svg.getScreenCTM().inverse();
    for (const kid of kids) {
      const i = all.indexOf(kid);
      const piece = clone.cloneNode(true);
      const keep = piece.querySelector(`[data-ipx-k="${i}"]`);
      if (!keep) continue;
      for (const n of piece.querySelectorAll(DRAWN)) if (n !== keep && !keep.contains(n) && !n.closest("defs,marker,clipPath,mask,pattern,linearGradient,radialGradient")) n.remove();
      const r = kid.getBoundingClientRect();
      const sw = (parseFloat(getComputedStyle(kid).strokeWidth) || 0) * (box.width / (svg.viewBox.baseVal && svg.viewBox.baseVal.width || box.width));
      const pad = sw + 8;
      const sx = Math.max(box.left, r.left - pad), sy = Math.max(box.top, r.top - pad);
      const ex = Math.min(box.right, r.right + pad), ey = Math.min(box.bottom, r.bottom + pad);
      if (!inv || ex - sx < 1 || ey - sy < 1) continue;
      const p0 = new DOMPoint(sx, sy).matrixTransform(inv), p1 = new DOMPoint(ex, ey).matrixTransform(inv);
      piece.setAttribute("viewBox", `${p0.x} ${p0.y} ${p1.x - p0.x} ${p1.y - p0.y}`);
      piece.setAttribute("preserveAspectRatio", "none");
      pieces.push({ svg: serialize(piece, ex - sx, ey - sy), x: sx, y: sy, w: ex - sx, h: ey - sy, layer: Number(kid.getAttribute("data-ipx-layer")), child: true });
    }
    // The static rest: the whole SVG without the animated children.
    const rest = clone.cloneNode(true);
    kids.forEach((kid) => { const n = rest.querySelector(`[data-ipx-k="${all.indexOf(kid)}"]`); if (n) n.remove(); });
    rest.setAttribute("viewBox", viewBox);
    const restSvg = serialize(rest, box.width, box.height);
    if (restSvg.length + pieces.reduce((n, p) => n + p.svg.length, 0) > maxBytes) return;
    pieces.unshift({ svg: restSvg, x: box.left, y: box.top, w: box.width, h: box.height, layer: layerOf(svg), child: false });
    svg.setAttribute("data-ipx-svg", String(k));
    out.push({ k, pieces });
  });
  return out;
}

module.exports = {
  EDITABLE_CSS,
  collectText,
  paintedLayers,
  freezeFrame,
  hideSweeps,
  zGuard,
  artRegions,
  nativePictures,
  keptOriginal,
  layerBoxes,
  jpegIfOpaque,
  collectShapes,
  collectSvgs,
};
