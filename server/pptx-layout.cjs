/**
 * Geometry of an imported PowerPoint slide, so the rebuilt slide can keep the
 * original arrangement. Native shapes carry no picture, only XML: each shape's
 * frame (position, size, flips, group transforms), its kind (filled box,
 * outlined box, dashed region, arrow …), the colours that tell roles apart, its
 * text, and each connector's end points and arrowheads.
 *
 *   slideLayout(xml, { cx, cy }) → [{ kind, x, y, w, h, … }]   (% of the slide)
 *   layoutText(items)            → the LAYOUT section of the slide brief
 */

const decodeXml = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];
const num = (tag, name) => Number(attr(tag, name)) || 0;

/** Child elements of a shape tree (or group), each with its whole markup; groups nest. */
function children(xml) {
  const out = [];
  const open = /<p:(sp|cxnSp|grpSp|pic|graphicFrame)\b/g;
  let m;
  while ((m = open.exec(xml))) {
    const tag = m[1];
    const close = `</p:${tag}>`;
    let end;
    if (tag === "grpSp") {
      // Balance nested groups.
      const re = /<p:grpSp\b|<\/p:grpSp>/g;
      re.lastIndex = m.index;
      let depth = 0;
      let t;
      while ((t = re.exec(xml))) {
        depth += t[0] === "</p:grpSp>" ? -1 : 1;
        if (depth === 0) { end = t.index + close.length; break; }
      }
    } else {
      const at = xml.indexOf(close, m.index);
      end = at < 0 ? -1 : at + close.length;
    }
    if (end == null || end < 0) break;
    out.push({ tag, xml: xml.slice(m.index, end) });
    open.lastIndex = end;
  }
  return out;
}

/** The first frame (<a:xfrm> or <p:xfrm>) in a block: { x, y, w, h, flipH, flipV, rot, ch? }. */
function frame(block) {
  const x = block.match(/<(?:a|p):xfrm\b[^>]*>[\s\S]*?<\/(?:a|p):xfrm>/);
  if (!x) return null;
  const head = x[0].match(/<(?:a|p):xfrm\b[^>]*>/)[0];
  const off = x[0].match(/<a:off\b[^>]*>/);
  const ext = x[0].match(/<a:ext\b[^>]*>/);
  if (!off || !ext) return null;
  const chOff = x[0].match(/<a:chOff\b[^>]*>/);
  const chExt = x[0].match(/<a:chExt\b[^>]*>/);
  return {
    x: num(off[0], "x"), y: num(off[0], "y"), w: num(ext[0], "cx"), h: num(ext[0], "cy"),
    flipH: attr(head, "flipH") === "1", flipV: attr(head, "flipV") === "1", rot: num(head, "rot") / 60000,
    ch: chOff && chExt ? { x: num(chOff[0], "x"), y: num(chOff[0], "y"), w: num(chExt[0], "cx"), h: num(chExt[0], "cy") } : null,
  };
}

/**
 * The box a rotated element covers on the slide (rotation turns it about its centre): a
 * horizontal bar turned 90° is a vertical strip. Unrotated frames are returned as they are.
 */
