/*
 * Zip and slide-XML post-processing for the PowerPoint export (008-editable-pptx).
 *
 *   pictureIds / insertNative — native text boxes and shapes inserted between pptxgenjs pictures
 *                               in paint order, pictures renamed (research R8)
 *   dedupeMedia               — each media part stored once (R12)
 *   embedDeck / readEmbeddedDeck — the deck for "Continue editing", its pictures as parts (R13)
 *   svgPictures               — SVG next to a PNG fallback (R16)
 */

const NATIVE_MIN_ID = 1000;

/** Top-level shapes of a slide's `<p:spTree>`: { head, shapes: [xml], tail }. */
function splitTree(slideXml) {
  const open = slideXml.indexOf("<p:spTree>");
  const close = slideXml.lastIndexOf("</p:spTree>");
  if (open < 0 || close < 0) throw new Error("slide has no shape tree");
  const inner = slideXml.slice(open + "<p:spTree>".length, close);
  const headEnd = inner.indexOf("</p:grpSpPr>");
  const head = headEnd >= 0 ? inner.slice(0, headEnd + "</p:grpSpPr>".length) : "";
  const rest = inner.slice(head.length);
  const shapes = [];
  const re = /<(p:pic|p:sp|p:graphicFrame|p:grpSp|p:cxnSp)\b[\s\S]*?<\/\1>/g;
  let m;
  while ((m = re.exec(rest))) shapes.push(m[0]);
  return { before: slideXml.slice(0, open + "<p:spTree>".length) + head, shapes, after: slideXml.slice(close) };
}

const shapeName = (xml) => (xml.match(/<p:cNvPr\b[^>]*\bname="([^"]*)"/) || [])[1] || "";
const shapeId = (xml) => (xml.match(/<p:cNvPr\b[^>]*\bid="(\d+)"/) || [])[1] || null;

/** name → shape id for every picture on a slide. */
function pictureIds(slideXml) {
  const out = new Map();
  for (const s of splitTree(slideXml).shapes) if (s.startsWith("<p:pic")) out.set(shapeName(s), shapeId(s));
  return out;
}

const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Rebuild a slide's shape tree in paint order. `sequence` lists, bottom to top:
 *   { pic: "<picture name>", name: "<display name>" } — a picture pptxgenjs added (renamed)
 *   { xml: "<p:sp>…" }                                 — a native shape (ids ≥ 1000, unique)
 * Shapes not named in the sequence (videos, …) keep their order, on top.
 */
