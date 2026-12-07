import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// 008-editable-pptx (T010): DrawingML writers for text boxes (research R5, R6).
const require = createRequire(import.meta.url);
const dml = require("../../../server/pptx/drawingml.cjs");
const { textBoxXml, emu, pt100, parseColor, parseLinearGradient, gradAngle, layoutBox, baselineOffset } = dml;

const FONTS = { display: "Arial", body: "Arial", mono: "Courier New" };

function run(over: Record<string, unknown> = {}) {
  return { text: "Hello", role: "body", sizePx: 28, bold: false, italic: false, color: "rgb(245, 247, 251)", gradient: null, letterSpacingPx: 0, caps: false, underline: false, strike: false, ...over };
}
function para(over: Record<string, unknown> = {}) {
  return { bullet: null, spaceBeforePx: 0, lineHeightPx: 40, runs: [run()], ...over };
}
function block(over: Record<string, unknown> = {}) {
  return { x: 100, y: 200, w: 400, h: 40, align: "l", lines: 1, noWrap: false, layer: null, z: 0, chrome: false, firstLine: { ascentPx: 26, descentPx: 7 }, paragraphs: [para()], ...over };
}
const xmlOf = (b: any, opts: Record<string, unknown> = {}) => textBoxXml(b, { id: 1001, fonts: FONTS, ...opts });

test("units: 1 stage px = 5715 EMU and 0.45 pt", () => {
  assert.equal(emu(1600), 9144000);
  assert.equal(emu(900), 5143500);
  assert.equal(pt100(104), 4680); // 104 px headline = 46.8 pt
  assert.equal(pt100(28), 1260);
});

test("colours: rgb, rgba alpha, hex, transparent", () => {
  assert.deepEqual(parseColor("rgb(58, 160, 255)"), { hex: "3AA0FF", alpha: 1 });
  assert.deepEqual(parseColor("rgba(0, 0, 0, 0.25)"), { hex: "000000", alpha: 0.25 });
  assert.deepEqual(parseColor("#0af"), { hex: "00AAFF", alpha: 1 });
  assert.deepEqual(parseColor("color(srgb 1 0.5 0 / 0.6)"), { hex: "FF8000", alpha: 0.6 });
  assert.deepEqual(parseColor("color(srgb 0.2 0.4 0.6)"), { hex: "336699", alpha: 1 });
  assert.equal(parseColor("transparent"), null);
  assert.equal(parseColor("color(display-p3 1 0 0)"), null);
});

test("gradients: CSS angle to DrawingML angle, stops, and the first-stop fallback", () => {
  assert.equal(gradAngle(90), 0);
  assert.equal(gradAngle(180), 5400000);
  assert.equal(gradAngle(135), 2700000);
  assert.equal(gradAngle(0), 16200000);
  const g = parseLinearGradient("linear-gradient(135deg, rgb(58, 160, 255) 0%, rgb(155, 92, 255) 100%)");
  assert.equal(g.angleDeg, 135);
  assert.deepEqual(g.stops.map((s: any) => [s.color.hex, s.at]), [["3AA0FF", 0], ["9B5CFF", 1]]);
  const toRight = parseLinearGradient("linear-gradient(to right, rgb(255, 0, 0), rgb(0, 0, 255))");
  assert.equal(toRight.angleDeg, 90);
  assert.deepEqual(toRight.stops.map((s: any) => s.at), [0, 1]);
  assert.equal(parseLinearGradient("radial-gradient(circle, red, blue)"), null);

  const grad = xmlOf(block({ paragraphs: [para({ runs: [run({ gradient: "linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)" })] })] }));
  assert.match(grad, /<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"\/><\/a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"\/><\/a:gs><\/a:gsLst><a:lin ang="0" scaled="0"\/><\/a:gradFill>/);
  // An unreadable gradient falls back to the run's colour.
  const fallback = xmlOf(block({ paragraphs: [para({ runs: [run({ gradient: "linear-gradient(90deg, color(display-p3 1 0 0), color(display-p3 0 0 1))", color: "rgb(1, 2, 3)" })] })] }));
  assert.match(fallback, /<a:solidFill><a:srgbClr val="010203"\/><\/a:solidFill>/);
});

