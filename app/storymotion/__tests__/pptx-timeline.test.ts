import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { analyzeTimeline } = require("../../../server/pptx-timeline.cjs");
const { slideTimingXml } = require("../../../server/pptx-export.cjs");

type State = { t: number; vis: boolean; up: boolean; op: number; moving: boolean; x: number; y: number; w: number; h: number; sig: string; own: string; text: string; undrawn: number };
const SIG = "1|block|visible|rgb(0, 0, 0)";
/** A recorded state: visible, settled, at rest unless told otherwise. */
const st = (t: number, o: Partial<State> = {}): State => ({ t, vis: true, up: false, op: 1, moving: false, x: 0, y: 0, w: 100, h: 20, sig: SIG, own: "", text: "", undrawn: 0, ...o });
/** A recording: element id → { parent, states }. */
const rec = (els: Record<number, { parent?: number; self?: boolean; scroller?: boolean; clips?: boolean; held?: boolean; layer?: number | null; dir?: string | null; states: State[] }>, end = 10000) => ({
  scripted: true,
  end,
  els: Object.fromEntries(Object.entries(els).map(([id, e]) => [id, { parent: -1, self: false, layer: null, selfLayer: null, dir: null, ...e }])),
});

test("timeline: a cursor's moves become motion paths from its first place (not cumulative)", () => {
  const { segments } = analyzeTimeline(rec({
    0: {
      self: true,
      states: [
        st(0, { x: 1000, y: 500 }),
        st(900, { x: 800, y: 480, moving: true }), st(1600, { x: 500, y: 460 }),
        st(5000, { x: 450, y: 470, moving: true }), st(5800, { x: 300, y: 600 }),
      ],
    },
  }));
  assert.equal(segments.length, 1);
  const [seg] = segments;
  assert.equal(seg.enter, null); // shown from the start
  assert.deepEqual(seg.moves, [
    { delay: 900, duration: 700, fromX: 0, fromY: 0, toX: -500, toY: -40 },
    { delay: 5000, duration: 800, fromX: -500, fromY: -40, toX: -700, toY: 100 },
  ]);
  assert.equal(seg.exit, null);
});

test("timeline: text typed in place is one wipe of the finished text", () => {
  const typed = ["L", "Leg", "Legacy", "Legacy opt"];
  const { segments } = analyzeTimeline(rec({
    0: {
      self: true,
      states: [
        st(0, { w: 0, vis: false, own: "", text: "" }),
        ...typed.map((s, i) => st(2000 + i * 100, { w: 10 + i * 20, own: s, text: s })),
      ],
    },
  }));
  assert.equal(segments.length, 1);
  assert.deepEqual(segments[0].enter, { delay: 2000, duration: 300, fade: false, wipe: "right", dx: 0, dy: 0 });
  assert.ok(segments[0].captureAt >= 2300, "pictured once typing is done");
});

test("timeline: a ripple shown only mid-animation is a flash; things hidden with their parent are not elements of their own", () => {
  const { units, segments } = analyzeTimeline(rec({
    0: { states: [st(0, { op: 0, vis: false }), st(1700, { moving: true, op: 0.8 }), st(1800, { moving: true, op: 0.3 }), st(1900, { op: 0, vis: false })] },
    1: { states: [st(0), st(4000, { vis: false, up: true, w: 0, h: 0 })] }, // its parent was hidden
  }));
  assert.deepEqual(units, [0]);
  assert.equal(segments.length, 1);
  assert.equal(segments[0].flash, true);
  assert.equal(segments[0].enter.delay, 1700);
  assert.ok(segments[0].exit.delay > 1700 && segments[0].exit.delay < 1900);
});

test("timeline: fading out is an exit; a replaced counter is swapped with its whole line", () => {
  const { units, segments } = analyzeTimeline(rec({
    0: { states: [st(0, { text: "STAGED (275)" }), st(6500, { text: "STAGED (0)" })] }, // the label
    1: { parent: 0, states: [st(0, { sig: "1|inline|visible", own: "275", text: "275", w: 20 }), st(6500, { sig: "1|inline|visible", own: "0", text: "0", w: 8 })] },
    2: { states: [st(0), st(6000, { moving: true, op: 0.5 }), st(6400, { op: 0, vis: false, sig: "0|block|visible|rgb(0, 0, 0)" })] },
  }));
  assert.deepEqual(units, [0, 2]); // the counter went up to its label
  const label = segments.filter((s: { unit: number }) => s.unit === 0);
  assert.equal(label.length, 2);
  assert.equal(label[0].exit.delay, 6500);
  assert.equal(label[1].enter.delay, 6500);
  const fading = segments.find((s: { unit: number }) => s.unit === 2);
  assert.deepEqual(fading.exit, { delay: 6000, duration: 400 });
});

