/**
 * Small files for the template tests (005-admin-templates), built in memory (not a *.test file).
 *
 *   makePptx({ themeColors, majorFont, minorFont, slides, masterPicture, repeatedPicture, thumbnail, title })
 *   oleFile(), zipWithoutPresentation(), tinyPng(color), tinyJpeg(), storyMotionExport(deck)
 */
import { createRequire } from "node:module";
import zlib from "node:zlib";
import { buildDeckHtml, type RichDeck } from "../../rich/shell.ts";

const require = createRequire(import.meta.url);
const AdmZip = require("adm-zip");

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface PptxOptions {
  /** Theme colours by scheme name (dk1, lt1, dk2, lt2, accent1…), "RRGGBB"; null = no colour scheme at all. */
  themeColors?: Record<string, string> | null;
  majorFont?: string | null;
  minorFont?: string | null;
  /** Text lines per slide; the first line is the title. */
  slides?: string[][];
  /** A picture on the slide master (a logo). */
  masterPicture?: Buffer;
  /** A picture placed on every slide (detected as a logo when there is no master picture). */
  repeatedPicture?: Buffer;
  /** Pictures on the layout, by shape name (e.g. classification stamps, icon rows). */
  layoutPictures?: Array<{ name: string; picture: Buffer; hidden?: boolean; cx?: number; cy?: number }>;
  /** 010: content pictures on given slides (1-based), placed at x/y with size cx/cy (EMU). */
  slidePictures?: Array<{ slide: number; picture: Buffer; ext?: "png" | "jpeg" | "webp" | "gif"; x?: number; y?: number; cx: number; cy: number }>;
  /**
   * 012: several layouts under the one master, in place of the single "Title and Content" one:
   * each with its own name, extra shapes (spTree XML) and an optional decorative picture.
   */
  layouts?: Array<{ name: string; shapes?: string; picture?: Buffer }>;
  /** 012: the layout (1-based, into `layouts`) of each slide; default 1. */
  slideLayouts?: number[];
  /** 012: extra spTree XML on given slides (1-based). */
  slideShapes?: Record<number, string>;
  /** 012: slides (1-based) carrying a doughnut chart. */
  slideCharts?: number[];
  /** docProps/thumbnail.jpeg */
  thumbnail?: Buffer;
  /** docProps/core.xml title */
  title?: string;
}