test("run properties: size, bold, italic, underline, strike, caps, letter spacing, alpha, fonts per role", () => {
  const xml = xmlOf(block({ paragraphs: [para({ runs: [
    run({ text: "Big", role: "display", sizePx: 104, bold: true, italic: true, underline: true, strike: true, caps: true, letterSpacingPx: -3.64, color: "rgba(255, 255, 255, 0.5)" }),
    run({ text: "code", role: "mono" }),
  ] })] }));
  assert.match(xml, /<a:rPr lang="en-US" sz="4680" b="1" i="1" u="sng" strike="sngStrike" cap="all" spc="-164" dirty="0">/);
  assert.match(xml, /<a:srgbClr val="FFFFFF"><a:alpha val="50000"\/><\/a:srgbClr>/);
  assert.match(xml, /<a:latin typeface="Arial"\/><a:ea typeface="Arial"\/><a:cs typeface="Arial"\/><\/a:rPr><a:t>Big<\/a:t>/);
  assert.match(xml, /<a:latin typeface="Courier New"\/>[\s\S]*<a:t>code<\/a:t>/);
  assert.match(xml, /<a:rPr lang="en-US" sz="1260" dirty="0">/, "plain run: no b/i/u/caps attributes");
});

test("paragraphs: exact line spacing, space before, alignment, bullets", () => {
  const xml = xmlOf(block({ align: "ctr", paragraphs: [
    para({ lineHeightPx: 40, bullet: { char: "•", autonum: false, color: "rgb(58, 160, 255)", indentPx: 30 }, runs: [run({ text: "One" })] }),
    para({ lineHeightPx: 40, spaceBeforePx: 12, bullet: { char: "✓", autonum: false, color: "rgb(58, 160, 255)", indentPx: 30 }, runs: [run({ text: "Two" })] }),
    para({ bullet: { char: null, autonum: true, color: "rgb(0, 0, 0)", indentPx: 30 }, runs: [run({ text: "Three" })] }),
    para({ runs: [run({ text: "Plain" })] }),
  ] }));
  assert.match(xml, /<a:pPr algn="ctr" marL="171450" indent="-171450"><a:lnSpc><a:spcPts val="1800"\/><\/a:lnSpc><a:buClr><a:srgbClr val="3AA0FF"\/><\/a:buClr><a:buFont typeface="Arial"\/><a:buChar char="•"\/><\/a:pPr>/);
  assert.match(xml, /<a:spcBef><a:spcPts val="540"\/><\/a:spcBef>[\s\S]*<a:buChar char="✓"\/>/);
  assert.match(xml, /<a:buAutoNum type="arabicPeriod"\/>/);
  assert.match(xml, /<a:pPr algn="ctr"><a:lnSpc><a:spcPts val="1800"\/><\/a:lnSpc><a:buNone\/><\/a:pPr><a:r>[^]*?<a:t>Plain/);
});

