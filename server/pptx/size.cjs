/*
 * Bytes in an exported .pptx per category (008-editable-pptx, research R1).
 *
 * Pictures are classified by the name of the shape that shows them (the names the export
 * gives: "Background", "Slide art n", "Reveal n", "Demo n", "Finished slide" / "Finished demo",
 * "Picture: …", "Illustration n", "Video …"); media used by a slide master or layout is the
 * frame. Sizes are the compressed sizes in the zip, i.e. what the file costs.
 *
 *   node server/pptx/size.cjs <file.pptx>
 */
const path = require("node:path");

const CATEGORIES = ["frame", "background", "art", "pictures", "layers", "segments", "finished", "svg", "video", "deck", "xml", "other"];

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|wmv|avi|mpe?g)$/i;

/** The category of a picture shape's name. */
function categoryOfName(name) {
  if (/^Background$/.test(name)) return "background";
  if (/^Slide art/.test(name)) return "art";
  if (/^Reveal/.test(name)) return "layers";
  if (/^Demo/.test(name)) return "segments";
  if (/^Finished/.test(name)) return "finished";
  if (/^Picture:/.test(name)) return "pictures";
  if (/^Illustration/.test(name)) return "svg";
  if (/^Video/.test(name)) return "video";
  return "other";
}

/** "ppt/slides/_rels/slide1.xml.rels" + "../media/a.png" → "ppt/media/a.png". */
function resolveTarget(relsName, target) {
  if (target.startsWith("/")) return target.slice(1);
  const ownerDir = path.posix.dirname(path.posix.dirname(relsName)); // strip "_rels/"
  return path.posix.normalize(path.posix.join(ownerDir, target));
}

/** rId → part name, for one .rels file. */
function readRels(zip, relsName) {
  const out = new Map();
  const xml = zip.readAsText(relsName);
  for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
    const target = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
    const external = /TargetMode="External"/.test(m[0]);
    if (id && target && !external) out.set(id, resolveTarget(relsName, target));
  }
  return out;
}

/** media part → category, from the shapes that use it (masters and layouts first: the frame). */
function classifyMedia(zip) {
  const names = zip.getEntries().map((e) => e.entryName);
  const owners = [
    ...names.filter((n) => /^ppt\/(slideMasters|slideLayouts)\/_rels\/.+\.rels$/.test(n)),
    ...names.filter((n) => /^ppt\/slides\/_rels\/.+\.rels$/.test(n)),
  ];
  const media = new Map();
  for (const relsName of owners) {
    const rels = readRels(zip, relsName);
    const owner = relsName.replace(/_rels\/(.+)\.rels$/, "$1");
    const isFrame = /^ppt\/(slideMasters|slideLayouts)\//.test(owner);
    const xml = zip.getEntry(owner) ? zip.readAsText(owner) : "";
    if (isFrame) {
      for (const target of rels.values()) if (/^ppt\/media\//.test(target) && !media.has(target)) media.set(target, "frame");
      continue;
    }
    for (const pic of xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)) {
      const name = (pic[0].match(/<p:cNvPr\b[^>]*\bname="([^"]*)"/) || [])[1] || "";
      const category = categoryOfName(name);
      for (const ref of pic[0].matchAll(/r:(?:embed|link)="([^"]+)"/g)) {
        const target = rels.get(ref[1]);
        if (target && !media.has(target)) media.set(target, VIDEO_EXT.test(target) ? "video" : /\.svg$/i.test(target) ? "svg" : category);
      }
    }
  }
  return media;
}

/**
 * { bytes, entries, parts: { [category]: compressed bytes } } for a .pptx buffer.
 * `entries` is the sum of the parts (the zip's own headers make up the rest of `bytes`).
 */
function sizeReport(buffer) {
  const AdmZip = require("adm-zip");
  const zip = new AdmZip(buffer);
  const media = classifyMedia(zip);
  const parts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    const n = e.entryName;
    const size = e.header.compressedSize;
    let category;
    if (n.startsWith("storymotion/")) category = "deck";
    else if (media.has(n)) category = media.get(n);
    else if (/^ppt\/media\//.test(n)) category = VIDEO_EXT.test(n) ? "video" : /\.svg$/i.test(n) ? "svg" : "other";
    else if (/\.(xml|rels)$/i.test(n)) category = "xml";
    else category = "other";
    parts[category] += size;
  }
  const entries = CATEGORIES.reduce((sum, c) => sum + parts[c], 0);
  return { bytes: buffer.length, entries, parts };
}

/** Text table for the CLI. */
function formatReport(r) {
  const pad = (s) => s.padEnd(12);
  const lines = [`${pad("total")}${r.bytes}`];
  for (const c of CATEGORIES) lines.push(`${pad(c)}${r.parts[c]}  (${r.bytes ? ((r.parts[c] / r.bytes) * 100).toFixed(1) : "0.0"}%)`);
  return lines.join("\n");
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node server/pptx/size.cjs <file.pptx>");
    process.exit(2);
  }
  console.log(formatReport(sizeReport(require("node:fs").readFileSync(file))));
}

module.exports = { sizeReport, formatReport, categoryOfName, CATEGORIES };