const DEFAULT_COLORS = { dk1: "1A1A2E", lt1: "FFFFFF", dk2: "16213E", lt2: "EEEEEE", accent1: "0058AB", accent2: "1DB8F2", accent3: "FF6B35", accent4: "2EC4B6", accent5: "E71D36", accent6: "011627", hlink: "0563C1", folHlink: "954F72" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function themeXml(o: PptxOptions): string {
  const colors = o.themeColors === null ? null : { ...DEFAULT_COLORS, ...(o.themeColors || {}) };
  const scheme = colors
    ? `<a:clrScheme name="Test">${Object.entries(colors).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("")}</a:clrScheme>`
    : "";
  const font = (tag: string, name: string | null | undefined) => (name ? `<a:${tag}><a:latin typeface="${esc(name)}"/></a:${tag}>` : "");
  const fonts = o.majorFont || o.minorFont ? `<a:fontScheme name="Test">${font("majorFont", o.majorFont)}${font("minorFont", o.minorFont)}</a:fontScheme>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme ${NS} name="Test"><a:themeElements>${scheme}${fonts}</a:themeElements></a:theme>`;
}

const picXml = (rid: string, x: number, y: number, cx: number, cy: number, name = "Logo", hidden = false) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="90" name="${esc(name)}"${hidden ? " hidden=\"1\"" : ""}/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`;

function slideXml(lines: string[], picture: boolean): string {
  const [title, ...body] = lines;
  const titleSp = title
    ? `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="400000"/><a:ext cx="10000000" cy="1000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${esc(title)}</a:t></a:r></a:p></p:txBody></p:sp>`
    : "";
  const bodySp = body.length
    ? `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="600000" y="1600000"/><a:ext cx="10000000" cy="4000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/>${body.map((l) => `<a:p><a:r><a:t>${esc(l)}</a:t></a:r></a:p>`).join("")}</p:txBody></p:sp>`
    : "";
  const pic = picture ? picXml("rIdPic", 11000000, 6200000, 900000, 450000) : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${titleSp}${bodySp}${pic}</p:spTree></p:cSld></p:sld>`;
}

/** 012: a chart frame on a slide (a doughnut chart part, its relationship `rid`). */
const chartFrameXml = (rid: string) =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="40" name="Chart 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="6600000" y="1600000"/><a:ext cx="4800000" cy="4000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;

const chartPt = (i: number, v: string) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`;
/** 012: a doughnut chart with sample data (two regions). */
const DOUGHNUT_CHART = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:doughnutChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:cat><c:strRef><c:strCache><c:ptCount val="2"/>${chartPt(0, "SAMPLE-REGION-NORTH")}${chartPt(1, "SAMPLE-REGION-SOUTH")}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/>${chartPt(0, "70")}${chartPt(1, "30")}</c:numCache></c:numRef></c:val></c:ser><c:holeSize val="50"/></c:doughnutChart></c:plotArea></c:chart></c:chartSpace>`;

const rels = (list: Array<[string, string, string]>) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;

/** A minimal valid .pptx with one master, one layout, a theme and the given slides. */
export function makePptx(o: PptxOptions = {}): Buffer {
  const slides = o.slides ?? [["Quarterly review", "Revenue grew 12%", "Two new markets"], ["Our plan", "Hire", "Ship"]];
  const zip = new AdmZip();
  const add = (name: string, text: string | Buffer) => zip.addFile(name, Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8"));
  add("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/></Types>`);
  add("_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ...(o.thumbnail ? [["rId2", "metadata/thumbnail", "docProps/thumbnail.jpeg"] as [string, string, string]] : [])]));
  if (o.title !== undefined) {
    add("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(o.title)}</dc:title></cp:coreProperties>`);
  }
  if (o.thumbnail) add("docProps/thumbnail.jpeg", o.thumbnail);
  add(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
  );
  add("ppt/_rels/presentation.xml.rels", rels([["rIdM", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i) => [`rIdS${i + 1}`, "slide", `slides/slide${i + 1}.xml`] as [string, string, string])]));
  add("ppt/theme/theme1.xml", themeXml(o));
  const masterPic = o.masterPicture ? picXml("rIdLogo", 10800000, 200000, 1100000, 500000) : "";
  add(
    "ppt/slideMasters/slideMaster1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${masterPic}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:sldMaster>`,
  );
  const many = o.layouts ?? null;
  const layoutCount = many ? many.length : 1;
  add("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rIdT", "theme", "../theme/theme1.xml"], ...Array.from({ length: layoutCount }, (_, i) => [i ? `rIdL${i + 1}` : "rIdL", "slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`] as [string, string, string]), ...(o.masterPicture ? [["rIdLogo", "image", "../media/logo.png"] as [string, string, string]] : [])]));
  if (o.masterPicture) add("ppt/media/logo.png", o.masterPicture);
  const layoutPics = o.layoutPictures ?? [];
  const accentBar = `<p:sp><p:nvSpPr><p:cNvPr id="5" name="Accent bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="300000" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp>`;
  const layoutXml = (name: string, shapes: string) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS}><p:cSld name="${esc(name)}"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:sldLayout>`;
  if (!many) {
    add("ppt/slideLayouts/slideLayout1.xml", layoutXml("Title and Content", `${accentBar}${layoutPics.map((p, i) => picXml(`rIdLP${i}`, 9000000 + i * 400000, 5600000, p.cx ?? 720000, p.cy ?? 720000, p.name, p.hidden)).join("")}`));
    add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rIdM", "slideMaster", "../slideMasters/slideMaster1.xml"], ...layoutPics.map((_, i) => [`rIdLP${i}`, "image", `../media/layout${i}.png`] as [string, string, string])]));
    layoutPics.forEach((p, i) => add(`ppt/media/layout${i}.png`, p.picture));
  } else {
    many.forEach((l, i) => {
      const pic = l.picture ? picXml("rIdDeco", 0, 0, 12192000, 6858000, "Decoration") : "";
      add(`ppt/slideLayouts/slideLayout${i + 1}.xml`, layoutXml(l.name, `${pic}${l.shapes ?? ""}`));
      add(`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, rels([["rIdM", "slideMaster", "../slideMasters/slideMaster1.xml"], ...(l.picture ? [["rIdDeco", "image", `../media/deco${i + 1}.png`] as [string, string, string]] : [])]));
      if (l.picture) add(`ppt/media/deco${i + 1}.png`, l.picture);
    });
  }
  if (o.repeatedPicture) add("ppt/media/stamp.png", o.repeatedPicture);
  const slidePics = o.slidePictures ?? [];
  slidePics.forEach((p, k) => add(`ppt/media/content${k + 1}.${p.ext ?? "png"}`, p.picture));
  const charts = new Set(o.slideCharts ?? []);
  slides.forEach((lines, i) => {
    const mine = slidePics.map((p, k) => ({ p, k })).filter(({ p }) => p.slide === i + 1);
    const extra = mine.map(({ p, k }) => picXml(`rIdC${k + 1}`, p.x ?? 600000, p.y ?? 1600000, p.cx, p.cy, `Picture ${k + 1}`)).join("");
    const shapes = (o.slideShapes ?? {})[i + 1] ?? "";
    const chart = charts.has(i + 1) ? chartFrameXml("rIdChart") : "";
    add(`ppt/slides/slide${i + 1}.xml`, slideXml(lines, !!o.repeatedPicture).replace("</p:spTree>", `${extra}${shapes}${chart}</p:spTree>`));
    const layoutNo = Math.min(layoutCount, Math.max(1, (o.slideLayouts ?? [])[i] ?? 1));
    add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([
      ["rIdL", "slideLayout", `../slideLayouts/slideLayout${layoutNo}.xml`],
      ...(o.repeatedPicture ? [["rIdPic", "image", "../media/stamp.png"] as [string, string, string]] : []),
      ...mine.map(({ p, k }) => [`rIdC${k + 1}`, "image", `../media/content${k + 1}.${p.ext ?? "png"}`] as [string, string, string]),
      ...(chart ? [["rIdChart", "chart", `../charts/chart${i + 1}.xml`] as [string, string, string]] : []),
    ]));
    if (chart) add(`ppt/charts/chart${i + 1}.xml`, DOUGHNUT_CHART);
  });
  // 012: a file with several layouts gets full content types, so LibreOffice renders it.
  if (many || charts.size) {
    const over = (part: string, type: string) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`;
    zip.updateFile("[Content_Types].xml", Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>${[
      over("ppt/presentation.xml", "presentationml.presentation.main+xml"),
      over("ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster+xml"),
      over("ppt/theme/theme1.xml", "theme+xml"),
      ...Array.from({ length: layoutCount }, (_, i) => over(`ppt/slideLayouts/slideLayout${i + 1}.xml`, "presentationml.slideLayout+xml")),
      ...slides.map((_, i) => over(`ppt/slides/slide${i + 1}.xml`, "presentationml.slide+xml")),
      ...[...charts].map((n) => over(`ppt/charts/chart${n}.xml`, "drawingml.chart+xml")),
    ].join("")}</Types>`));
  }
  return zip.toBuffer();
}

