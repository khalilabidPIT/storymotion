import { createRequire } from "node:module";

// 009-faithful-futuristic-import (T002): tiny PowerPoint files for the tier, summary and
// artwork tests. Slide size 1000×1000 EMU, so every offset / size below is a ‰ of the slide.
const require = createRequire(import.meta.url);
const AdmZip = require("adm-zip");

const xfrm = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
let nextId = 10;
const nv = (name: string) => `<p:nvSpPr><p:cNvPr id="${nextId++}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`;
const body = (text: string) => `<p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>${text}</a:t></a:r></a:p></p:txBody>`;
const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;

/** Shape snippets (spTree children). */
export const shapes = {
  title: (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${nextId++}" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(50, 30, 900, 100)}</p:spPr>${body(text)}</p:sp>`,
  text: (text: string, x: number, y: number, w = 250, h = 60) => `<p:sp>${nv("Text")}<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>${body(text)}</p:sp>`,
  /** A filled card holding text. */
  card: (text: string, x: number, y: number, w = 250, h = 150) => `<p:sp>${nv("Card")}<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>${solid("F2F2F2")}</p:spPr>${body(text)}</p:sp>`,
  /** A full-width band without text. */
  band: (y: number) => `<p:sp>${nv("Band")}<p:spPr>${xfrm(0, y, 1000, 80)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid("0070AD")}</p:spPr></p:sp>`,
  /** A freeform icon (custGeom, filled, no text). */
  freeform: (x: number, y: number, s = 40) => `<p:sp>${nv("Freeform")}<p:spPr>${xfrm(x, y, s, s)}<a:custGeom><a:pathLst><a:path w="${s}" h="${s}"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="${s}" y="0"/></a:lnTo><a:lnTo><a:pt x="${s / 2}" y="${s}"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>${solid("1DB8F2")}</p:spPr></p:sp>`,
  /** A group of 3 small shapes without text (an icon made of circles). */
  groupIcon: (x: number, y: number, s = 60) => `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${nextId++}" name="Icon"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${s}" cy="${s}"/><a:chOff x="0" y="0"/><a:chExt cx="${s}" cy="${s}"/></a:xfrm></p:grpSpPr>${[0, 1, 2].map((k) => `<p:sp>${nv("Oval")}<p:spPr>${xfrm(k * (s / 3), k * (s / 3), s / 3, s / 3)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>${solid("12ABDB")}</p:spPr></p:sp>`).join("")}</p:grpSp>`,
  /** A gradient-filled shape without text. */
  gradient: (x: number, y: number, w = 120, h = 120) => `<p:sp>${nv("Gradient")}<p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="0070AD"/></a:gs><a:gs pos="100000"><a:srgbClr val="12ABDB"/></a:gs></a:gsLst></a:gradFill></p:spPr></p:sp>`,
  /** A plain line. */
  line: (x: number, y: number, w = 300) => `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${nextId++}" name="Line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(x, y, w, 0)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="12700">${solid("000000")}</a:ln></p:spPr></p:cxnSp>`,
  /** A picture (relationship rIdImg → media/image1.png). */
  picture: (x: number, y: number, w = 200, h = 200) => `<p:pic><p:nvPicPr><p:cNvPr id="${nextId++}" name="Picture"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill><p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
  /** A table (graphicFrame) of rows × cols cells. */
  table: (rows: number, cols: number) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${nextId++}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="50" y="200"/><a:ext cx="900" cy="600"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl>${Array.from({ length: rows }, (_, r) => `<a:tr h="100">${Array.from({ length: cols }, (_, c) => `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Cell ${r}-${c}</a:t></a:r></a:p></a:txBody></a:tc>`).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
};

/** A 1×1 transparent PNG. */
export const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/**
 * A PowerPoint whose slides hold the given spTree children (one string per slide). Slides
 * listed in `hidden` (1-based file positions) are hidden. Pictures point at one PNG.
 */
export function buildPptx(slides: string[], { hidden = [] as number[] } = {}): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  add("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>`);
  add("ppt/presentation.xml", `<p:presentation ${ns}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="1000" cy="1000"/></p:presentation>`);
  add("ppt/_rels/presentation.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slides.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`);
  zip.addFile("ppt/media/image1.png", PNG_1PX);
  slides.forEach((tree, i) => {
    const show = hidden.includes(i + 1) ? ' show="0"' : "";
    add(`ppt/slides/slide${i + 1}.xml`, `<p:sld ${ns}${show}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${tree}</p:spTree></p:cSld></p:sld>`);
    add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>`);
  });
  return zip.toBuffer();
}
