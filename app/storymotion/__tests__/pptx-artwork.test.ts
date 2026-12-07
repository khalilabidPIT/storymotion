import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";

// 009-faithful-futuristic-import (T020): which shapes are artwork, and the artwork copy.
const require = createRequire(import.meta.url);
const AdmZip = require("adm-zip");
const { artworkShapes, artworkCopy, mergeBoxes } = require("../../../server/pptx-artwork.cjs");
const { pptxOutline } = require("../../../server/rich-deck.cjs");

const SIZE = { cx: 1000, cy: 1000 };
const slideXml = (tree: string) => new AdmZip(buildPptx([tree])).getEntry("ppt/slides/slide1.xml").getData().toString("utf8");

test("artwork: a freeform, a small group of shapes and a small gradient shape are artwork", () => {
  const { boxes, xml } = artworkShapes(slideXml(shapes.freeform(100, 100) + shapes.groupIcon(500, 100) + shapes.gradient(800, 600, 100, 100)), SIZE);
  assert.equal(boxes.length, 3);
  assert.ok(boxes.some((b: any) => b.x === 10 && b.y === 10 && b.w === 4 && b.h === 4), JSON.stringify(boxes));
  assert.ok(boxes.some((b: any) => b.x === 50 && b.y === 10 && b.w === 6 && b.h === 6));
  assert.match(xml, /custGeom/);
  assert.match(xml, /gradFill/);
  assert.match(xml, /name="Icon"/);
});

test("artwork: text boxes, cards with text, bands, lines, pictures and big gradient panels are not", () => {
  const tree = shapes.title("Title") + shapes.text("Words", 100, 300) + shapes.card("Card", 400, 300) + shapes.band(850) + shapes.line(100, 700) + shapes.picture(600, 600) + shapes.gradient(50, 50, 400, 400);
  const { boxes, xml } = artworkShapes(slideXml(tree), SIZE);
  assert.deepEqual(boxes, []);
  for (const name of ["Title", "Text", "Card", "Band", "Line", "Picture", "Gradient"]) assert.ok(!xml.includes(`name="${name}"`), name);
});

test("artwork: a group holding text is not one drawing, but its icon is", () => {
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="90" name="Card group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>${shapes.text("Label", 200, 200)}${shapes.freeform(100, 200)}</p:grpSp>`;
  const { boxes, xml } = artworkShapes(slideXml(group), SIZE);
  assert.equal(boxes.length, 1);
  assert.match(xml, /name="Card group"/); // the group's frame stays, so its child keeps its place
  assert.ok(!xml.includes("Label"));
});

test("artwork: touching pieces merge into one box; far ones and big unions do not", () => {
  const merged = mergeBoxes([{ x: 10, y: 10, w: 2, h: 2 }, { x: 12.2, y: 10, w: 2, h: 2 }, { x: 60, y: 60, w: 2, h: 2 }]);
  assert.equal(merged.length, 2);
  assert.ok(merged.some((b: any) => b.x === 10 && b.w === 4.2));
  assert.equal(mergeBoxes([{ x: 0, y: 0, w: 30, h: 30 }, { x: 30.1, y: 0, w: 30, h: 30 }]).length, 2);
});

test("artworkCopy: two copies (white, black) keeping only the artwork, slides and order unchanged", () => {
  const pptx = buildPptx([
    shapes.title("One") + shapes.freeform(100, 100) + shapes.text("Hello", 300, 300) + shapes.picture(500, 500),
    shapes.title("Hidden") + shapes.freeform(100, 100),
    shapes.title("Two"),
    shapes.title("Three") + shapes.groupIcon(700, 700),
  ], { hidden: [2] });
  const outline = pptxOutline(pptx);
  const copy = artworkCopy(pptx, outline);
  assert.equal(copy.pages, 3);
  assert.deepEqual(copy.boxes.map((b: any) => [b.n, b.page, b.id]), [[1, 1, "a1"], [3, 3, "a1"]]);
  for (const [buf, hex] of [[copy.light, "FFFFFF"], [copy.dark, "000000"]] as const) {
    const zip = new AdmZip(buf);
    const s1 = zip.getEntry("ppt/slides/slide1.xml").getData().toString("utf8");
    assert.match(s1, /custGeom/);
    assert.ok(!s1.includes("Hello") && !s1.includes("<p:pic>") && !s1.includes(">One<"));
    assert.match(s1, new RegExp(`<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex}"/>`));
    assert.match(s1, /<p:sld showMasterSp="0"/);
    // The hidden slide stays hidden and untouched; the empty one becomes a blank page.
    assert.match(zip.getEntry("ppt/slides/slide2.xml").getData().toString("utf8"), /show="0"[\s\S]*Hidden/);
    assert.ok(!zip.getEntry("ppt/slides/slide3.xml").getData().toString("utf8").includes("Two"));
    // Pictures become a 1-pixel stand-in: the copy is small.
    assert.ok(zip.getEntry("ppt/media/image1.png").getData().length < 100);
  }
});