/** The first bytes of an OLE compound file: a password-protected or pre-2007 PowerPoint. */
export const oleFile = () => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504)]);

/** A ZIP that is not a presentation (a Word-like package). */
export function zipWithoutPresentation(): Buffer {
  const zip = new AdmZip();
  zip.addFile("[Content_Types].xml", Buffer.from("<Types/>"));
  zip.addFile("word/document.xml", Buffer.from("<w:document/>"));
  return zip.toBuffer();
}

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/** A valid w×h PNG filled with `color` ("#rrggbb"). */
export function tinyPng(color = "#0058ab", w = 4, h = 4): Buffer {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Bytes that start like a JPEG (enough for type detection). */
export const tinyJpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), Buffer.alloc(64), Buffer.from([0xff, 0xd9])]);

/** The deck used by storyMotionExport(): a known palette, the Technical fonts and a logo. */
export const EXPORT_DECK: RichDeck = {
  title: "Platform roadmap",
  templateId: "technical",
  brand: { palette: { bg: "#101820", fg: "#f2f5f8", accent: "#ff6b35", accent2: "#2ec4b6" }, logoUrl: `data:image/png;base64,${tinyPng("#ff6b35").toString("base64")}` },
  slides: [
    { id: "s1", title: "Roadmap", status: "ready", html: '<div class="stack center"><h1 class="title">Platform <span class="grad">roadmap</span></h1><p class="lead">What ships next</p></div>' },
    { id: "s2", title: "Next steps", status: "ready", html: '<div class="stack"><h2 class="h2">Next steps</h2><div class="cols-3"><div class="card"><h3 class="h3">Build</h3><p>Core</p></div><div class="card"><h3 class="h3">Ship</h3><p>Beta</p></div><div class="card"><h3 class="h3">Grow</h3><p>Scale</p></div></div></div>' },
  ],
};

