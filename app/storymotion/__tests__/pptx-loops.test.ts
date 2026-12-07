import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { slideTimingXml, editableSteps, collectEntrances, findBrowser } = require("../../../server/pptx-export.cjs");

const loop = (extra: Record<string, unknown> = {}) => ({ period: 4000, alternate: false, path: null, spin: 0, swing: 0, swingAt: 0, scale: 1, scaleAt: 0, opacity: null, at: 900, ...extra });

const balanced = (xml: string) => {
  const stack: string[] = [];
  for (const [, close, name, self] of xml.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (self) continue;
    if (close) assert.equal(stack.pop(), name);
    else stack.push(name);
  }
  assert.deepEqual(stack, []);
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, ids.map((_, i) => i + 1), "ids unique, in document order");
};

test("loops: endless HTML animations become effects that repeat until the end of the slide", () => {
  const xml: string = slideTimingXml([
    { spid: "5", delay: 0, duration: 600, fade: true, wipe: null, dx: 0, dy: 0, scale: 1 },
    { type: "loop", spid: "5", delay: 600, duration: 4000, loop: loop({ path: [{ x: 0, y: 0 }, { x: 0, y: -9 }, { x: 0, y: 0 }], alternate: true }) },
    { type: "loop", spid: "6", delay: 0, duration: 8000, loop: loop({ period: 8000, spin: 360 }) },
    { type: "loop", spid: "7", delay: 0, duration: 2000, loop: loop({ period: 2000, scale: 1.2, scaleAt: 0.5 }) },
    { type: "loop", spid: "8", delay: 0, duration: 3000, loop: loop({ period: 3000, opacity: [1, 0.3, 1] }) },
    { type: "loop", spid: "9", delay: 0, duration: 1200, loop: loop({ period: 1200, spin: 22.9 }) },
    { type: "loop", spid: "10", delay: 0, duration: 6000, loop: loop({ period: 6000, scale: 1.2, scaleAt: 0.08, scales: [1, 1.2, 1, 1, 1] }) },
  ]);
  balanced(xml);
  assert.equal((xml.match(/repeatCount="indefinite"/g) || []).length, 6);
  // A float that goes and comes back (alternate): a motion path through the samples, auto-reversed.
  assert.match(xml, /presetClass="path" presetSubtype="0" repeatCount="indefinite" autoRev="1" fill="hold" grpId="1" nodeType="withEffect"><p:stCondLst><p:cond delay="600"\/>/);
  assert.match(xml, /<p:animMotion origin="layout" path="M 0 0 L 0\.00000 -0\.01000 L 0\.00000 0\.00000 E"/);
  // A full turn: Spin by 360°, once per cycle.
  assert.match(xml, /presetID="8" presetClass="emph"[\s\S]*?<p:animRot by="21600000"><p:cBhvr><p:cTn id="\d+" dur="8000" fill="hold"\/>/);
  // A pulse reaching its size mid-cycle: half the cycle out, auto-reversed back.
  assert.match(xml, /<p:animScale><p:cBhvr><p:cTn id="\d+" dur="1000" autoRev="1" fill="hold"\/><p:tgtEl><p:spTgt spid="7"\/><\/p:tgtEl><\/p:cBhvr><p:by x="120000" y="120000"\/><\/p:animScale>/);
  // A fade in and out: transparency through the sampled values.
  assert.match(xml, /<p:attrName>style\.opacity<\/p:attrName><\/p:attrNameLst><\/p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:fltVal val="1\.000"\/><\/p:val><\/p:tav><p:tav tm="50000"><p:val><p:fltVal val="0\.300"\/>/);
  // A quick peak then a rest (sampled sizes): width and height through the samples, not a symmetric pulse.
  assert.match(xml, /<p:spTgt spid="10"\/><\/p:tgtEl><p:attrNameLst><p:attrName>ppt_w<\/p:attrName><\/p:attrNameLst><\/p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="#ppt_w\*1\.0000"\/><\/p:val><\/p:tav><p:tav tm="25000"><p:val><p:strVal val="#ppt_w\*1\.2000"\/>/);
  assert.match(xml, /<p:attrName>ppt_h<\/p:attrName>[\s\S]*?<p:tav tm="100000"><p:val><p:strVal val="#ppt_h\*1\.0000"\/>/);
  // Dashes flowing round a ring: a partial turn per cycle.
  assert.match(xml, /<p:animRot by="1374000"><p:cBhvr><p:cTn id="\d+" dur="1200" fill="hold"\/><p:tgtEl><p:spTgt spid="9"\/>/);
});

