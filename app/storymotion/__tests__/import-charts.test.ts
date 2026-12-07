import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { slideTier, TIER_RULES } from "../rich/slide-tier.mjs";

// 011-import-charts-logos: PowerPoint charts reach the slide brief with their data, and slides
// with charts or coloured cards stay faithful (tier A).
const require = createRequire(import.meta.url);
const { readChart, describeChart } = require("../../../server/pptx-chart.cjs");
const { slideLayout, layoutText } = require("../../../server/pptx-layout.cjs");
const { buildSlidePrompt, slideSummary } = require("../../../server/rich-deck.cjs");

const pt = (i: number, v: string) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`;
const dpt = (i: number, fill: string) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr>${fill}<a:ln w="19050"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></c:spPr></c:dPt>`;
const DOUGHNUT = `<c:chartSpace><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:doughnutChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:strCache>${pt(0, "Colonne1")}</c:strCache></c:strRef></c:tx>
${dpt(0, '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>')}${dpt(1, '<a:solidFill><a:srgbClr val="00D5D0"/></a:solidFill>')}
<c:dLbls><c:showVal val="0"/><c:showPercent val="1"/></c:dLbls>
<c:cat><c:strRef><c:strCache>${pt(0, "North America")}${pt(1, "UK &amp; Ireland")}</c:strCache></c:strRef></c:cat>
<c:val><c:numRef><c:numCache><c:formatCode>General</c:formatCode>${pt(0, "70")}${pt(1, "30")}</c:numCache></c:numRef></c:val></c:ser><c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart></c:plotArea></c:chart></c:chartSpace>`;
const scheme = { accent1: "#0058AB", lt1: "#FFFFFF" };