test("artworkCopy: none without artwork, or for a file that is not a PowerPoint", () => {
  assert.equal(artworkCopy(buildPptx([shapes.title("Plain") + shapes.text("Just words", 100, 300)])), null);
  assert.equal(artworkCopy(Buffer.from("not a zip")), null);
});

// Corner marks (the brand logo on the master, a "SEC 1" badge picture on the slide): too small
// to be figures and, on the master, not on the slide at all; they are cut out like artwork.
test("artwork copy: corner marks of the slide and its master are cut out; photos and galleries are not", () => {
  const { slideMarks } = require("../../../server/pptx-artwork.cjs");
  const { extractPptx } = require("../../../server/rich-deck.cjs");
  const masterTree = (inner: string) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree>`;
  const build = (slideTree: string, masterShapes: string, layoutAttr = "") => {
    const zip = new AdmZip(buildPptx([shapes.title("Mission") + slideTree]));
    const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
    const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
    const rels = (inner: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;
    zip.addFile("ppt/media/photo.jpeg", Buffer.from("ffd8ffe000104a464946", "hex"));
    zip.updateFile("ppt/slides/_rels/slide1.xml.rels", Buffer.from(rels(rel("rIdImg", "image", "../media/image1.png") + rel("rIdJpg", "image", "../media/photo.jpeg") + rel("rIdL", "slideLayout", "../slideLayouts/slideLayout1.xml"))));
    zip.addFile("ppt/slideLayouts/slideLayout1.xml", Buffer.from(`<p:sldLayout ${ns}${layoutAttr}><p:cSld>${masterTree("")}</p:cSld></p:sldLayout>`));
    zip.addFile("ppt/slideLayouts/_rels/slideLayout1.xml.rels", Buffer.from(rels(rel("rIdM", "slideMaster", "../slideMasters/slideMaster1.xml"))));
    zip.addFile("ppt/slideMasters/slideMaster1.xml", Buffer.from(`<p:sldMaster ${ns}><p:cSld>${masterTree(masterShapes)}</p:cSld></p:sldMaster>`));
    zip.addFile("ppt/slideMasters/_rels/slideMaster1.xml.rels", Buffer.from(rels("")));
    return zip;
  };
  const logo = shapes.freeform(960, 20, 30); // top right, 3% × 3%
  const badge = shapes.picture(955, 80, 35, 50); // a small picture under it
  const zip = build(badge, logo);
  const slide = zip.getEntry("ppt/slides/slide1.xml").getData().toString("utf8");
  const marks = slideMarks(zip, "ppt/slides/slide1.xml", slide, SIZE);
  assert.deepEqual(marks.boxes.map((b: any) => [b.x, b.y]).sort(), [[95.5, 8], [96, 2]]);

  // The import lists them as drawn artwork, not as a picture or a figure.
  const [s] = extractPptx(zip.toBuffer());
  assert.equal((s.layout.match(/DRAWN ARTWORK/g) || []).length, 2, s.layout);
  assert.ok(!/picture image1\.png/.test(s.layout), s.layout);
  assert.deepEqual(s.figures, []);

  // The artwork copy draws both on the slide (the badge keeps its real picture), after its own artwork.
  const copy = artworkCopy(zip.toBuffer());
  assert.equal(copy.boxes.length, 2);
  const light = new AdmZip(copy.light);
  const copied = light.getEntry("ppt/slides/slide1.xml").getData().toString("utf8");
  assert.match(copied, /custGeom/);
  assert.match(copied, /r:embed="rIdImg"/);
  assert.ok(light.getEntry("ppt/media/image1.png").getData().length > 0);

  // A layout that hides master graphics hides its logo; a photo in a corner is not a mark.
  const hidden = build(shapes.picture(955, 80, 35, 50).replace("rIdImg", "rIdJpg"), logo, ' showMasterSp="0"');
  const hiddenSlide = hidden.getEntry("ppt/slides/slide1.xml").getData().toString("utf8");
  assert.deepEqual(slideMarks(hidden, "ppt/slides/slide1.xml", hiddenSlide, SIZE).boxes, []);

  // Four small pictures in one corner are a gallery (portraits), not marks.
  const gallery = build([0, 1, 2, 3].map((k) => shapes.picture(10 + k * 45, 10, 40, 40)).join(""), "");
  const gallerySlide = gallery.getEntry("ppt/slides/slide1.xml").getData().toString("utf8");
  assert.deepEqual(slideMarks(gallery, "ppt/slides/slide1.xml", gallerySlide, SIZE).boxes, []);
});

// A small plain shape: a solid-filled preset (roundRect) in slide units of SIZE (1000 × 1000).
const plain = (id: number, name: string, x: number, y: number, w: number, h: number, hex: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
const label = (id: number, text: string, x: number, y: number, w: number, h: number) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Label ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

test("artwork: a small pill with its label laid over it as a separate text box is a badge, not artwork", () => {
  const { boxes } = artworkShapes(slideXml(plain(70, "Pill", 100, 100, 30, 40, "D92D20") + label(71, "P1", 105, 110, 20, 20)), SIZE);
  assert.deepEqual(boxes, []);
  // The same pill without a label over it is still a piece of an icon.
  assert.equal(artworkShapes(slideXml(plain(70, "Pill", 100, 100, 30, 40, "D92D20") + label(71, "P1", 500, 500, 20, 20)), SIZE).boxes.length, 1);
});

test("artwork: a long thin plain bar (a card's coloured edge) is not artwork", () => {
  const { boxes } = artworkShapes(slideXml(plain(72, "Edge", 50, 260, 6, 240, "0070AD")), SIZE);
  assert.deepEqual(boxes, []);
});

test("pptx layout: a badge's fill colour reaches the slide prompt", () => {
  const { extractPptx } = require("../../../server/rich-deck.cjs");
  const [s] = extractPptx(buildPptx([shapes.title("Deals") + plain(70, "Pill", 600000, 2300000, 380000, 270000, "D92D20") + label(71, "P1", 640000, 2370000, 300000, 110000)]));
  assert.match(s.layout, /filled #D92D20 rounded box/);
  assert.doesNotMatch(s.layout, /DRAWN ARTWORK/);
});

test("pptx layout: text an opaque band covers (laid over it later) is hidden; the band is marked as on top", () => {
  const { extractPptx } = require("../../../server/rich-deck.cjs");
  const band = `<p:sp><p:nvSpPr><p:cNvPr id="80" name="Band"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="3000000"/><a:ext cx="12192000" cy="1300000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>For now we keep the old governance.</a:t></a:r></a:p></p:txBody></p:sp>`;
  const under = label(81, "Covered row", 600000, 3300000, 3000000, 300000);
  const above = label(82, "Visible row", 600000, 1500000, 3000000, 300000);
  const [s] = extractPptx(buildPptx([shapes.title("Governance") + under + above + band]));
  assert.match(s.layout, /For now we keep the old governance\.".*ON TOP/);
  assert.doesNotMatch(s.layout, /Covered row/);
  assert.ok(!s.lines.includes("Covered row") && s.lines.includes("Visible row"));
  // The same row laid over the band (later in z-order) stays visible.
  const [t] = extractPptx(buildPptx([shapes.title("Governance") + band + under]));
  assert.match(t.layout, /Covered row/);
  assert.doesNotMatch(t.layout, /ON TOP/);
});