test("body: zero insets, no autofit, top anchor; wrap none only with noWrap", () => {
  const wrapping = xmlOf(block({ lines: 1, noWrap: false }));
  assert.match(wrapping, /<a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" rtlCol="0"><a:noAutofit\/><\/a:bodyPr>/);
  const heading = xmlOf(block({ lines: 1, noWrap: true }));
  assert.match(heading, /<a:bodyPr wrap="none"/);
  assert.match(heading, /<p:cNvSpPr txBox="1"\/>/);
  assert.match(heading, /<a:prstGeom prst="rect"><a:avLst\/><\/a:prstGeom><a:noFill\/>/);
});

test("box: width slack grows away from the alignment edge and stays on the stage", () => {
  const { SLACK } = dml;
  const left = layoutBox(block({ x: 100, w: 400, align: "l" }), {});
  assert.equal(left.x, 100);
  assert.equal(left.w, 400 * SLACK.oneLineRatio + SLACK.px, "a one-line text gets the one-line slack");
  const para2 = layoutBox(block({ x: 100, w: 400, align: "l", lines: 3 }), {});
  assert.equal(para2.w, 400 * SLACK.ratio + SLACK.px, "a paragraph gets the smaller slack");
  const centred = layoutBox(block({ x: 100, w: 400, align: "ctr" }), {});
  assert.equal(centred.x, 100 - (left.w - 400) / 2);
  const right = layoutBox(block({ x: 100, w: 400, align: "r" }), {});
  assert.equal(right.x + right.w, 500);
  const wide = layoutBox(block({ x: 100, w: 400, align: "l" }), { wide: true });
  assert.equal(wide.w, 400 * SLACK.wideRatio + SLACK.px);
  const edge = layoutBox(block({ x: 1300, w: 290, align: "l" }), {});
  assert.ok(edge.x + edge.w <= 1600, "clamped to the stage");
  const lead = layoutBox(block({ x: 2, w: 400, align: "r" }), {});
  assert.ok(lead.x >= 0);
});

test("runs: Ubuntu at weight 300 / 500 uses its Light / Medium face; bold stays bold", () => {
  const ubuntu = { display: "Ubuntu", body: "Ubuntu", mono: "Ubuntu Mono" };
  const face = (over: Record<string, unknown>) => (xmlOf(block({ paragraphs: [para({ runs: [run(over)] })] }), { fonts: ubuntu }).match(/<a:latin typeface="([^"]+)"/) || [])[1];
  assert.equal(face({ weight: 300 }), "Ubuntu Light");
  assert.equal(face({ weight: 400 }), "Ubuntu");
  assert.equal(face({ weight: 500 }), "Ubuntu Medium");
  assert.equal(face({ weight: 700, bold: true }), "Ubuntu");
  assert.equal(face({ weight: 500, role: "mono" }), "Ubuntu Mono", "families without weight faces are unchanged");
});

test("runs: a text glow becomes a PowerPoint glow, an offset shadow an outer shadow", () => {
  const glow = xmlOf(block({ paragraphs: [para({ runs: [run({ shadow: "rgba(76, 201, 255, 0.7) 0px 0px 14px" })] })] }));
  assert.match(glow, /<a:effectLst><a:glow rad="\d+"><a:srgbClr val="4CC9FF"><a:alpha val="42000"\/><\/a:srgbClr><\/a:glow><\/a:effectLst><a:latin/);
  const shadow = xmlOf(block({ paragraphs: [para({ runs: [run({ shadow: "rgba(0, 10, 40, 0.6) 0px 8px 40px" })] })] }));
  assert.match(shadow, /<a:outerShdw blurRad="228600" dist="45720" dir="5400000" algn="ctr" rotWithShape="0">/);
  assert.doesNotMatch(xmlOf(block()), /effectLst/);
});

test("runs: nearly opaque text is written opaque; dimmed text keeps its transparency", () => {
  const near = xmlOf(block({ paragraphs: [para({ runs: [run({ color: "rgba(255, 255, 255, 0.92)" })] })] }));
  assert.match(near, /<a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill>/);
  const dim = xmlOf(block({ paragraphs: [para({ runs: [run({ color: "rgba(255, 255, 255, 0.5)" })] })] }));
  assert.match(dim, /<a:alpha val="50000"\/>/);
});

test("box: the vertical offset matches PowerPoint's baseline to the browser's", () => {
  // CSS baseline from the line top: (lh - (a + d)) / 2 + a ; PowerPoint (exact spacing): 0.8 lh.
  assert.equal(baselineOffset({ lineHeightPx: 40, ascentPx: 26, descentPx: 7 }), (40 - 33) / 2 + 26 - 32);
  const b = layoutBox(block({ y: 200, h: 40 }), {});
  assert.equal(b.y, 200 + baselineOffset({ lineHeightPx: 40, ascentPx: 26, descentPx: 7 }));
  assert.equal(b.h, 40);
  const xml = xmlOf(block({ y: 200 }));
  assert.match(xml, new RegExp(`<a:off x="${emu(100)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(40)}"/>`));
});

test("names and escaping: Text: + first 40 characters; chrome texts are marked; XML is escaped", () => {
  const long = "A very long paragraph that keeps going past forty characters <&> \"quoted\"";
  const xml = xmlOf(block({ paragraphs: [para({ runs: [run({ text: long })] })] }));
  const name = (xml.match(/<p:cNvPr id="1001" name="([^"]*)"/) || [])[1];
  assert.equal(name, "Text: A very long paragraph that keeps going p…");
  assert.match(xml, /<a:t>A very long paragraph that keeps going past forty characters &lt;&amp;&gt; "quoted"<\/a:t>/);
  const chrome = xmlOf(block({ chrome: true, paragraphs: [para({ runs: [run({ text: "03 / 14" })] })] }));
  assert.match(chrome, /name="Text \(chrome\): 03 \/ 14"/);
});

// --- T038 [US3]: native shapes (research R15) ---

const { shapeXml } = dml;
function shape(over: Record<string, unknown> = {}) {
  return { x: 100, y: 200, w: 400, h: 200, geometry: "roundRect", radiusPx: 20, fill: { type: "solid", color: "rgba(255, 255, 255, 0.06)" }, border: null, shadow: null, layer: null, z: 1, ...over };
}

test("shapes: rounded rectangle with the corner as adj, solid fill with alpha, named Shape n", () => {
  const xml = shapeXml(shape(), { id: 1100, n: 3 });
  assert.match(xml, /^<p:sp><p:nvSpPr><p:cNvPr id="1100" name="Shape 3"\/><p:cNvSpPr\/><p:nvPr\/><\/p:nvSpPr>/);
  assert.match(xml, new RegExp(`<a:off x="${emu(100)}" y="${emu(200)}"/><a:ext cx="${emu(400)}" cy="${emu(200)}"/>`));
  assert.match(xml, /<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 10000"\/><\/a:avLst><\/a:prstGeom>/); // 20 / 200
  assert.match(xml, /<a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="6000"\/><\/a:srgbClr><\/a:solidFill><a:ln><a:noFill\/><\/a:ln>/);
  assert.doesNotMatch(xml, /<p:txBody>/);
});

test("shapes: square corners are a rect; corners never go past a half (pills)", () => {
  assert.match(shapeXml(shape({ radiusPx: 0, geometry: "rect" }), { id: 1100, n: 1 }), /<a:prstGeom prst="rect"><a:avLst\/><\/a:prstGeom>/);
  assert.match(shapeXml(shape({ h: 40, radiusPx: 999 }), { id: 1100, n: 1 }), /fmla="val 50000"/);
});

test("shapes: gradient fill, border drawn inside the box, outer shadow", () => {
  const xml = shapeXml(shape({
    fill: { type: "gradient", css: "linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)" },
    border: { color: "rgba(255, 255, 255, 0.12)", widthPx: 2 },
    shadow: { color: "rgba(0, 0, 0, 0.5)", blurPx: 24, dx: 0, dy: 8 },
  }), { id: 1101, n: 1 });
  assert.match(xml, /<a:gradFill rotWithShape="1"><a:gsLst>.*<a:lin ang="0" scaled="0"\/><\/a:gradFill>/);
  assert.match(xml, new RegExp(`<a:ln w="${emu(2)}"><a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="12000"/></a:srgbClr></a:solidFill></a:ln>`));
  // the CSS border is inside the box; a DrawingML line is centred on the edge: inset by half its width
  assert.match(xml, new RegExp(`<a:off x="${emu(101)}" y="${emu(201)}"/><a:ext cx="${emu(398)}" cy="${emu(198)}"/>`));
  assert.match(xml, new RegExp(`<a:effectLst><a:outerShdw blurRad="${emu(24)}" dist="${emu(8)}" dir="5400000" algn="ctr" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr></a:outerShdw></a:effectLst>`));
});

test("shapes: a thin divider is a line in its colour", () => {
  const xml = shapeXml(shape({ geometry: "line", w: 600, h: 1, radiusPx: 0, fill: { type: "solid", color: "rgb(40, 50, 60)" } }), { id: 1102, n: 2 });
  assert.match(xml, /<a:prstGeom prst="line"><a:avLst\/><\/a:prstGeom><a:noFill\/>/);
  assert.match(xml, new RegExp(`<a:ln w="${emu(1)}"><a:solidFill><a:srgbClr val="28323C"/></a:solidFill></a:ln>`));
  assert.match(xml, new RegExp(`<a:off x="${emu(100)}" y="${emu(200.5)}"/><a:ext cx="${emu(600)}" cy="0"/>`));
});

test("line breaks inside a paragraph become a:br", () => {
  const xml = xmlOf(block({ paragraphs: [para({ runs: [run({ text: "first\nsecond" })] })] }));
  assert.match(xml, /<a:t>first<\/a:t><\/a:r><a:br>[\s\S]*?<\/a:br><a:r>[\s\S]*?<a:t>second<\/a:t>/);
});

test("outlined text (-webkit-text-stroke): an outline and no fill, never PowerPoint's default black", () => {
  const hollow = xmlOf(block({ paragraphs: [{ bullet: null, spaceBeforePx: 0, lineHeightPx: 300, runs: [run({ text: "02", sizePx: 300, color: "rgba(0, 0, 0, 0)", noFill: true, stroke: { color: "rgba(127, 216, 255, 0.8)", widthPx: 3 } })] }] }));
  assert.match(hollow, /<a:rPr [^>]*><a:ln w="\d+"><a:solidFill><a:srgbClr val="7FD8FF"><a:alpha val="80000"\/><\/a:srgbClr><\/a:solidFill><\/a:ln><a:noFill\/>/);
  // A stroked text with a colour of its own keeps its colour inside the outline.
  const filled = xmlOf(block({ paragraphs: [{ bullet: null, spaceBeforePx: 0, lineHeightPx: 40, runs: [run({ text: "Go", color: "rgb(255, 255, 255)", noFill: false, stroke: { color: "rgb(0, 0, 0)", widthPx: 1 } })] }] }));
  assert.match(filled, /<\/a:ln><a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill>/);
});

test("a run that carries its own font family (an imported HTML deck) keeps it, weights included", () => {
  const xml = xmlOf(block({ paragraphs: [{ bullet: null, spaceBeforePx: 0, lineHeightPx: 20, runs: [
    run({ text: "TWO FUNCTIONS", family: "Consolas", role: "body" }),
    run({ text: "Heading", family: "Ubuntu", weight: 500 }),
  ] }] }));
  assert.match(xml, /<a:latin typeface="Consolas"\/>[\s\S]*?<a:t>TWO FUNCTIONS<\/a:t>/);
  assert.match(xml, /<a:latin typeface="Ubuntu Medium"\/>[\s\S]*?<a:t>Heading<\/a:t>/);
  // Without a family of its own, the role's font (the template's) as before.
  assert.match(xmlOf(block()), /<a:latin typeface="Arial"\/>/);
});