/** A StoryMotion HTML export of `deck` (as Export → HTML writes it). */
export const storyMotionExport = (deck: RichDeck = EXPORT_DECK) => Buffer.from(buildDeckHtml(deck), "utf8");

// ---------------------------------------------------------------- 012: layout library fixture

const NS_SP = (id: number, name: string, ph: string, x: number, y: number, cx: number, cy: number) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Click to edit</a:t></a:r></a:p></p:txBody></p:sp>`;
const BAR = `<p:sp><p:nvSpPr><p:cNvPr id="9" name="Accent bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="6400000"/><a:ext cx="12192000" cy="458000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="0058AB"/></a:solidFill></p:spPr></p:sp>`;
const TITLE_PH = NS_SP(2, "Title", '<p:ph type="title"/>', 600000, 400000, 10000000, 1000000);
const BODY_PH = NS_SP(3, "Body", '<p:ph idx="1"/>', 600000, 1600000, 10000000, 4000000);
const PIC_PH = `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Picture"/><p:cNvSpPr/><p:nvPr><p:ph type="pic" idx="13"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="6096000" y="0"/><a:ext cx="6096000" cy="6858000"/></a:xfrm></p:spPr></p:sp>`;
const EXTRA_BOX = `<p:sp><p:nvSpPr><p:cNvPr id="30" name="Note box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="7000000" y="5200000"/><a:ext cx="4000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FFE699"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Delete this slide before presenting</a:t></a:r></a:p></p:txBody></p:sp>`;

/** 012: a BU-Germany-like template: Bright and Dark "Title Only" layouts, an unused photo divider. */
export function layoutFixture() {
  return makePptx({
    title: "Acme Template",
    layouts: [
      { name: "Title Only (Bright theme)", shapes: `${TITLE_PH}${BODY_PH}${BAR}` },
      { name: "Title Only (Dark theme)", shapes: `${TITLE_PH}${BODY_PH}`, picture: tinyPng("#101828", 8, 8) },
      { name: "Divider Photo (Bright theme)", shapes: `${TITLE_PH}${PIC_PH}` },
    ],
    slides: [
      ["Market review 2026", "SAMPLE-SECRET first body line"],
      ["Revenue split by region"],
      ["Please note:", "How to use this template"],
      ["Dark cover"],
      ["Market review 2027", "Another SAMPLE-SECRET line"],
    ],
    slideLayouts: [1, 1, 1, 2, 1],
    slideCharts: [2],
    slideShapes: { 3: EXTRA_BOX },
  });
}


/** 012: the shapes of the layout fixture, for tests that build their own. */
export const LAYOUT_SHAPES = { TITLE_PH, BODY_PH, PIC_PH, BAR, EXTRA_BOX };
