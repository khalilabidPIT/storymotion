import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { slideTimingXml } = require("../../../server/pptx-export.cjs");

// As collectEntrances reports them: shell reveals (rise / slide-in / zoom / fade)
// and an SVG stroke that draws downwards — deliberately out of time order.
const effects = [
  { spid: "3", delay: 120, duration: 800, fade: true, wipe: null, dx: 0, dy: 24, scale: 1 },
  { spid: "7", delay: 1050, duration: 700, fade: false, wipe: "down", dx: 0, dy: 0, scale: 1 },
  { spid: "4", delay: 230, duration: 800, fade: true, wipe: null, dx: -36, dy: 0, scale: 1 },
  { spid: "5", delay: 340, duration: 800, fade: true, wipe: null, dx: 0, dy: 0, scale: 0.92 },
  { spid: "6", delay: 450, duration: 600, fade: true, wipe: null, dx: 0, dy: 0, scale: 1 },
];

test("pptx timing: tags balance and node ids are unique and ordered", () => {
  const xml: string = slideTimingXml(effects);
  const stack: string[] = [];
  for (const [, close, name, self] of xml.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (self) continue;
    if (close) assert.equal(stack.pop(), name);
    else stack.push(name);
  }
  assert.deepEqual(stack, []);
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, ids.map((_, i) => i + 1)); // unique, in document order
});

test("pptx timing: every layer enters automatically, in time order, with its CSS delay", () => {
  const xml: string = slideTimingXml(effects);
  // one auto-starting group: begins with the main sequence, not on click
  assert.match(xml, /<p:cond evt="onBegin" delay="0"><p:tn val="2"\/><\/p:cond>/);
  const pars = [...xml.matchAll(/nodeType="(afterEffect|withEffect)">\s*<p:stCondLst><p:cond delay="(\d+)"/g)];
  assert.deepEqual(pars.map((m) => [m[1], m[2]]), [
    ["afterEffect", "120"], ["withEffect", "230"], ["withEffect", "340"], ["withEffect", "450"], ["withEffect", "1050"],
  ]);
  for (const { spid } of effects) assert.match(xml, new RegExp(`<p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility`));
});

test("pptx timing: entrances map to the HTML's offsets, scale and stroke draw", () => {
  const one = (e: Record<string, unknown>): string =>
    slideTimingXml([{ spid: "9", delay: 0, duration: 800, fade: true, wipe: null, dx: 0, dy: 0, scale: 1, ...e }]);
  assert.match(one({ dy: 24 }), /<p:attrName>ppt_y<\/p:attrName>[\s\S]*val="#ppt_y\+0\.02667"/);
  assert.match(one({ dx: -36 }), /val="#ppt_x-0\.02250"/);
  assert.match(one({ scale: 0.85 }), /val="#ppt_w\*0\.85"[\s\S]*val="#ppt_h\*0\.85"/);
  assert.doesNotMatch(one({}), /<p:anim /);
  assert.match(one({}), /presetID="10"/);
  // a stroke drawing left→right wipes in from the left, without a fade
  const drawn = one({ fade: false, wipe: "right" });
  assert.match(drawn, /presetID="22" presetClass="entr" presetSubtype="8"/);
  assert.match(drawn, /filter="wipe\(left\)"/);
  assert.doesNotMatch(drawn, /filter="fade"/);
  assert.match(one({ fade: false, wipe: "down" }), /presetSubtype="1"[\s\S]*filter="wipe\(up\)"/);
});

test("a StoryMotion .pptx carries its deck for Continue editing; other .pptx files carry none", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { embedDeck, readEmbeddedDeck } = require("../../../server/pptx-export.cjs");
  const PptxGenJS = require("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.addSlide().addText("Hello", { x: 1, y: 1, w: 3, h: 1 });
  const plain: Buffer = await pptx.write({ outputType: "nodebuffer" });
  assert.equal(readEmbeddedDeck(plain), null);
  const deckHtml = '<!doctype html><script type="application/json" id="ipx-data">{"slides":[]}</script>';
  const withDeck: Buffer = embedDeck(plain, deckHtml);
  assert.equal(readEmbeddedDeck(withDeck), deckHtml);
  const AdmZip = require("adm-zip");
  const zip = new AdmZip(withDeck);
  assert.match(zip.readAsText("[Content_Types].xml"), /Extension="html" ContentType="text\/html"/);
  assert.match(zip.readAsText("_rels/.rels"), /storymotion\.app\/relationships\/deck/);
  assert.throws(() => readEmbeddedDeck(Buffer.from("not a zip")), /not a readable \.pptx/);
});

test("the finished slide enters after everything else, so a slideshow does not show it early", () => {
  const { slideSteps } = require("../../../server/pptx-export.cjs");
  const steps = slideSteps({
    layers: [{ delay: 100, duration: 500 }],
    segments: [{ enter: { delay: 1000, duration: 200 }, moves: [], exit: { delay: 4000, duration: 150 } }],
    final: Buffer.from("x"),
  }, ["1", "2", "3", "4"]);
  const last = steps[steps.length - 1];
  assert.equal(last.spid, "4");
  assert.equal(last.delay, 4150);
  assert.equal(last.type, undefined); // an entrance: hidden in a slideshow until then
  const plain = slideSteps({ layers: [{ delay: 0, duration: 100 }], segments: [] }, ["1", "2"]);
  assert.equal(plain.length, 1);
});

// --- 008-editable-pptx (T013): several shapes per entrance layer (picture + text boxes) ---

