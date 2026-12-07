import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { makePptx, tinyPng, layoutFixture, LAYOUT_SHAPES } from "./helpers/template-fixtures.ts";

const { TITLE_PH, BAR } = LAYOUT_SHAPES;

// 012-template-layouts, US2: a template's layout library, read from its PowerPoint (pure parts).
const require = createRequire(import.meta.url);
const L = require("../../../server/templates/layouts.cjs");
const AdmZip = require("adm-zip");

test("candidates: one per example slide plus one per unused layout, with areas, theme and an arrangement", () => {
  const r = L.candidates(layoutFixture());
  assert.equal(r.slideCount, 5);
  assert.equal(r.layoutCount, 3);
  const refs = r.entries.map((c: any) => c.from);
  assert.deepEqual(refs, [{ slide: 1 }, { slide: 2 }, { slide: 3 }, { slide: 4 }, { slide: 5 }, { layout: "Divider Photo (Bright theme)" }]);
  const [s1, s2, s3, s4, , divider] = r.entries;
  assert.equal(s1.theme, "Bright");
  assert.equal(s4.theme, "Dark");
  assert.equal(s1.layoutName, "Title Only (Bright theme)");
  assert.ok(s1.areas.some((a: any) => a.kind === "title") && s1.areas.some((a: any) => a.kind === "text"));
  assert.ok(s1.areas.some((a: any) => a.kind === "decoration"), "the layout's accent bar is a decoration");
  const fig = s2.areas.find((a: any) => a.kind === "figure");
  assert.ok(fig, "the chart is a figure area");
  assert.equal(s2.chart, "doughnut", "its kind, never its data");
  assert.ok(s3.areas.filter((a: any) => a.kind === "text").length >= 2, "the instruction box is text");
  assert.ok(divider.areas.some((a: any) => a.kind === "picture") && divider.areas.some((a: any) => a.kind === "title"));
  for (const a of s1.areas) for (const k of ["x", "y", "w", "h"]) assert.ok(a[k] >= 0 && a[k] <= 100, `${k} in %`);
  for (const c of r.entries) {
    assert.ok(c.arrangement.length > 0 && c.arrangement.length <= 2000);
    assert.doesNotMatch(c.arrangement, /SAMPLE-SECRET|SAMPLE-REGION|Market review|Please note|Click to edit/, "no example text in the arrangement");
  }
  // The example's text is kept on the candidate for the AI proposal only (server side).
  assert.match(s3.sample, /Please note/);
  assert.ok(s3.sample.length <= 120);
});