function insertNative(slideXml, sequence) {
  const { before, shapes, after } = splitTree(slideXml);
  const byName = new Map(shapes.map((s) => [shapeName(s), s]));
  const used = new Set();
  const out = [];
  const ids = new Set(shapes.map(shapeId).filter(Boolean));
  for (const item of sequence) {
    if (item.pic !== undefined) {
      const s = byName.get(item.pic);
      if (!s) throw new Error(`unknown picture "${item.pic}"`);
      used.add(item.pic);
      out.push(item.name ? s.replace(/(<p:cNvPr\b[^>]*\bname=")[^"]*(")/, `$1${escAttr(item.name)}$2`) : s);
    } else {
      const id = Number(shapeId(item.xml));
      if (!(id >= NATIVE_MIN_ID)) throw new Error("native shape ids start at 1000");
      if (ids.has(String(id))) throw new Error(`duplicate shape id ${id}`);
      ids.add(String(id));
      out.push(item.xml);
    }
  }
  for (const s of shapes) if (!used.has(shapeName(s))) out.push(s);
  return before + out.join("") + after;
}

/**
 * A picture's crop (fractions cut from each side, object-fit: cover) and corner rounding
 * (DrawingML roundRect adj, 0–50000), set on the picture named `name`.
 */
function adjustPicture(slideXml, name, { crop = null, roundAdj = 0 } = {}) {
  const re = /<p:pic>[\s\S]*?<\/p:pic>/g;
  return slideXml.replace(re, (pic) => {
    if (shapeName(pic) !== name) return pic;
    let out = pic;
    if (crop) {
      const v = (f) => Math.max(0, Math.round(f * 100000));
      out = out.replace(/(<a:blip\b[^>]*?(?:\/>|>[\s\S]*?<\/a:blip>))/, `$1<a:srcRect l="${v(crop.l)}" t="${v(crop.t)}" r="${v(crop.r)}" b="${v(crop.b)}"/>`);
    }
    if (roundAdj > 0) {
      out = out.replace(/<a:prstGeom prst="rect">\s*<a:avLst\s*\/>\s*<\/a:prstGeom>|<a:prstGeom prst="rect"\s*\/>|<a:prstGeom prst="rect"><a:avLst><\/a:avLst><\/a:prstGeom>/,
        `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.min(50000, Math.round(roundAdj))}"/></a:avLst></a:prstGeom>`);
    }
    return out;
  });
}

const crypto = require("node:crypto");
const posix = require("node:path").posix;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/** Part name a relationship target points to, from the .rels file that holds it. */
function resolveTarget(relsName, target) {
  if (target.startsWith("/")) return target.slice(1);
  const ownerDir = posix.dirname(posix.dirname(relsName)); // "ppt/slides/_rels/x.rels" → "ppt/slides"
  return posix.normalize(posix.join(ownerDir, target));
}

/** Relative target from the owner of a .rels file to a part. */
function relativeTarget(relsName, part) {
  const ownerDir = posix.dirname(posix.dirname(relsName));
  return posix.relative(ownerDir || ".", part);
}

/**
 * Store each media part once (research R12): parts with equal bytes are merged into the
 * first one (by name), every relationship in the package is pointed at it, the copies removed.
 * Mutates and returns the AdmZip.
 */
function dedupeMedia(zip) {
  const media = zip.getEntries().filter((e) => /^ppt\/media\//.test(e.entryName) && !e.isDirectory).sort((a, b) => a.entryName.localeCompare(b.entryName));
  const keep = new Map(); // hash → part name
  const replace = new Map(); // duplicate part → kept part
  for (const e of media) {
    const h = sha256(e.getData());
    if (keep.has(h)) replace.set(e.entryName, keep.get(h));
    else keep.set(h, e.entryName);
  }
  if (!replace.size) return zip;
  for (const e of zip.getEntries().filter((x) => /\.rels$/.test(x.entryName))) {
    const xml = e.getData().toString("utf8");
    let changed = false;
    const out = xml.replace(/(<Relationship\b[^>]*\bTarget=")([^"]+)(")/g, (m, a, target, b) => {
      if (/TargetMode="External"/.test(m)) return m;
      const part = resolveTarget(e.entryName, target);
      if (!replace.has(part)) return m;
      changed = true;
      return a + relativeTarget(e.entryName, replace.get(part)) + b;
    });
    if (changed) zip.updateFile(e.entryName, Buffer.from(out, "utf8"));
  }
  let types = zip.readAsText("[Content_Types].xml");
  for (const dup of replace.keys()) {
    zip.deleteFile(dup);
    types = types.replace(new RegExp(`<Override PartName="/${dup.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*/>`), "");
  }
  zip.updateFile("[Content_Types].xml", Buffer.from(types, "utf8"));
  return zip;
}

/**
 * The deck's editing data travels inside the .pptx so StoryMotion can re-open it
 * ("Continue editing"): the exported single-file deck HTML as its own package part, reached
 * by a package relationship of StoryMotion's own type. PowerPoint ignores it and keeps it
 * when the file is saved there. Since 008 (research R13) its big data: URLs are binary
 * parts — shared with a slide picture when the bytes are equal — referenced from the HTML as
 * `ipx-part:<rId>:<media type>`.
 */
const DECK_PART = "storymotion/deck.html";
const DECK_RELS = "storymotion/_rels/deck.html.rels";
const DECK_REL_TYPE = "https://storymotion.app/relationships/deck";
const DECK_MEDIA_REL_TYPE = "https://storymotion.app/relationships/deck-media";
const MIN_PART_BYTES = 4096;
const MAX_REFS = 2000;
const EXT_OF = {
  "image/png": "png", "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv", "audio/mpeg": "mp3",
};
const TYPE_OF_EXT = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg", mp3: "audio/mpeg" };

/** Add `<Default Extension>` entries that are missing. */
function ensureDefaults(zip, exts) {
  let types = zip.readAsText("[Content_Types].xml");
  for (const ext of exts) {
    if (new RegExp(`Extension="${ext}"`, "i").test(types)) continue;
    const type = ext === "html" ? "text/html" : TYPE_OF_EXT[ext] || "application/octet-stream";
    types = types.replace(/<Types\b[^>]*>/, (m) => `${m}<Default Extension="${ext}" ContentType="${type}"/>`);
  }
  zip.updateFile("[Content_Types].xml", Buffer.from(types, "utf8"));
}

/** The .pptx (Buffer) with the deck HTML embedded, its big pictures and videos as parts. */
function embedDeck(file, html) {
  const AdmZip = require("adm-zip");
  const zip = new AdmZip(file);
  const mediaByHash = new Map();
  for (const e of zip.getEntries()) if (/^ppt\/media\//.test(e.entryName) && !e.isDirectory) mediaByHash.set(sha256(e.getData()), e.entryName);
  const rels = [];
  const byHash = new Map(); // hash → rId
  const exts = new Set(["html"]);
  const out = html.replace(/data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)/g, (m, mime, b64) => {
    if ((b64.length * 3) / 4 < MIN_PART_BYTES || rels.length >= MAX_REFS) return m;
    const bytes = Buffer.from(b64, "base64");
    if (bytes.toString("base64") !== b64) return m; // not canonical base64: keep it inline, exactly
    const h = sha256(bytes);
    let id = byHash.get(h);
    if (!id) {
      id = `rIdM${rels.length + 1}`;
      byHash.set(h, id);
      let part = mediaByHash.get(h);
      if (!part) {
        const ext = EXT_OF[mime.toLowerCase()] || "bin";
        part = `storymotion/media/${h.slice(0, 16)}.${ext}`;
        if (!zip.getEntry(part)) zip.addFile(part, bytes);
        exts.add(ext);
      }
      rels.push({ id, target: relativeTarget(DECK_RELS, part) });
    }
    return `ipx-part:${id}:${mime}`;
  });
  zip.addFile(DECK_PART, Buffer.from(out, "utf8"));
  if (rels.length) {
    zip.addFile(DECK_RELS, Buffer.from(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      rels.map((r) => `<Relationship Id="${r.id}" Type="${DECK_MEDIA_REL_TYPE}" Target="${r.target}"/>`).join("") +
      `</Relationships>`, "utf8"));
  }
  ensureDefaults(zip, exts);
  let rootRels = zip.readAsText("_rels/.rels");
  if (!rootRels.includes(DECK_REL_TYPE + '"')) rootRels = rootRels.replace("</Relationships>", `<Relationship Id="rIdStoryMotionDeck" Type="${DECK_REL_TYPE}" Target="${DECK_PART}"/></Relationships>`);
  zip.updateFile("_rels/.rels", Buffer.from(rootRels, "utf8"));
  return zip.toBuffer();
}

/**
 * The deck HTML a StoryMotion .pptx carries, with its pictures put back as data: URLs; null
 * when the file has none (made elsewhere, an older export, or the data dropped). A reference
 * whose part is gone becomes "" (the slide shows an empty figure).
 */
function readEmbeddedDeck(file) {
  const AdmZip = require("adm-zip");
  let zip;
  try { zip = new AdmZip(file); } catch (_) { throw new Error("This file is not a readable .pptx."); }
  const rootRels = zip.getEntry("_rels/.rels");
  const relXml = rootRels ? rootRels.getData().toString("utf8") : "";
  const deckRel = [...relXml.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Type="${DECK_REL_TYPE}"`));
  const target = deckRel && (deckRel.match(/Target="\/?([^"]+)"/) || [])[1];
  const entry = zip.getEntry(target || DECK_PART);
  if (!entry) return null;
  const html = entry.getData().toString("utf8");
  if (!html.includes("ipx-part:")) return html;
  const refs = html.match(/ipx-part:rId\w+:[\w.+-]+\/[\w.+-]+/g) || [];
  if (refs.length > MAX_REFS) throw new Error("This file's deck has too many picture references.");
  const relsName = posix.join(posix.dirname(entry.entryName), "_rels", `${posix.basename(entry.entryName)}.rels`);
  const relsEntry = zip.getEntry(relsName);
  const targets = new Map();
  if (relsEntry) {
    for (const m of relsEntry.getData().toString("utf8").matchAll(/<Relationship\b[^>]*>/g)) {
      const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
      const t = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && t && m[0].includes(DECK_MEDIA_REL_TYPE)) targets.set(id, resolveTarget(relsName, t));
    }
  }
  const cache = new Map();
  return html.replace(/ipx-part:(rId\w+):([\w.+-]+\/[\w.+-]+)/g, (m, id, mime) => {
    const part = targets.get(id);
    if (!part || !(part.startsWith("storymotion/") || part.startsWith("ppt/media/"))) return "";
    if (!cache.has(part)) {
      const e = zip.getEntry(part);
      cache.set(part, e ? e.getData().toString("base64") : null);
    }
    const b64 = cache.get(part);
    return b64 === null ? "" : `data:${mime};base64,${b64}`;
  });
}

module.exports = {
  NATIVE_MIN_ID,
  splitTree,
  pictureIds,
  insertNative,
  adjustPicture,
  dedupeMedia,
  embedDeck,
  readEmbeddedDeck,
  DECK_PART,
  DECK_REL_TYPE,
  DECK_MEDIA_REL_TYPE,
  svgPictures,
};

/**
 * SVG next to a PNG fallback (research R16), as PowerPoint writes it: for each named picture on
 * slide n, the SVG becomes its own media part, related from the slide, and the picture's blip
 * carries `asvg:svgBlip` in its extension list. Mutates the AdmZip.
 */
function svgPictures(zip, n, items) {
  if (!items.length) return zip;
  const slideName = `ppt/slides/slide${n}.xml`;
  const relsName = `ppt/slides/_rels/slide${n}.xml.rels`;
  let xml = zip.readAsText(slideName);
  let rels = zip.readAsText(relsName);
  const used = new Set([...rels.matchAll(/\bId="([^"]+)"/g)].map((m) => m[1]));
  items.forEach((item, k) => {
    let rid;
    for (let i = 1; used.has((rid = `rIdSvg${n}_${k}_${i}`)); i++);
    used.add(rid);
    const part = `ppt/media/storymotion-${n}-${k + 1}-${sha256(Buffer.from(item.svg)).slice(0, 8)}.svg`;
    zip.addFile(part, Buffer.from(item.svg, "utf8"));
    rels = rels.replace("</Relationships>", `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${posix.basename(part)}"/></Relationships>`);
    const ext = `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${rid}"/></a:ext></a:extLst>`;
    xml = xml.replace(/<p:pic>[\s\S]*?<\/p:pic>/g, (pic) => {
      if (shapeName(pic) !== item.name) return pic;
      return pic
        .replace(/<a:blip\b([^>]*?)\/>/, `<a:blip$1>${ext}</a:blip>`)
        .replace(/<a:blip\b([^>]*?)>\s*<\/a:blip>/, `<a:blip$1>${ext}</a:blip>`);
    });
  });
  zip.updateFile(slideName, Buffer.from(xml, "utf8"));
  zip.updateFile(relsName, Buffer.from(rels, "utf8"));
  ensureDefaults(zip, ["svg"]);
  return zip;
}