test("editable steps: every shape of a layer gets the layer's effect, delay and duration", () => {
  const { editableSteps } = require("../../../server/pptx-export.cjs");
  const steps = editableSteps({
    layers: [
      { delay: 120, duration: 800, fade: true, wipe: null, dx: 0, dy: 24, scale: 1, ids: ["5", "1001", "1002"] },
      { delay: 230, duration: 800, fade: true, wipe: null, dx: 0, dy: 0, scale: 1, ids: ["1003"] }, // a text-only layer
      { delay: 340, duration: 800, fade: true, wipe: null, dx: 0, dy: 0, scale: 1, ids: [] }, // nothing left to show
    ],
    segments: [],
    finalId: null,
  });
  assert.deepEqual(steps.map((s: any) => [s.spid, s.delay, s.duration, s.dy]), [
    ["5", 120, 800, 24], ["1001", 120, 800, 24], ["1002", 120, 800, 24], ["1003", 230, 800, 0],
  ]);
  const xml: string = slideTimingXml(steps);
  const pars = [...xml.matchAll(/nodeType="(afterEffect|withEffect)">\s*<p:stCondLst><p:cond delay="(\d+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(pars, [["afterEffect", "120"], ["withEffect", "120"], ["withEffect", "120"], ["withEffect", "230"]]);
  for (const id of ["5", "1001", "1002", "1003"]) assert.match(xml, new RegExp(`<p:spTgt spid="${id}"/>`));
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, ids.map((_, i) => i + 1));
});

test("editable steps: demo segments and the finished picture keep their order after the layers", () => {
  const { editableSteps } = require("../../../server/pptx-export.cjs");
  const steps = editableSteps({
    layers: [{ delay: 100, duration: 500, fade: true, wipe: null, dx: 0, dy: 0, scale: 1, ids: ["2", "1000"] }],
    segments: [{ id: "3", enter: { delay: 1000, duration: 200, fade: true, wipe: null, dx: 0, dy: 0 }, moves: [{ delay: 1500, duration: 300, fromX: 0, fromY: 0, toX: 10, toY: 0 }], exit: { delay: 4000, duration: 150 } }],
    finalId: "4",
  });
  assert.deepEqual(steps.map((s: any) => [s.spid, s.type ?? "entr"]), [["2", "entr"], ["1000", "entr"], ["3", "entr"], ["3", "path"], ["3", "exit"], ["4", "entr"]]);
  assert.equal(steps[steps.length - 1].delay, 4150);
});

test("videos: one the slide plays starts automatically, loops and stays muted; ids stay unique", () => {
  const xml: string = slideTimingXml(
    [{ spid: "3", delay: 0, duration: 800, fade: true, wipe: null, dx: 0, dy: 0, scale: 1 }, { type: "play", spid: "7", delay: 0, duration: 1 }],
    [{ spid: "7", loop: true, muted: true }, { spid: "8", loop: false, muted: false }],
  );
  assert.match(xml, /presetClass="mediacall"[\s\S]*?<p:cmd type="call" cmd="playFrom\(0\.0\)">[\s\S]*?<p:spTgt spid="7"\/>/);
  assert.match(xml, /<p:video><p:cMediaNode vol="80000" mute="1"><p:cTn id="\d+" repeatCount="indefinite" fill="hold" display="0">[\s\S]*?<p:spTgt spid="7"\/><\/p:tgtEl><\/p:cMediaNode><\/p:video>/);
  assert.match(xml, /<p:video><p:cMediaNode vol="80000"><p:cTn id="\d+" fill="hold" display="0">[\s\S]*?<p:spTgt spid="8"\/>/);
  assert.ok(xml.indexOf("<p:video>") > xml.indexOf("</p:seq>"), "media nodes follow the main sequence");
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

// --- 007-keep-original-slides (T038): a kept slide exports as one full-slide picture ---

import { buildDeckHtml } from "../rich/shell.ts";
import { tinyPng } from "./helpers/template-fixtures.ts";

let exportBrowser: string | null = null;
try {
  exportBrowser = require("../../../server/pptx-export.cjs").findBrowser();
} catch {
  exportBrowser = null;
}

test("a kept slide becomes one full-slide picture with no layers; the embedded deck keeps `original`", { skip: exportBrowser ? false : "no Chromium-based browser installed" }, async () => {
  const { exportPptx, readEmbeddedDeck } = require("../../../server/pptx-export.cjs");
  const AdmZip = require("adm-zip");
  const html = buildDeckHtml({
    title: "Kept export",
    templateId: "executive",
    slides: [
      { id: "s1", title: "Built", status: "ready", html: `<h1 class="ipx-title">Built slide</h1><p>Points</p>` },
      {
        id: "o-0a1b2c3d-2", title: "Slide 2", status: "ready", original: { fileName: "deck.pdf", n: 2, label: 2 },
        html: `<img class="ipx-original-img" data-ipx-asset="orig-0a1b2c3d-2" alt="Original slide 2 of deck.pdf">`,
      },
    ],
    assets: { "orig-0a1b2c3d-2": `data:image/png;base64,${tinyPng("#c0392b", 32, 18).toString("base64")}` },
  } as any);
  const { file } = await exportPptx({ html, title: "Kept export", mode: "pixel" });
  const zip = new AdmZip(file);
  const kept = zip.readAsText("ppt/slides/slide2.xml");
  assert.equal((kept.match(/<p:pic>/g) || []).length, 1, "only the background picture");
  assert.match(kept, /name="Background"/);
  assert.doesNotMatch(kept, /Reveal|Demo|Finished slide/);
  assert.doesNotMatch(kept, /presetClass="entr"/);
  const embedded: string = readEmbeddedDeck(file);
  assert.match(embedded, /"original":\{"fileName":"deck.pdf","n":2,"label":2\}/);
});