test("loops: a layer that is only there for its loop has no entrance; a loop starts when it is in", () => {
  const steps = editableSteps({
    layers: [
      { delay: 200, duration: 700, fade: true, wipe: null, dx: 0, dy: 0, scale: 1, ids: ["11"], loop: loop({ at: 900 }) },
      { delay: 0, duration: 0, fade: false, wipe: null, dx: 0, dy: 0, scale: 1, still: true, ids: ["12", "13"], loop: loop({ at: 0, spin: 360 }) },
    ],
  });
  assert.deepEqual(steps.map((s: any) => [s.type ?? "entr", s.spid, s.delay]), [
    ["entr", "11", 200],
    ["loop", "11", 900],
    ["loop", "12", 0],
    ["loop", "13", 0],
  ]);
});

let browserPath: string | null = null;
try {
  browserPath = findBrowser();
} catch {
  browserPath = null;
}

test("loops: what each endless animation moves is measured in the page", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><style>
      body{margin:0} #ipx-stage{position:relative;width:1600px;height:900px}
      .ipx-slide{position:absolute;inset:0}
      .b{position:absolute;width:40px;height:40px;background:#08f}
      .float{left:100px;top:100px;animation:fl 3s ease-in-out infinite alternate} @keyframes fl{to{transform:translateY(-12px)}}
      .spin{left:300px;top:100px;animation:sp 6s linear infinite} @keyframes sp{to{transform:rotate(360deg)}}
      .pulse{left:500px;top:100px;animation:pu 2s ease-in-out infinite} @keyframes pu{50%{transform:scale(1.3)}}
      .blink{left:700px;top:100px;animation:bl 2s linear infinite} @keyframes bl{50%{opacity:.2}}
      .hue{left:900px;top:100px;animation:hu 2s linear infinite} @keyframes hu{50%{background:#f80}}
      .card{position:absolute;left:100px;top:400px;width:300px;height:100px;overflow:hidden;background:#222}
      .sheen{position:absolute;top:0;left:0;width:60px;height:100px;background:#fff;animation:sh 4s linear infinite} @keyframes sh{to{transform:translateX(400px)}}
      .enter{position:absolute;left:1100px;top:100px;width:40px;height:40px;background:#0a0;animation:in .5s both,fl 2s .5s infinite alternate} @keyframes in{from{opacity:0}}
      .grow{position:absolute;left:100px;top:700px;width:300px;height:8px;background:#0f8;animation:gw 1.5s .4s both} @keyframes gw{from{width:0}}
    </style></head><body><div id="ipx-stage"><section class="ipx-slide is-active">
      <div class="b float"></div><div class="b spin"></div><div class="b pulse"></div><div class="b blink"></div><div class="b hue"></div>
      <div class="card"><div class="sheen"></div></div><div class="enter"></div><div class="grow"></div>
      <svg style="position:absolute;left:1300px;top:100px" width="80" height="80"><circle class="ring" cx="40" cy="40" r="30" fill="none" stroke="#fff" stroke-dasharray="4 8" style="animation:ri 1.2s linear infinite"/></svg>
      <style>@keyframes ri{to{stroke-dashoffset:-24}}</style>
    </section></div></body></html>`);
    const entrances = await page.evaluate(collectEntrances, { max: 80 });
    const tagged = await page.evaluate(() => [...document.querySelectorAll("[data-ipx-layer]")].map((n) => [n.getAttribute("class"), Number(n.getAttribute("data-ipx-layer"))]));
    const byClass = Object.fromEntries(tagged.map(([c, i]: [string, number]) => [c.split(" ").pop(), entrances[i]]));
    assert.deepEqual(Object.keys(byClass).sort(), ["blink", "enter", "float", "grow", "hue", "pulse", "ring", "spin"], "clipped loops are left out");
    assert.equal(byClass.hue.glow, true, "a colour-only loop is a flash over the element");
    // A bar filling from its left edge (its width grows from 0): a wipe from the left, at its own delay.
    assert.deepEqual([byClass.grow.wipe, byClass.grow.fade, byClass.grow.delay, byClass.grow.duration], ["right", false, 400, 1500]);

    const f = byClass.float.loop;
    assert.equal(f.alternate, true);
    assert.equal(f.period, 3000);
    assert.ok(Math.abs(Math.min(...f.path.map((q: any) => q.y)) + 12) < 0.6, "the float rises 12 px");
    assert.equal(byClass.float.still, true);
    assert.equal(byClass.spin.loop.spin, 360);
    assert.ok(Math.abs(byClass.pulse.loop.scale - 1.3) < 0.02 && Math.abs(byClass.pulse.loop.scaleAt - 0.5) < 0.01);
    assert.ok(Math.min(...byClass.blink.loop.opacity) < 0.25);
    assert.ok(Math.abs(byClass.ring.loop.spin - (24 / (2 * Math.PI * 30)) * 360) < 0.5, "dashes round a ring turn it");
    // The entering element keeps its entrance; its loop starts when it is in.
    assert.equal(byClass.enter.still, undefined);
    assert.ok(byClass.enter.fade);
    assert.equal(byClass.enter.loop.at, byClass.enter.delay + byClass.enter.duration);
  } finally {
    await browser.close();
  }
});

test("loops: SMIL animations (their SVG clock paused and set) and sizes that change without a transform", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><style>body{margin:0} #ipx-stage{position:relative;width:1600px;height:900px} .ipx-slide{position:absolute;inset:0}</style></head>
      <body><div id="ipx-stage"><section class="ipx-slide is-active">
      <svg width="600" height="200" style="position:absolute;left:100px;top:100px">
        <path id="p" d="M10,100 L300,100" stroke="#fff"/>
        <circle class="dot" r="5" fill="#fff"><animateMotion dur="3s" repeatCount="indefinite" path="M10,100 L300,100"/></circle>
        <circle class="pulse" cx="400" cy="100" r="5" fill="#0af"><animate attributeName="r" values="5;8;5" dur="2s" repeatCount="indefinite"/></circle>
        <path class="drawn" d="M10,20 L300,20" stroke="#fff" stroke-dasharray="290" stroke-dashoffset="290"><animate attributeName="stroke-dashoffset" to="0" dur="1s" fill="freeze"/></path>
      </svg></section></div></body></html>`);
    const entrances = await page.evaluate(collectEntrances, { max: 80 });
    const tagged = await page.evaluate(() => [...document.querySelectorAll("[data-ipx-layer]")].map((n) => [n.getAttribute("class"), Number(n.getAttribute("data-ipx-layer"))]));
    const byClass = Object.fromEntries(tagged.map(([c, i]: [string, number]) => [c, entrances[i]]));
    assert.deepEqual(Object.keys(byClass).sort(), ["dot", "pulse"]);
    const dot = byClass.dot.loop;
    assert.equal(dot.period, 3000);
    // Sampled from where the SVG clock was set (past the one-time draw), so the path is relative.
    const xs = dot.path.map((q: any) => q.x);
    assert.ok(Math.max(...xs) - Math.min(...xs) > 250, "the dot travels the 290 px path");
    // Radius 5 ↔ 8: a 1.6× pulse, relative to the captured size (8 at the sampling start, so 0.625).
    assert.ok(Math.abs(Math.abs(Math.log(byClass.pulse.loop.scale)) - Math.log(1.6)) < 0.05, `pulse ${byClass.pulse.loop.scale}`);
    // The one-time stroke draw in the same SVG shows its finished state (the clock is past its end).
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".drawn")!).strokeDashoffset), "0px");
  } finally {
    await browser.close();
  }
});