test("a doughnut chart is read with its values, labels, colours, hole and slice gap", () => {
  const c = readChart(DOUGHNUT, scheme);
  assert.equal(c.type, "doughnut");
  assert.equal(c.hole, 50);
  assert.equal(c.gap, "#FFFFFF");
  assert.equal(c.shownPercent, true);
  assert.equal(c.legend, false);
  assert.deepEqual(c.series[0].points, [
    { label: "North America", value: 70, colour: "#0058AB" },
    { label: "UK & Ireland", value: 30, colour: "#00D5D0" },
  ]);
  const line = describeChart(c);
  assert.match(line, /^doughnut chart \(hole 50%/);
  assert.match(line, /North America = 70 #0058AB; UK & Ireland = 30 #00D5D0/);
  assert.doesNotMatch(line, /Colonne1/, "a single series is not named");
});

test("a part without a chart, or without values, is not a chart", () => {
  assert.equal(readChart("<c:chartSpace/>", scheme), null);
  assert.equal(readChart(DOUGHNUT.replace(/<c:val>[\s\S]*<\/c:val>/, ""), scheme), null);
});

test("a bar chart with several series names them and their colours", () => {
  const ser = (name: string, col: string, vals: string[]) => `<c:ser><c:tx><c:strRef><c:strCache>${pt(0, name)}</c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${col}"/></a:solidFill></c:spPr><c:cat><c:strCache>${pt(0, "2024")}${pt(1, "2025")}</c:strCache></c:cat><c:val><c:numCache>${vals.map((v, i) => pt(i, v)).join("")}</c:numCache></c:val></c:ser>`;
  const xml = `<c:chartSpace><c:chart><c:plotArea><c:barChart><c:barDir val="col"/>${ser("Sales", "112233", ["1", "2"])}${ser("Costs", "445566", ["3", "4"])}</c:barChart></c:plotArea><c:legend/></c:chart></c:chartSpace>`;
  const line = describeChart(readChart(xml, scheme));
  assert.match(line, /^column chart/);
  assert.match(line, /series "Sales" #112233: 2024 = 1 #112233; 2025 = 2 #112233 \| series "Costs" #445566/);
});

test("the slide layout lists a chart frame by its relationship; the LAYOUT line carries the data", () => {
  const slide = `<p:sld><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Chart 4"/></p:nvGraphicFramePr><p:xfrm><a:off x="1219200" y="685800"/><a:ext cx="3048000" cy="3429000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId3"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`;
  const items = slideLayout(slide, { cx: 12192000, cy: 6858000 }, scheme);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "chart");
  assert.equal(items[0].chartRel, "rId3");
  assert.deepEqual([items[0].x, items[0].y, items[0].w, items[0].h], [10, 10, 25, 50]);
  const text = layoutText([{ ...items[0], chart: readChart(DOUGHNUT, scheme) }]);
  assert.match(text, /- \[x10 y10 w25 h50\] doughnut chart .* — DATA \(in the original's order\): North America = 70/);
  assert.match(layoutText(items), /chart \(its data could not be read\)/);
  assert.equal(slideSummary(items).charts, 1);
});

test("tier: a chart or coloured cards keep the original's look; a table still is a redesign", () => {
  const base = { words: 200, blocks: 40, columns: 6, pictures: 12, smallPictures: 12, table: false };
  assert.equal(slideTier(base).tier, "B");
  assert.equal(slideTier({ ...base, charts: 3 }).tier, "A");
  assert.equal(slideTier({ ...base, charts: 1, table: true }).tier, "A");
  assert.equal(slideTier({ ...base, cards: TIER_RULES.cards }).tier, "A");
  assert.equal(slideTier({ ...base, cards: TIER_RULES.cards - 1 }).tier, "B");
  assert.equal(slideTier({ ...base, cards: 8, table: true }).tier, "B");
});

test("tier: filled boxes holding text are counted as cards", () => {
  const card = (x: number, y: number) => ({ kind: "shape", x, y, w: 20, h: 30, fill: "#0070C0", text: [{ text: "Capgemini Invent is the Group's digital innovation brand" }] });
  const s = slideSummary([card(5, 24), card(27, 24), card(53, 24), card(73, 24), { kind: "shape", x: 5, y: 7, w: 90, h: 7, text: [{ text: "Title of the slide here" }] }]);
  assert.equal(s.cards, 4);
  assert.equal(slideTier(s).tier, "A");
});

test("prompt: a slide with a chart gets the chart rule, in both tiers; others do not", () => {
  const content = `LAYOUT OF THE ORIGINAL SLIDE (…):\n- [x10 y10 w25 h50] ${describeChart(readChart(DOUGHNUT, scheme))}`;
  const base = { deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", content }, style: "STYLE", guide: "GUIDE", extra: "", figures: [], fromPptx: true, keepLook: true };
  for (const tier of ["A", "B"]) {
    const p = buildSlidePrompt({ ...base, tier });
    assert.match(p, /CHARTS OF THE ORIGINAL/);
    assert.match(p, /stroke-dashoffset/);
  }
  assert.doesNotMatch(buildSlidePrompt({ ...base, slide: { title: "One", content: "- text" }, tier: "A" }), /CHARTS OF THE ORIGINAL/);
  assert.match(buildSlidePrompt({ ...base, tier: "A" }), /full bleed/);
});

test("drawn artwork: one LAYOUT entry, and the prompt says what to do with it", () => {
  const text = layoutText([{ kind: "artwork", x: 25, y: 62.8, w: 10.2, h: 2.9, text: [] }]);
  assert.match(text, /- \[x25 y63 w10 h3\] DRAWN ARTWORK/);
  const base = { deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", content: text }, style: "S", guide: "G", extra: "", fromPptx: true, keepLook: true };
  assert.match(buildSlidePrompt({ ...base, tier: "A", figures: [] }), /leave each DRAWN ARTWORK area of the LAYOUT EMPTY/);
  assert.match(buildSlidePrompt({ ...base, tier: "B", figures: [] }), /leave them out/);
  const art = [{ id: "x", name: "artwork-1-1.png", share: 0.01, artwork: true, mediaType: "image/png", data: "iVBOR" }];
  assert.match(buildSlidePrompt({ ...base, tier: "A", figures: art }), /each DRAWN ARTWORK area of the LAYOUT is one of the attached artwork figures/);
  assert.doesNotMatch(buildSlidePrompt({ ...base, slide: { title: "One", content: "- t" }, tier: "A", figures: [] }), /DRAWN ARTWORK:/);
});