test("candidates: hidden shapes and hidden groups (an alignment grid, a stamp) are not decorations", () => {
  const rect = (id: number, x: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Rectangle ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="500000"/><a:ext cx="900000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr></p:sp>`;
  const grid = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="50" name="Grid" hidden="1"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${rect(51, 0)}${rect(52, 1000000)}${rect(53, 2000000)}</p:grpSp>`;
  const stamp = rect(60, 5000000).replace('name="Rectangle 60"', 'name="SEC1" hidden="1"');
  const buf = makePptx({ layouts: [{ name: "Plain", shapes: `${TITLE_PH}${BAR}${grid}${stamp}` }], slides: [["One"]] });
  const [s1] = L.candidates(buf).entries;
  const deco = s1.areas.filter((a: any) => a.kind === "decoration");
  assert.equal(deco.length, 1, "only the visible accent bar");
});

test("candidates: a file with layouts and no example slides gives one entry per layout", () => {
  const zip = new AdmZip(layoutFixture());
  const pres = zip.readAsText("ppt/presentation.xml").replace(/<p:sldIdLst>[\s\S]*<\/p:sldIdLst>/, "<p:sldIdLst/>");
  zip.updateFile("ppt/presentation.xml", Buffer.from(pres));
  for (const e of zip.getEntries().filter((e: any) => /^ppt\/slides\//.test(e.entryName))) zip.deleteFile(e.entryName);
  const r = L.candidates(zip.toBuffer());
  assert.equal(r.slideCount, 0);
  assert.deepEqual(r.entries.map((c: any) => c.from), [{ layout: "Title Only (Bright theme)" }, { layout: "Title Only (Dark theme)" }, { layout: "Divider Photo (Bright theme)" }]);
});

test("near-identical entries are merged; theme variants stay apart; at most 60, example slides first", () => {
  const r = L.candidates(layoutFixture());
  const merged = L.mergeNearIdentical(r.entries);
  assert.deepEqual(merged.map((c: any) => c.from), [{ slide: 1 }, { slide: 2 }, { slide: 3 }, { slide: 4 }, { layout: "Divider Photo (Bright theme)" }], "slide 5 has slide 1's arrangement");
  assert.equal(merged[0].merged, 1);
  // Slide 4 (Dark) has the same areas as slide 1 but another layout: kept apart.
  assert.ok(merged.some((c: any) => c.theme === "Dark"));
  const many = Array.from({ length: 70 }, (_, i) => ({ ...merged[0], from: i < 50 ? { slide: i + 1 } : { layout: `L${i}` }, key: `k${i}` }));
  const capped = L.capEntries(many);
  assert.equal(capped.entries.length, 60);
  assert.equal(capped.leftOut, 10);
  assert.ok(capped.entries.slice(0, 50).every((c: any) => "slide" in c.from), "example slides first");
});

test("validateLayouts: names, kinds, ids and order; layoutsWarning: an opening and a content layout", () => {
  const entry = (id: string, name: string, kinds: string[], visible = true) => ({ id, name, purpose: "", kinds, visible, from: { slide: 1 }, areas: [], arrangement: "x", preview: {} });
  const current = { entries: [entry("La", "Cover", ["opening"]), entry("Lb", "Text", ["text"]), entry("Lc", "End", ["closing"])] };
  const ok = L.validateLayouts([{ id: "Lc", name: "End slide", purpose: "Thanks", kinds: ["closing"], visible: true }, { id: "La", name: "Cover", kinds: ["opening"], visible: true }, { id: "Lb", name: "Text", kinds: ["text"], visible: false }], current);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.library.entries.map((e: any) => e.id), ["Lc", "La", "Lb"], "the admin's order");
  assert.equal(ok.library.entries[0].name, "End slide");
  assert.equal(ok.library.entries[0].arrangement, "x", "fields the admin cannot edit are kept");
  const bad = (list: any[]) => L.validateLayouts(list, current);
  const all = (patch: any = {}) => current.entries.map((e) => ({ id: e.id, name: e.name, kinds: e.kinds, visible: true, ...(patch[e.id] || {}) }));
  assert.deepEqual(bad(all({ Lb: { name: "Cover" } })), { ok: false, field: "name" }, "duplicate (case-insensitive)");
  assert.deepEqual(bad(all({ Lb: { name: "" } })), { ok: false, field: "name" });
  assert.deepEqual(bad(all({ Lb: { name: "x".repeat(61) } })), { ok: false, field: "name" });
  assert.deepEqual(bad(all({ Lb: { purpose: "x".repeat(301) } })), { ok: false, field: "purpose" });
  assert.deepEqual(bad(all({ Lb: { kinds: ["poem"] } })), { ok: false, field: "kinds" });
  assert.deepEqual(bad(all().slice(0, 2)), { ok: false, field: "ids" }, "a missing entry");
  assert.deepEqual(bad([...all(), { id: "Lz", name: "New", kinds: [], visible: true }]), { ok: false, field: "ids" }, "an unknown entry");
  assert.deepEqual(L.layoutsWarning(current.entries), []);
  assert.deepEqual(L.layoutsWarning(current.entries.map((e) => (e.id === "La" ? { ...e, visible: false } : e))), ["opening"]);
  assert.deepEqual(L.layoutsWarning(current.entries.map((e) => (e.id === "Lb" ? { ...e, visible: false } : e))), ["content"]);
  assert.deepEqual(L.layoutsWarning([]), ["opening", "content"]);
});

test("plainCopy: no example text anywhere, slide photos stood in, layout pictures and charts handled", () => {
  const buf = makePptx({
    layouts: [{ name: "Deco", shapes: TITLE_PH, picture: tinyPng("#336699", 8, 8) }],
    slides: [["SAMPLE-SECRET title", "SAMPLE-SECRET body"], ["Chart slide"]],
    slidePictures: [{ slide: 1, picture: tinyPng("#ff0000", 4, 4), cx: 3000000, cy: 2000000 }],
    slideCharts: [2],
  });
  const plain = new AdmZip(L.plainCopy(buf));
  const xmls = plain.getEntries().filter((e: any) => /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(e.entryName)).map((e: any) => plain.readAsText(e.entryName));
  for (const x of xmls) assert.doesNotMatch(x, /<a:t>[^<]+<\/a:t>/, "every text run is empty");
  assert.equal(xmls.join("").includes("SAMPLE-SECRET"), false);
  const slide1Rels = plain.readAsText("ppt/slides/_rels/slide1.xml.rels");
  assert.match(slide1Rels, /media\/ipx-standin\.png/, "the slide photo points to the stand-in");
  assert.ok(plain.getEntry("ppt/media/ipx-standin.png"));
  assert.ok(plain.getEntry("ppt/media/deco1.png"), "the layout's decorative picture is kept");
  assert.match(plain.readAsText("ppt/slideLayouts/_rels/slideLayout1.xml.rels"), /deco1\.png/);
  // The chart keeps its shape (the arrangement the AI follows) but loses its sample labels.
  assert.match(plain.readAsText("ppt/slides/slide2.xml"), /<c:chart\b/, "the chart frame is kept");
  const chart = plain.readAsText("ppt/charts/chart2.xml");
  assert.doesNotMatch(chart, /SAMPLE-REGION/, "no category or series names");
  assert.match(chart, /<c:numCache>/, "its values (the slices' sizes) are kept");
  assert.equal(plain.getEntries().filter((e: any) => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName)).length, 2, "same slides");
});

test("derivedDeck: one empty slide per unused layout, appended and listed", () => {
  const buf = layoutFixture();
  const r = L.derivedDeck(buf, ["Divider Photo (Bright theme)"]);
  const z = new AdmZip(r.buffer);
  const pres = z.readAsText("ppt/presentation.xml");
  assert.equal((pres.match(/<p:sldId\b/g) || []).length, 6);
  assert.deepEqual(r.pages, { "slide:1": 1, "slide:2": 2, "slide:3": 3, "slide:4": 4, "slide:5": 5, "layout:Divider Photo (Bright theme)": 6 });
  const added = z.readAsText("ppt/slides/slide6.xml");
  assert.match(added, /<p:spTree>/);
  assert.match(z.readAsText("ppt/slides/_rels/slide6.xml.rels"), /slideLayout3\.xml/);
  assert.match(z.readAsText("[Content_Types].xml"), /\/ppt\/slides\/slide6\.xml/);
  // Still readable by the slide reader.
  assert.equal(L.candidates(r.buffer).slideCount, 6);
});

test("proposeEntries: the AI's names, purposes, kinds and hiding; the file's names without it", async () => {
  const cands = L.mergeNearIdentical(L.candidates(layoutFixture()).entries);
  const prompts: string[] = [];
  const answer = JSON.stringify(cands.map((c: any, i: number) => ({ ref: c.ref, name: i === 2 ? "Guidance page" : `Layout ${i + 1}`, purpose: `Purpose ${i + 1}`, kinds: i === 0 ? ["opening", "poem"] : ["text"], hide: i === 2, reason: i === 2 ? "instructions for the template's users" : "" })));
  const out = await L.proposeEntries(cands, async (p: string) => { prompts.push(p); return answer; });
  assert.equal(out[0].name, "Layout 1");
  assert.deepEqual(out[0].kinds, ["opening"], "unknown kinds dropped");
  assert.equal(out[2].visible, false);
  assert.equal(out[2].hiddenReason, "instructions for the template's users");
  assert.ok(out.every((e: any) => /^L[0-9a-f]{8}$/.test(e.id)), "ids");
  assert.equal(new Set(out.map((e: any) => e.id)).size, out.length);
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes("Please note"), "the example's text helps tell guidance pages");
  assert.doesNotMatch(prompts[0], /SAMPLE-SECRET first body line[^"]{80,}/, "at most 120 characters of it");
  // Without the AI (or with a bad answer): the file's names, everything visible.
  for (const runText of [async () => { throw new Error("down"); }, async () => "not json"]) {
    const plain = await L.proposeEntries(cands, runText);
    assert.equal(plain[0].name, "Title Only (Bright theme) – slide 1");
    assert.equal(plain.at(-1).name, "Divider Photo (Bright theme)");
    assert.ok(plain.every((e: any) => e.visible && e.purpose === ""));
  }
  // Names stay unique even when the AI repeats one.
  const dup = await L.proposeEntries(cands, async () => JSON.stringify(cands.map((c: any) => ({ ref: c.ref, name: "Same", purpose: "", kinds: [] }))));
  assert.equal(new Set(dup.map((e: any) => e.name.toLowerCase())).size, dup.length);
});

test("012 review fix B: copies of a layout differing only off the slide (\"… cut sec\") merge; off-slide notes are not areas", async () => {
  const { makePptx, LAYOUT_SHAPES } = await import("./helpers/template-fixtures.ts");
  const { TITLE_PH, PIC_PH } = LAYOUT_SHAPES;
  // A note box placed to the right of the slide (x 12.5M EMU > 12.192M slide width), as BU Germany does.
  const OFF_NOTE = `<p:sp><p:nvSpPr><p:cNvPr id="31" name="Usage note"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="12500000" y="0"/><a:ext cx="2900000" cy="3200000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="FFE699"/></a:solidFill></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Use only approved photos</a:t></a:r></a:p></p:txBody></p:sp>`;
  const pptx = makePptx({
    title: "Twins",
    layouts: [
      { name: "Divider Photo 1", shapes: `${TITLE_PH}${PIC_PH}` },
      { name: "Divider Photo 1 cut sec", shapes: `${TITLE_PH}${PIC_PH}` },
    ],
    slides: [["Chapter one"], ["Chapter two"]],
    slideLayouts: [1, 2],
    slideShapes: { 1: OFF_NOTE },
  });
  const r = L.candidates(pptx);
  const first = r.entries.find((c: any) => c.from.slide === 1);
  assert.ok(first.areas.every((a: any) => a.x < 100 && a.y < 100 && a.x + a.w > 0 && a.y + a.h > 0), JSON.stringify(first.areas));
  assert.doesNotMatch(first.arrangement, /x100|x10[0-9]/, "the arrangement names no off-slide area");
  const merged = L.mergeNearIdentical(r.entries.filter((c: any) => "slide" in c.from));
  assert.equal(merged.length, 1, "the two copies are one layout");
  assert.equal(merged[0].merged, 1);
});