test("demo recording waits through a pause while the slide's script has a timer pending", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const { trackTimers, recordTimeline } = require("../../../server/pptx-timeline.cjs");
  const LIMITS = { graceMs: 2000, quietMs: 2000, maxMs: 12000, sampleMs: 100 };
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    // A fresh page per run: a timer left from one run must not change the next one.
    const run = async (limits: Record<string, number>) => {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html><body><div id="ipx-stage"><section class="ipx-slide is-active"><b id="s">idle</b></section></div>
        <script>window.demo = () => { setTimeout(() => { s.textContent = "step 1"; setTimeout(() => { s.textContent = "step 2"; }, 3000); }, 300); };</script></body></html>`);
      await page.evaluate(trackTimers);
      await page.evaluate(() => (window as any).demo());
      const rec = await page.evaluate(recordTimeline, limits);
      await page.close();
      return Math.max(...Object.values(rec.els || {}).flatMap((e: any) => e.states.map((s: any) => s.t)));
    };
    assert.ok((await run(LIMITS)) < 2500, "without the timer check the 3 s pause ends the recording");
    assert.ok((await run({ ...LIMITS, timerAheadMs: 4000, timerExtraMs: 6000 })) >= 3200, "with it, step 2 is recorded");

    // The export's own page timers (puppeteer-evaluated) are not a demo waiting.
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><body><div id="ipx-stage"><section class="ipx-slide is-active"><b>still</b></section></div></body></html>`);
    await page.evaluate(trackTimers);
    await page.evaluate(() => { setTimeout(() => {}, 3000); });
    const t0 = Date.now();
    const rec = await page.evaluate(recordTimeline, { ...LIMITS, timerAheadMs: 4000, timerExtraMs: 6000 });
    assert.equal(rec.scripted, false);
    assert.ok(Date.now() - t0 < 3500, "a still slide ends after the 2 s grace");
  } finally {
    await browser.close();
  }
});