test("timeline: a stroke drawing itself in wipes along its direction", () => {
  const { segments } = analyzeTimeline(rec({
    0: { dir: "up", states: [st(0, { vis: false, undrawn: 1 }), st(11900, { moving: true, undrawn: 0.6 }), st(12900, { undrawn: 0 })] },
  }, 15000));
  assert.deepEqual(segments[0].enter, { delay: 11900, duration: 1000, fade: false, wipe: "up", dx: 0, dy: 0 });
});

test("pptx timing: exits fade out then hide; paths move from the original place", () => {
  const xml: string = slideTimingXml([
    { spid: "5", delay: 0, duration: 400, fade: true, wipe: null, dx: 0, dy: 0, scale: 1 },
    { type: "path", spid: "5", delay: 900, duration: 700, fromX: 0, fromY: 0, toX: -800, toY: 90 },
    { type: "exit", spid: "5", delay: 6000, duration: 400 },
  ]);
  assert.match(xml, /presetClass="path"[^>]*grpId="1"/);
  assert.match(xml, /<p:from x="0" y="0"\/><p:to x="-50000" y="10000"\/>/);
  assert.match(xml, /presetClass="exit"[^>]*grpId="2"[\s\S]*filter="fade"[\s\S]*<p:cond delay="399"\/>[\s\S]*val="hidden"/);
});

test("over the segment limit, whole units stay in the background instead of vanishing", () => {
  const blinking = () => ({ self: true, states: [st(0), st(1000, { vis: false }), st(2000), st(3000, { vis: false }), st(4000)] });
  const { units, segments, dropped } = analyzeTimeline(rec({ 0: blinking(), 1: blinking(), 2: blinking() }), { maxSegments: 7 });
  assert.deepEqual(units, [0, 1]);
  assert.deepEqual(dropped, [2]);
  assert.equal(segments.length, 6);
  assert.ok(segments.every((s: { unit: number }) => s.unit !== 2));
});

test("a scrolled list is one unit, pictured at each stage, so its rows cannot leave its box", () => {
  const { units, segments, scrollers } = analyzeTimeline(rec({
    0: { self: false, scroller: true, states: [st(0, { x: 10, y: 100 })] },
    // a row fades in at 1000 (sampled twice), then the list scrolls it up at 3000
    1: { parent: 0, self: true, states: [st(0, { vis: false, y: 300 }), st(1000, { y: 300, moving: true }), st(1100, { y: 300, moving: true }), st(1500, { y: 300 }), st(3000, { y: 200 })] },
  }));
  assert.deepEqual(scrollers, [0]);
  assert.deepEqual(units, [0]);
  assert.equal(segments.length, 3);
  assert.ok(segments.every((s: { unit: number; moves: unknown[] }) => s.unit === 0 && s.moves.length === 0));
  assert.equal(segments[0].enter, null);
  assert.equal(segments[0].exit.delay, 1000);
  assert.equal(segments[1].enter.delay, 1000);
  assert.ok(segments[1].captureAt > 1000 && segments[1].captureAt < 3000);
  assert.equal(segments[2].enter.delay, 3000);
  assert.equal(segments[2].exit, null);
});

test("a clipping box that something moves out of is pictured whole; a cursor leaving it is not a reason", () => {
  const box = { clips: true, states: [st(0, { x: 0, y: 0, w: 400, h: 200 })] };
  const pushedOut = analyzeTimeline(rec({
    0: box,
    1: { parent: 0, self: true, held: true, states: [st(0, { y: 150, h: 20 }), st(2000, { y: 260, h: 20 })] },
  }));
  assert.deepEqual(pushedOut.scrollers, [0]);
  const staysIn = analyzeTimeline(rec({
    0: box,
    1: { parent: 0, self: true, held: true, states: [st(0, { y: 20, h: 20 }), st(2000, { y: 60, h: 20 })] },
  }));
  assert.deepEqual(staysIn.scrollers, []);
  const cursor = analyzeTimeline(rec({
    0: box,
    1: { parent: 0, self: true, held: false, states: [st(0, { y: 20, h: 20 }), st(2000, { y: 260, h: 20 })] },
  }));
  assert.deepEqual(cursor.scrollers, []);
});