function rotated(f) {
  if (!f || !f.rot || f.rot % 180 === 0) return f;
  const a = (f.rot * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
  const w = f.w * cos + f.h * sin, h = f.w * sin + f.h * cos;
  return { ...f, x: f.x + f.w / 2 - w / 2, y: f.y + f.h / 2 - h / 2, w, h };
}

/** Apply PowerPoint's lumMod / lumOff (in 1/1000 %) to a "#RRGGBB" colour, in HSL. */
function adjustLum(hex, mod, off) {
  if (!mod && !off) return hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l0 = (max + min) / 2;
  let h = 0, sat = 0;
  if (max !== min) {
    const d = max - min;
    sat = l0 > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
  }
  const l = Math.min(1, Math.max(0, l0 * (mod ? mod / 100000 : 1) + (off || 0) / 100000));
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const ch = (t) => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${[ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].join("").toUpperCase()}`;
}

/**
 * A colour inside a fill block: "#RRGGBB", or "theme accent1" when it names a
 * theme colour `scheme` (theme colour name → "#RRGGBB") cannot resolve.
 */
function colour(block, scheme) {
  if (!block) return undefined;
  const el = block.match(/<a:(srgbClr|schemeClr|sysClr)\b[^>]*?(?:\/>|>[\s\S]*?<\/a:(?:srgbClr|schemeClr|sysClr)>)/);
  if (!el) return undefined;
  const mod = num((el[0].match(/<a:lumMod\b[^>]*>/) || [""])[0], "val");
  const off = num((el[0].match(/<a:lumOff\b[^>]*>/) || [""])[0], "val");
  if (el[1] === "srgbClr") return adjustLum(`#${(attr(el[0], "val") || "000000").toUpperCase()}`, mod, off);
  if (el[1] === "sysClr") return adjustLum(`#${(attr(el[0], "lastClr") || "000000").toUpperCase()}`, mod, off);
  const name = attr(el[0], "val");
  return scheme && scheme[name] ? adjustLum(scheme[name], mod, off) : `theme ${name}`;
}

function lineProps(spPr, scheme) {
  const ln = (spPr.match(/<a:ln\b[^>]*\/>|<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/) || [])[0];
  if (!ln) return {};
  if (/<a:noFill\/>/.test(ln)) return { line: "none" };
  const dash = (ln.match(/<a:prstDash\b[^>]*\bval="(\w+)"/) || [])[1];
  const head = (ln.match(/<a:headEnd\b[^>]*\btype="(\w+)"/) || [])[1];
  const tail = (ln.match(/<a:tailEnd\b[^>]*\btype="(\w+)"/) || [])[1];
  return {
    line: colour(ln, scheme) || "default",
    dashed: !!dash && dash !== "solid",
    arrowStart: !!head && head !== "none",
    arrowEnd: !!tail && tail !== "none",
  };
}

function fillOf(spPr, style, scheme) {
  const body = spPr.replace(/<a:ln\b[^>]*\/>|<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, "");
  if (/<a:noFill\/>/.test(body)) return "none";
  const solid = body.match(/<a:solidFill>[\s\S]*?<\/a:solidFill>/);
  if (solid) return colour(solid[0], scheme);
  const grad = body.match(/<a:gradFill\b[\s\S]*?<\/a:gradFill>/);
  if (grad) return `gradient from ${colour(grad[0], scheme) || "theme"}`;
  if (/<a:blipFill\b/.test(body)) return "picture";
  const ref = style && style.match(/<a:fillRef\b[^>]*\bidx="(\d+)"[^>]*>([\s\S]*?)<\/a:fillRef>/);
  return ref && ref[1] !== "0" ? colour(ref[2], scheme) || "theme" : undefined;
}

/** The look a run sets itself: { size (pt), bold, colour } (undefined = inherited). */
function runLook(rPr, scheme) {
  const size = num(rPr, "sz");
  const b = attr(rPr, "b");
  return { size: size ? size / 100 : undefined, bold: b === "1" ? true : b === "0" ? false : undefined, colour: colour(rPr, scheme) };
}

/**
 * Paragraphs of a text body, each with the look of its first run and, when its runs differ
 * (a bold word, a smaller line after a break), `parts`: [{ text, size, bold, colour }] with
 * "\n" for a line break.
 */
function texts(block, scheme) {
  let body = (block.match(/<p:txBody>[\s\S]*?<\/p:txBody>/) || [])[0];
  if (!body) return [];
  body = body.replace(/<a:fld\b[^>]*type="slidenum"[\s\S]*?<\/a:fld>/g, "");
  const out = [];
  for (const p of body.split(/<a:p\b/).slice(1)) {
    const text = [...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeXml(m[1])).join("").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const rPr = (p.match(/<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/) || [])[0] || "";
    const first = runLook(rPr, scheme);
    // Runs and line breaks in order; neighbouring runs with the same look are merged.
    const parts = [];
    for (const m of p.matchAll(/<a:br\b[^>]*\/>|<a:br\b[^>]*>[\s\S]*?<\/a:br>|<a:(?:r|fld)\b[\s\S]*?<\/a:(?:r|fld)>/g)) {
      if (/^<a:br\b/.test(m[0])) { parts.push({ text: "\n" }); continue; }
      const t = [...m[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((x) => decodeXml(x[1])).join("");
      if (!t) continue;
      const look = runLook((m[0].match(/<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/) || [])[0] || "", scheme);
      const prev = parts[parts.length - 1];
      if (prev && prev.text !== "\n" && prev.size === look.size && prev.bold === look.bold && prev.colour === look.colour) prev.text += t;
      else parts.push({ text: t, ...look });
    }
    const runs = parts.filter((x) => x.text !== "\n" && x.text.trim());
    const mixed = parts.some((x) => x.text === "\n") || runs.some((x) => x.size !== runs[0].size || x.bold !== runs[0].bold || x.colour !== runs[0].colour);
    out.push({ text, size: first.size, bold: first.bold === true, colour: first.colour, ...(mixed ? { parts } : {}) });
  }
  return out;
}

/**
 * The text look a placeholder inherits when its runs set none: from the layout's placeholder
 * (its list style, level 1), else the master's text styles (title or body). { size, bold, colour }.
 */
function placeholderLook(layoutXml, masterXml, placeholder, phIdx, scheme) {
  const look = {};
  const take = (xml) => {
    if (!xml) return;
    // Level 1 only: a lazy match across levels would take the next level's style.
    const lvl1 = (xml.match(/<a:lvl1pPr\b[^>]*\/>|<a:lvl1pPr\b[\s\S]*?<\/a:lvl1pPr>/) || [])[0];
    const tag = lvl1 && (lvl1.match(/<a:defRPr\b[^>]*\/>|<a:defRPr\b[^>]*>[\s\S]*?<\/a:defRPr>/) || [])[0];
    if (!tag) return;
    const l = runLook(tag, scheme);
    if (look.size === undefined && l.size) look.size = l.size;
    if (look.bold === undefined && l.bold !== undefined) look.bold = l.bold;
    if (look.colour === undefined && l.colour) look.colour = l.colour;
  };
  const isTitle = placeholder === "title" || placeholder === "ctrTitle";
  // The layout's placeholder of that index (else of that type), its list style.
  const shapes = (layoutXml || "").match(/<p:sp\b[\s\S]*?<\/p:sp>/g) || [];
  const same = shapes.find((sp) => phIdx && (sp.match(/<p:ph\b[^>]*>/) || [""])[0].includes(`idx="${phIdx}"`)) ||
    shapes.find((sp) => (sp.match(/<p:ph\b[^>]*\btype="(\w+)"/) || [])[1] === placeholder || (isTitle && /<p:ph\b[^>]*\btype="(title|ctrTitle)"/.test(sp)));
  if (same) take((same.match(/<a:lstStyle>[\s\S]*?<\/a:lstStyle>/) || [])[0]);
  // The master's style for titles or for body text.
  take(((masterXml || "").match(isTitle ? /<p:titleStyle>[\s\S]*?<\/p:titleStyle>/ : /<p:bodyStyle>[\s\S]*?<\/p:bodyStyle>/) || [])[0]);
  return look;
}

/** At most `max` points, evenly picked (first and last kept). */
function thin(points, max) {
  if (points.length <= max) return points;
  const out = [];
  for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]);
  return out;
}

/**
 * The points a freeform (custom geometry) shape is drawn through, in % of the slide:
 * its path commands mapped through the shape's frame (flips, rotation) and the group
 * transform. Bézier segments are sampled, so a curve keeps its rises, plateaus and falls.
 * Empty when the shape has no usable path.
 */
function freeformPoints(spPr, f, xf, size) {
  const geom = (spPr.match(/<a:custGeom>[\s\S]*?<\/a:custGeom>/) || [])[0];
  if (!geom || !f || !f.w || !f.h) return [];
  const pts = [];
  for (const path of geom.match(/<a:path\b[\s\S]*?<\/a:path>/g) || []) {
    const head = path.match(/<a:path\b[^>]*>/)[0];
    const pw = num(head, "w") || f.w, ph = num(head, "h") || f.h;
    let prev = null;
    const local = (pt) => ({ u: num(pt, "x") / pw, v: num(pt, "y") / ph });
    for (const cmd of path.matchAll(/<a:(moveTo|lnTo|cubicBezTo|quadBezTo)>([\s\S]*?)<\/a:\1>/g)) {
      const list = [...cmd[2].matchAll(/<a:pt\b[^>]*\/>/g)].map((m) => local(m[0]));
      if (!list.length) continue;
      if (cmd[1] === "cubicBezTo" && prev && list.length === 3) {
        const [c1, c2, end] = list;
        for (const t of [0.25, 0.5, 0.75, 1]) {
          const k = 1 - t;
          pts.push({
            u: k * k * k * prev.u + 3 * k * k * t * c1.u + 3 * k * t * t * c2.u + t * t * t * end.u,
            v: k * k * k * prev.v + 3 * k * k * t * c1.v + 3 * k * t * t * c2.v + t * t * t * end.v,
          });
        }
        prev = end;
      } else if (cmd[1] === "quadBezTo" && prev && list.length === 2) {
        const [c, end] = list;
        for (const t of [0.5, 1]) {
          const k = 1 - t;
          pts.push({ u: k * k * prev.u + 2 * k * t * c.u + t * t * end.u, v: k * k * prev.v + 2 * k * t * c.v + t * t * end.v });
        }
        prev = end;
      } else {
        const end = list[list.length - 1];
        pts.push(end);
        prev = end;
      }
    }
  }
  const a = ((f.rot || 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  const r1 = (v) => Math.round(v * 10) / 10;
  return thin(
    pts.map(({ u, v }) => {
      let x = f.x + (f.flipH ? 1 - u : u) * f.w;
      let y = f.y + (f.flipV ? 1 - v : v) * f.h;
      if (a) [x, y] = [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
      return { x: r1(((x * xf.sx + xf.tx) / size.cx) * 100), y: r1(((y * xf.sy + xf.ty) / size.cy) * 100) };
    }),
    16,
  );
}

/**
 * Every visible element of a slide, positioned in % of the slide (x, y = top
 * left; lines also get x1,y1 → x2,y2), sorted top to bottom, left to right.
 * `scheme` (theme colour name → "#RRGGBB") turns theme colours into values.
 */
/**
 * What the author covered on purpose (a band laid over cards to hide rows): an item that an opaque
 * shape later in z-order (`items` in document order) covers whole is marked `hidden`, and that
 * shape `covers`. Pictures and charts are left alone: they are figures of their own.
 */
function markCovered(items) {
  const within = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + (a.w || 0) <= b.x + b.w + 1 && a.y + (a.h || 0) <= b.y + b.h + 1;
  items.forEach((it, i) => {
    if (it.x == null || it.kind === "picture" || it.kind === "chart") return;
    const cover = items.slice(i + 1).find((c) => c.kind === "shape" && c.opaque && c.x != null && c.w * c.h > (it.w || 0) * (it.h || 0) && within(it, c));
    if (!cover) return;
    it.hidden = true;
    cover.covers = true;
  });
}

function slideLayout(xml, size, scheme) {
  const tree = (xml.match(/<p:spTree>[\s\S]*<\/p:spTree>/) || [])[0];
  if (!tree || !size || !size.cx || !size.cy) return [];
  const names = {};
  for (const m of tree.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)) {
    const id = (m[0].match(/<p:cNvPr\b[^>]*\bid="(\d+)"/) || [])[1];
    const t = texts(m[0], scheme).map((p) => p.text).join(" ");
    if (id && t) names[id] = t.slice(0, 60);
  }
  const pct = (v, total) => Math.round((v / total) * 1000) / 10;
  const items = [];

  const walk = (xmlPart, xf) => {
    for (const el of children(xmlPart)) {
      // A hidden element is never drawn: a hidden group (a designer's alignment grid, a
      // classification stamp) with everything in it (012-template-layouts).
      if (/\bhidden="(?:1|true)"/.test((el.xml.match(/<p:cNvPr\b[^>]*>/) || [""])[0])) continue;
      if (el.tag === "grpSp") {
        const grpPr = (el.xml.match(/<p:grpSpPr>[\s\S]*?<\/p:grpSpPr>/) || [])[0] || "";
        const g = frame(grpPr);
        const inner = el.xml.replace(/^<p:grpSp\b[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/, "");
        if (!g || !g.ch || !g.ch.w || !g.ch.h) { walk(inner, xf); continue; }
        const sx = g.w / g.ch.w, sy = g.h / g.ch.h;
        walk(inner, { sx: xf.sx * sx, sy: xf.sy * sy, tx: xf.sx * (g.x - g.ch.x * sx) + xf.tx, ty: xf.sy * (g.y - g.ch.y * sy) + xf.ty });
        continue;
      }
      const spPr = (el.xml.match(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/) || [])[0] || "";
      const f = rotated(frame(el.tag === "graphicFrame" ? el.xml : spPr));
      const style = (el.xml.match(/<p:style>[\s\S]*?<\/p:style>/) || [])[0];
      const preset = (spPr.match(/<a:prstGeom\b[^>]*\bprst="(\w+)"/) || [])[1];
      const isTable = el.tag === "graphicFrame" && /<a:tbl>/.test(el.xml);
      // A table's text sits in its cells (<a:txBody>), read cell by cell in reading order.
      const paras = isTable
        ? (el.xml.match(/<a:txBody>[\s\S]*?<\/a:txBody>/g) || []).flatMap((cell) => texts(`<p:txBody>${cell.slice("<a:txBody>".length, -"</a:txBody>".length)}</p:txBody>`, scheme))
        : texts(el.xml, scheme);
      const box = f && {
        x: pct(f.x * xf.sx + xf.tx, size.cx), y: pct(f.y * xf.sy + xf.ty, size.cy),
        w: pct(f.w * xf.sx, size.cx), h: pct(f.h * xf.sy, size.cy),
      };
      const isLine = el.tag === "cxnSp" || /^(line|straightConnector1|bentConnector\d|curvedConnector\d)$/.test(preset || "");
      if (isLine) {
        if (!box) continue;
        const lp = lineProps(spPr, scheme);
        if (lp.line === "none") continue;
        let [x1, x2] = [box.x, Math.round((box.x + box.w) * 10) / 10];
        let [y1, y2] = [box.y, Math.round((box.y + box.h) * 10) / 10];
        if (f.flipH) [x1, x2] = [x2, x1];
        if (f.flipV) [y1, y2] = [y2, y1];
        const from = names[(el.xml.match(/<a:stCxn\b[^>]*\bid="(\d+)"/) || [])[1]];
        const to = names[(el.xml.match(/<a:endCxn\b[^>]*\bid="(\d+)"/) || [])[1]];
        items.push({ kind: "line", ...box, x1, y1, x2, y2, ...lp, from, to });
        continue;
      }
      const placeholder = (el.xml.match(/<p:ph\b[^>]*\btype="(\w+)"/) || [])[1];
      const phIdx = (el.xml.match(/<p:ph\b[^>]*\bidx="(\d+)"/) || [])[1];
      const isPh = /<p:ph\b/.test(el.xml);
      if (el.tag === "pic") {
        // A placeholder picture without its own frame takes the layout's (resolved by the caller).
        // Its relationship id (the picture, else its SVG): the caller names the file from it.
        const embed = (el.xml.match(/<a:blip\b[^>]*r:embed="([^"]+)"/) || [])[1] || (el.xml.match(/<asvg:svgBlip\b[^>]*r:embed="([^"]+)"/) || [])[1];
        if (box || isPh) items.push({ kind: "picture", ...(box || {}), text: [], ...(embed ? { embed } : {}), ...(isPh ? { placeholder: placeholder || "body", phIdx } : {}) });
        continue;
      }
      // A chart (011): only a frame pointing at its own part; the caller reads the data from it.
      if (el.tag === "graphicFrame" && /<c:chart\b/.test(el.xml)) {
        const chartRel = (el.xml.match(/<c:chart\b[^>]*\br:id="([^"]+)"/) || [])[1];
        if (box && chartRel) items.push({ kind: "chart", ...box, text: [], chartRel });
        continue;
      }
      const fill = fillOf(spPr, style, scheme);
      // A shape filled with a picture and no text (a round portrait frame) is a picture.
      if (fill === "picture" && !paras.length && box) {
        const embed = (spPr.match(/<a:blip\b[^>]*r:embed="([^"]+)"/) || [])[1] || (spPr.match(/<asvg:svgBlip\b[^>]*r:embed="([^"]+)"/) || [])[1];
        items.push({ kind: "picture", ...box, text: [], ...(embed ? { embed } : {}) });
        continue;
      }
      const lp = lineProps(spPr, scheme);
      const hasLine = lp.line && lp.line !== "none";
      const hasFill = fill && fill !== "none";
      // A drawn line without a fill (a curve on a chart, a hand-drawn arrow): its path, not its box.
      // Its stroke may come from <a:ln> or only from the shape style (<a:lnRef idx="1+">).
      const styledLine = lp.line === undefined && !!style && /<a:lnRef\b[^>]*\bidx="[1-9]/.test(style);
      if (!hasFill && (hasLine || styledLine) && !paras.length && /<a:custGeom>/.test(spPr)) {
        const points = freeformPoints(spPr, frame(spPr), xf, size);
        if (points.length >= 2) {
          // The colour often comes from the shape style (<a:lnRef>), not from <a:ln>.
          const styled = style && colour((style.match(/<a:lnRef\b[\s\S]*?<\/a:lnRef>/) || [])[0], scheme);
          const line = lp.line && lp.line !== "default" ? lp.line : styled || "default";
          items.push({ kind: "curve", ...box, points, line, dashed: !!lp.dashed, arrowStart: lp.arrowStart, arrowEnd: lp.arrowEnd, text: [] });
          continue;
        }
      }
      if (!paras.length && !hasFill && !hasLine) continue;
      if (box && (box.w <= 0 || box.h <= 0) && !paras.length) continue;
      // Opaque: a solid colour fill (its own, or from the shape style) with no transparency hides
      // whatever lies under it on the slide.
      const fillPart = spPr.replace(/<a:ln\b[^>]*\/>|<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, "") + ((style || "").match(/<a:fillRef\b[\s\S]*?<\/a:fillRef>/) || [""])[0];
      const alpha = Number((fillPart.match(/<a:alpha\b[^>]*\bval="(\d+)"/) || [])[1] || 100000);
      const opaque = hasFill && /^#/.test(fill) && alpha >= 90000;
      items.push({ kind: "shape", ...(box || {}), preset, fill: hasFill ? fill : undefined, ...(opaque ? { opaque: true } : {}), line: hasLine ? lp.line : undefined, dashed: !!lp.dashed, text: paras, placeholder: placeholder || (isPh ? "body" : undefined), phIdx, ...(isTable ? { table: true } : {}) });
    }
  };
  walk(tree.replace(/^<p:spTree>[\s\S]*?(?:<p:grpSpPr\/>|<\/p:grpSpPr>)/, ""), { sx: 1, sy: 1, tx: 0, ty: 0 });
  markCovered(items);

  const row = (it) => Math.round((it.y ?? -1) / 2);
  return items.sort((a, b) => row(a) - row(b) || (a.x ?? 0) - (b.x ?? 0));
}

const r0 = (v) => Math.round(v);

function describeShape(it) {
  const where = it.x == null ? "[position from the master]" : `[x${r0(it.x)} y${r0(it.y)} w${r0(it.w)} h${r0(it.h)}]`;
  let kind;
  if (it.placeholder === "title" || it.placeholder === "ctrTitle") kind = "title";
  else if (!it.fill && !it.line) kind = "text";
  else {
    const shape = it.preset === "roundRect" ? "rounded box" : !it.preset || it.preset === "rect" ? "box" : it.preset;
    const border = it.line && it.line !== "default" ? ` ${it.line}` : "";
    kind = it.fill ? `filled ${it.fill} ${shape}` : `${it.dashed ? "dashed" : "outlined"}${border} ${shape}`;
    if (it.fill && it.line) kind += `, ${it.dashed ? "dashed " : ""}border ${it.line}`;
  }
  const lookOf = (q) => [q.size && `${q.size}pt`, q.bold && "bold", q.bold === false && q.size && "regular", q.colour].filter(Boolean).join(" ");
  const words = it.text.map((p) => {
    // Runs that look different (a bold word, a smaller part after a line break) are listed one by one.
    if (p.parts) return p.parts.map((q) => (q.text === "\n" ? "↵" : `"${q.text.slice(0, 600)}"${lookOf(q) ? ` (${lookOf(q)})` : ""}`)).join(" ");
    const look = lookOf(p);
    return `"${p.text.slice(0, 1200)}"${look ? ` (${look})` : ""}`;
  }).join(" / ");
  const over = it.covers ? " — laid ON TOP of the content under it, on purpose: what it covers is hidden and not listed; keep it at this place, over the slide, at this size" : "";
  return `- ${where} ${kind}${words ? `: ${words}` : ""}${over}`;
}

function describeLine(it) {
  const arrow = it.arrowStart && it.arrowEnd ? ", arrows both ends" : it.arrowEnd ? ", arrow at the end" : it.arrowStart ? ", arrow at the start" : "";
  const link = it.from || it.to ? `; joins "${it.from || "?"}" → "${it.to || "?"}"` : "";
  return `- line (${r0(it.x1)},${r0(it.y1)}) → (${r0(it.x2)},${r0(it.y2)})${it.dashed ? " dashed" : ""}${it.line && it.line !== "default" ? ` ${it.line}` : ""}${arrow}${link}`;
}

function describeCurve(it) {
  const arrow = it.arrowStart && it.arrowEnd ? ", arrows both ends" : it.arrowEnd ? ", arrow at the end" : it.arrowStart ? ", arrow at the start" : "";
  const path = it.points.map((p) => `(${r0(p.x)},${r0(p.y)})`).join(" → ");
  return `- curve${it.dashed ? " dashed" : ""}${it.line && it.line !== "default" ? ` ${it.line}` : ""} through ${path}${arrow} (draw this exact shape: where it rises, levels off and falls)`;
}

/**
 * The LAYOUT section of an imported slide's brief (empty when nothing has a
 * position). Every element with text is listed; past `max` elements, only the
 * text-less ones (lines, plain boxes) are summarised.
 */
function layoutText(items, max = 120) {
  const placed = items.filter((it) => it.x != null);
  if (!placed.length) return "";
  const room = Math.max(0, max - items.filter((it) => it.text && it.text.length).length);
  let bare = 0;
  // A named picture is always listed: it tells which portrait or logo sits by which text.
  const shown = items.filter((it) => (it.text && it.text.length) || (it.kind === "picture" && it.media) || (it.kind === "chart" && it.chart) || it.kind === "artwork" || bare++ < room);
  const lines = shown.map((it) =>
    it.kind === "artwork" ? `- [x${r0(it.x)} y${r0(it.y)} w${r0(it.w)} h${r0(it.h)}] DRAWN ARTWORK (a logo or icon drawn with shapes; see ARTWORK OF THE ORIGINAL)`
      : it.kind === "chart" ? (it.chart ? `- [x${r0(it.x)} y${r0(it.y)} w${r0(it.w)} h${r0(it.h)}] ${require("./pptx-chart.cjs").describeChart(it.chart)}` : `- [x${r0(it.x)} y${r0(it.y)} w${r0(it.w)} h${r0(it.h)}] chart (its data could not be read)`)
      : it.kind === "line" ? describeLine(it)
      : it.kind === "curve" ? describeCurve(it)
        : it.kind === "picture" ? `- [x${r0(it.x)} y${r0(it.y)} w${r0(it.w)} h${r0(it.h)}] picture${it.media ? ` ${it.media}` : ""}`
          : describeShape(it));
  const more = items.length > shown.length ? `\n- … ${items.length - shown.length} more small elements without text` : "";
  return `LAYOUT OF THE ORIGINAL SLIDE (authoritative geometry: x, y = top-left corner, w × h = size, all in % of the slide width / height; lines run (x,y) → (x,y)):\n${lines.join("\n")}${more}`;
}

module.exports = {
  slideLayout, layoutText, colour, freeformPoints, placeholderLook,
  // 009: the element walk, for the artwork copy (server/pptx-artwork.cjs).
  children, frame, rotated,
};