test("a colour that changes once (a step turning green) becomes a crossfade from its starting paint", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><style>body{margin:0} #ipx-stage{position:relative;width:1600px;height:900px} .ipx-slide{position:absolute;inset:0}
      .step{position:absolute;top:100px;width:32px;height:32px;border-radius:50%;background:#123;transition:background-color .4s}
      .ipx-slide.on .step{background:#0d8} .s2{left:200px;transition-delay:1.5s!important} .s1{left:100px;transition-delay:1s!important}
      .hall{position:absolute;inset:0;transition:background-color .4s 1s} .ipx-slide.on .hall{background:#111}</style></head>
      <body><div id="ipx-stage"><section class="ipx-slide is-active"><div class="hall"></div><span class="step s1"></span><span class="step s2"></span></section></div></body></html>`);
    await page.evaluate(() => { document.querySelector(".ipx-slide")!.classList.add("on"); });
    const entrances = await page.evaluate(collectEntrances, { max: 80 });
    const tagged = await page.evaluate(() => [...document.querySelectorAll("[data-ipx-recolor]")].map((n) => [n.getAttribute("class"), Number(n.getAttribute("data-ipx-layer")), JSON.parse(n.getAttribute("data-ipx-recolor")!)["background-color"]]));
    assert.deepEqual(tagged.map(([c]: any) => c), ["step s1", "step s2"], "the full-slide colour change is too big to be a layer");
    for (const [cls, i, start] of tagged as any) {
      assert.equal(start, "rgb(17, 34, 51)", `${cls} keeps its starting paint`);
      assert.equal(entrances[i].fade, true);
      assert.equal(entrances[i].recolor, true);
    }
    assert.deepEqual(tagged.map(([, i]: any) => entrances[i].delay), [1000, 1500], "each at its own delay");
  } finally {
    await browser.close();
  }
});

test("demo pictures that replace each other over one place: the old one goes once the new one is in", () => {
  const steps = editableSteps({ segments: [
    { id: "A", x: 0, y: 0, w: 100, h: 50, enter: { delay: 0, duration: 200, fade: true }, exit: { delay: 1000, duration: 200 } },
    { id: "B", x: 0, y: 0, w: 100, h: 50, enter: { delay: 1000, duration: 200, fade: true } },
    { id: "C", x: 500, y: 0, w: 100, h: 50, enter: { delay: 0, duration: 200, fade: true }, exit: { delay: 1500, duration: 300 } },
  ] });
  const exits = Object.fromEntries(steps.filter((s: any) => s.type === "exit").map((s: any) => [s.spid, [s.delay, s.duration]]));
  assert.deepEqual(exits, { A: [1200, 100], C: [1500, 300] }, "A waits for B; C, replaced by nothing, keeps its fade");
});

test("loops and colour changes inside an entering element come in with it; colour loops flash in step", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><style>body{margin:0} #ipx-stage{position:relative;width:1600px;height:900px} .ipx-slide{position:absolute;inset:0}
      .card{position:absolute;left:100px;top:100px;width:600px;height:300px;background:#123;animation:in .8s .3s both} @keyframes in{from{opacity:0}}
      .dot{position:absolute;left:40px;top:40px;width:10px;height:10px;background:#0df;animation:bob 2s infinite alternate} @keyframes bob{to{transform:translateY(-8px)}}
      .step{position:absolute;top:150px;width:30px;height:30px;background:#345;transition:background-color .4s 1.2s} .ipx-slide.on .step{background:#0d8}
      .node{position:absolute;left:900px;width:30px;height:30px;background:#fff;animation:flash 4s infinite}
      @keyframes flash{0%,20%,100%{background:#fff}6%{background:#0ec}}
    </style></head><body><div id="ipx-stage"><section class="ipx-slide is-active">
      <div class="card"><span class="dot"></span><span class="step" style="left:60px"></span></div>
      <span class="node n1" style="top:100px"></span><span class="node n2" style="top:200px;animation-delay:.8s"></span><span class="node n3" style="top:300px;animation-delay:1.6s"></span>
    </section></div></body></html>`);
    await page.evaluate(() => { document.querySelector(".ipx-slide")!.classList.add("on"); });
    const entrances = await page.evaluate(collectEntrances, { max: 80 });
    const at = async (sel: string) => entrances[Number(await page.$eval(sel, (n: Element) => n.getAttribute("data-ipx-layer")))];
    const card = await at(".card"), dot = await at(".dot"), step = await at(".step");
    assert.deepEqual([dot.still, dot.delay, dot.duration, dot.fade], [false, card.delay, card.duration, true], "the loop dot enters with its card");
    assert.equal(dot.loop.at, card.delay + card.duration, "and starts looping once the card is in");
    assert.equal(step.recolor, true);
    assert.equal(await page.$eval(".step", (n: Element) => n.getAttribute("data-ipx-recolor-in")), await page.$eval(".card", (n: Element) => n.getAttribute("data-ipx-layer")), "its starting colour is drawn in the card's picture");
    const nodes = [await at(".n1"), await at(".n2"), await at(".n3")];
    for (const n of nodes) {
      assert.equal(n.glow, true, "a colour loop becomes a flash");
      assert.ok(Math.max(...n.loop.opacity) === 1 && n.loop.opacity[0] === 0, "transparent at rest, opaque at its brightest");
    }
    assert.deepEqual(nodes.map((n: any) => n.loop.at % 4000), [0, 800, 1600], "the chase keeps its 0.8 s steps");
    assert.deepEqual(nodes.map((n: any) => n.delay), nodes.map((n: any) => n.loop.at), "a flash appears when its loop starts");
  } finally {
    await browser.close();
  }
});

test("a highlight that starts invisible waits, hidden, for its loop; a short pulse keeps its peak", { skip: browserPath ? false : "no Chromium-based browser installed" }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, defaultViewport: { width: 1600, height: 900 } });
  try {
    const page = await browser.newPage();
    // A ring of segments; over each, a highlight at opacity 0 that flashes in turn (18 s cycle,
    // each 2 s after the last, its CSS delay held at the first keyframe: `both`).
    await page.setContent(`<!doctype html><html><head><style>body{margin:0} #ipx-stage{position:relative;width:1600px;height:900px} .ipx-slide{position:absolute;inset:0}
      .ring{position:absolute;left:100px;top:100px;width:600px;height:600px;background:#123;animation:in .8s .3s both} @keyframes in{from{opacity:0}}
      .hl{position:absolute;width:100px;height:100px;background:#fff;opacity:0;animation:step 18s linear infinite both;animation-delay:calc(2s + var(--k) * 2s)}
      @keyframes step{0%{opacity:0}4%{opacity:.26}11%{opacity:0}100%{opacity:0}}
    </style></head><body><div id="ipx-stage"><section class="ipx-slide is-active">
      <div class="ring"><span class="hl h0" style="--k:0;left:20px;top:20px"></span><span class="hl h1" style="--k:1;left:200px;top:20px"></span></div>
    </section></div></body></html>`);
    const entrances = await page.evaluate(collectEntrances, { max: 80 });
    const at = async (sel: string) => entrances[Number(await page.$eval(sel, (n: Element) => n.getAttribute("data-ipx-layer")))];
    const hls = [await at(".h0"), await at(".h1")];
    assert.deepEqual(hls.map((h: any) => [h.appear, h.fade, h.delay, h.loop.at]), [[true, false, 2000, 2000], [true, false, 4000, 4000]], "hidden until its loop starts (not shown with the ring)");
    for (const h of hls) {
      const k = h.loop.opacityAt.findIndex((t: number) => Math.abs(t - 0.04) < 0.001);
      assert.ok(k > 0 && Math.abs(h.loop.opacity[k] - 0.26) < 0.02, `the 4% keyframe is sampled at its peak: ${JSON.stringify(h.loop)}`);
    }
    // In PowerPoint: it appears (no fade to full opacity before its loop) and its pulse keeps the keyframe times.
    const steps = editableSteps({ layers: [{ ...hls[0], ids: ["21"] }] });
    const xml: string = slideTimingXml(steps);
    balanced(xml);
    assert.match(xml, /presetID="1" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="afterEffect"><p:stCondLst><p:cond delay="2000"\/>/);
    assert.ok(!/filter="fade"/.test(xml));
    assert.match(xml, /<p:tav tm="4000"><p:val><p:fltVal val="0\.2[5-7]\d"\/>/);
  } finally {
    await browser.close();
  }
});
