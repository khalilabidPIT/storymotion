import assert from "node:assert/strict";
import test from "node:test";
import { checkAndFix, checkedHtml, checkLayout, faultText, type Block, type Fault } from "../rich/layoutCheck.ts";

// 010-lighter-checked-imports, US2: the slide check over measured text blocks (pure).
const stage = { w: 1600, h: 900 };
const block = (text: string, x: number, y: number, w: number, h: number, over: Partial<Block> = {}): Block => ({
  text, box: { x, y, w, h }, scroll: { w, h }, client: { w, h }, clips: false, ...over,
});

test("010 overlap: above 25% of the smaller box is a fault; 20% is not; nested blocks never", () => {
  // 100×100 boxes; the second shifted so 30% of it lies on the first.
  const a = block("Revenue grew 12%", 100, 100, 100, 100);
  const over = checkLayout({ stage, blocks: [a, block("Two new markets", 170, 100, 100, 100)] });
  assert.deepEqual(over, [{ kind: "overlap", texts: ["Revenue grew 12%", "Two new markets"] }]);
  assert.deepEqual(checkLayout({ stage, blocks: [a, block("Two new markets", 180, 100, 100, 100)] }), []);
  const nested = checkLayout({ stage, blocks: [block("Card title and its text", 100, 100, 300, 200), block("its text", 120, 150, 100, 40, { parent: 0 })] });
  assert.deepEqual(nested, []);
  const deep = checkLayout({ stage, blocks: [block("Outer", 0, 0, 500, 500), block("Middle", 10, 10, 300, 300, { parent: 0 }), block("Inner", 20, 20, 100, 100, { parent: 1 })] });
  assert.deepEqual(deep, [], "an ancestor further up is still nesting");
});

test("010 top bar: slide text running into the deck's top bar is an overlap; the bar itself is never at fault", () => {
  const bar = block("CROSSLYNC MIGRATION ACCELERATOR", 64, 28, 300, 14, { chrome: true });
  const where = block("SPECIAL MIGRATION USE CASES", 1200, 28, 330, 14, { chrome: true });
  const title = block("Special Migration Use cases – (BCS-Snapshot from DTAG)", 64, 24, 1000, 70);
  assert.deepEqual(checkLayout({ stage, blocks: [bar, where, title] }), [{ kind: "overlap", texts: ["Special Migration Use cases – (BCS-Snapshot from DTAG)", "CROSSLYNC MIGRATION ACCELERATOR"], chrome: true }]);
  assert.equal(faultText({ kind: "overlap", texts: ["Title", "BRAND"], chrome: true }), 'Layout: "Title" runs into the deck\'s top bar ("BRAND")');
  const overlapping = checkLayout({ stage, blocks: [bar, block("BRAND 2", 64, 28, 300, 14, { chrome: true }), block("Edge", 1590, 0, 60, 14, { chrome: true })] });
  assert.deepEqual(overlapping, [], "the bar's own texts: no overlap, no cut-off");
  assert.deepEqual(checkLayout({ stage, blocks: [bar, title] }, ["CROSSLYNC MIGRATION ACCELERATOR body text"]).filter((f) => f.kind === "missing").length, 1, "the bar's text never stands in for the slide's");
});

test("text half on a shape: a filled shape under part of a text is a fault; cards and highlights are not", () => {
  const title = block("Special Migration Use cases – (BCS-Snapshot from DTAG)", 40, 50, 1100, 60);
  // A white panel behind the right half of the title (Crosslync run E, slide 4).
  const half = { x: 600, y: 0, w: 700, h: 110, holds: [] as number[] };
  assert.deepEqual(checkLayout({ stage, blocks: [title], panels: [half] }), [{ kind: "split", texts: ["Special Migration Use cases – (BCS-Snapshot from DTAG)"] }]);
  // A card around the text (it holds it), or a shape under all of it: fine.
  assert.deepEqual(checkLayout({ stage, blocks: [title], panels: [{ x: 20, y: 30, w: 1200, h: 100, holds: [0] }] }), []);
  assert.deepEqual(checkLayout({ stage, blocks: [title], panels: [{ x: 20, y: 30, w: 1200, h: 100, holds: [] }] }), [], "wholly on the shape");
  // Barely touching (an accent bar under the heading): fine.
  assert.deepEqual(checkLayout({ stage, blocks: [title], panels: [{ x: 40, y: 104, w: 300, h: 6, holds: [] }] }), []);
  // A slide-size background is not a shape on the text.
  assert.deepEqual(checkLayout({ stage, blocks: [title], panels: [{ x: 0, y: 0, w: 1600, h: 900, holds: [] }] }), []);
  assert.equal(faultText({ kind: "split", texts: ["Title"] }), 'Layout: "Title" sits half on a shape behind it');
  // An arrow or a bullet between two cards touches them by design.
  assert.deepEqual(checkLayout({ stage, blocks: [block("→", 590, 60, 20, 20)], panels: [half] }), []);
});

test("a picture running into the deck's top bar is a fault", () => {
  const label = block("SPECIAL MIGRATION USE CASES – (BCS-SNAPSHOT FROM DTAG)", 1150, 28, 400, 14, { chrome: true });
  const logo = { x: 1500, y: 10, w: 80, h: 70 };
  assert.deepEqual(checkLayout({ stage, blocks: [label], pictures: [logo] }), [{ kind: "picture-bar", texts: ["SPECIAL MIGRATION USE CASES – (BCS-SNAPSHOT FROM DTAG)"] }]);
  assert.deepEqual(checkLayout({ stage, blocks: [label], pictures: [{ x: 1500, y: 120, w: 80, h: 70 }] }), [], "below the bar");
  assert.deepEqual(checkLayout({ stage, blocks: [block("Slide text", 1500, 20, 80, 20)], pictures: [logo] }), [], "slide text over a picture is a design choice");
  // A full-slide photo behind the bar (a cover slide) is the background, not a collision.
  assert.deepEqual(checkLayout({ stage, blocks: [label], pictures: [{ x: 0, y: 0, w: 1600, h: 900 }] }), []);
  assert.equal(faultText({ kind: "picture-bar", texts: ["LABEL"] }), 'Layout: a picture runs into the deck\'s top bar ("LABEL")');
});

test("010 cut off: a clipping box whose text overflows by more than 2 px; a block past the slide edge", () => {
  assert.deepEqual(checkLayout({ stage, blocks: [block("Our plan for the next three years", 100, 100, 200, 40, { clips: true, scroll: { w: 200, h: 43 } })] }), [{ kind: "cut-off", texts: ["Our plan for the next three years"] }]);
  assert.deepEqual(checkLayout({ stage, blocks: [block("Our plan", 100, 100, 200, 40, { clips: true, scroll: { w: 200, h: 41 } })] }), []);
  assert.deepEqual(checkLayout({ stage, blocks: [block("Overflowing but visible", 100, 100, 200, 40, { scroll: { w: 200, h: 90 } })] }), [], "not clipped: the text shows");
  assert.deepEqual(checkLayout({ stage, blocks: [block("Past the edge", 1510, 100, 100, 40)] }), [{ kind: "cut-off", texts: ["Past the edge"], edge: true }]);
  assert.deepEqual(checkLayout({ stage, blocks: [block("Just inside", 1499, 100, 102, 40)] }), []);
});

test("010 missing: original texts found after normalising; short ones ignored; none without originals", () => {
  const blocks = [block("“Revenue” grew 12 %", 100, 100, 300, 40), block("Two  new MARKETS!", 100, 200, 300, 40)];
  assert.deepEqual(checkLayout({ stage, blocks }, ['"Revenue" grew 12%', "Two new markets", "OK"]), []);
  assert.deepEqual(checkLayout({ stage, blocks }, ["Hire 400 engineers"]), [{ kind: "missing", texts: ["Hire 400 engineers"] }]);
  assert.deepEqual(checkLayout({ stage, blocks: [block("Revenue grew", 0, 0, 100, 40), block("12% this year", 0, 50, 100, 40)] }, ["Revenue grew 12% this year"]), [], "split over two blocks");
  assert.deepEqual(checkLayout({ stage, blocks }), [], "a PDF deck has no original texts");
});

test("010 fault sentences quote at most 60 characters", () => {
  const long = "x".repeat(80);
  const text = faultText({ kind: "overlap", texts: [long, "B"] });
  const quoted = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  assert.ok(quoted.every((q) => q.length <= 60));
  assert.equal(faultText({ kind: "overlap", texts: ["A", "B"] }), 'Layout: "A" overlaps "B"');
  assert.equal(faultText({ kind: "cut-off", texts: ["A"] }), 'Layout: "A" is cut off');
  assert.equal(faultText({ kind: "cut-off", texts: ["A"], edge: true }), 'Layout: "A" runs past the slide edge');
  assert.equal(faultText({ kind: "missing", texts: ["A"] }), 'Layout: "A" is missing');
  const many = checkLayout({ stage, blocks: Array.from({ length: 30 }, (_, i) => block(`T${i}`, 1590, i * 30, 50, 20)) });
  assert.equal(many.length, 20, "at most 20 faults (the fix call's cap)");
});

test("010 checkedHtml: a result applies over the drawn-artwork layer added meanwhile, and keeps it", () => {
  const layer = '\n<div class="ipx-art-layer" aria-hidden="true" style="position:absolute;inset:0"><img data-ipx-asset="a-s4-art1" alt=""></div>';
  const kept = { html: "<h1>v1</h1>", faults: [F("A")], checked: true, fixed: false };
  const fixed = { html: "<h1>v2</h1>", faults: [], checked: true, fixed: true };
  // The slide still holds what was checked.
  assert.equal(checkedHtml("<h1>v1</h1>", "<h1>v1</h1>", kept), "<h1>v1</h1>");
  assert.equal(checkedHtml("<h1>v1</h1>", "<h1>v1</h1>", fixed), "<h1>v2</h1>");
  // The artwork layer was laid over it meanwhile (011): the result still applies, the layer stays.
  assert.equal(checkedHtml("<h1>v1</h1>" + layer, "<h1>v1</h1>", kept), "<h1>v1</h1>" + layer);
  assert.equal(checkedHtml("<h1>v1</h1>" + layer, "<h1>v1</h1>", fixed), "<h1>v2</h1>" + layer);
  // A fix that placed those logos itself does not get them twice.
  const own = { ...fixed, html: '<h1>v2</h1><img data-ipx-asset="a-s4-art1" alt="">' };
  assert.equal(checkedHtml("<h1>v1</h1>" + layer, "<h1>v1</h1>", own), own.html);
  // The person edited the slide meanwhile: nothing applies.
  assert.equal(checkedHtml("<h1>edited</h1>", "<h1>v1</h1>", fixed), null);
});

// checkAndFix: the one-fix rule, with the drawing and the AI passed in.
const F = (t: string): Fault => ({ kind: "cut-off", texts: [t] });

test("010 checkAndFix: a clean slide makes no AI call", async () => {
  let calls = 0;
  const out = await checkAndFix({ html: "<p>ok</p>", check: async () => [], fix: async () => (calls++, "x") });
  assert.equal(calls, 0);
  assert.deepEqual(out, { html: "<p>ok</p>", faults: [], checked: true, fixed: false });
});

test("010 checkAndFix: one fix with the fault sentences and the previous version; kept when better", async () => {
  const asked: any[] = [];
  const out = await checkAndFix({
    html: "<p>v1</p>",
    check: async (h) => (h === "<p>v1</p>" ? [F("A"), F("B")] : []),
    fix: async (problems, previousHtml) => (asked.push({ problems, previousHtml }), "<p>v2</p>"),
  });
  assert.deepEqual(asked, [{ problems: ['Layout: "A" is cut off', 'Layout: "B" is cut off'], previousHtml: "<p>v1</p>" }]);
  assert.deepEqual(out, { html: "<p>v2</p>", faults: [], checked: true, fixed: true });
});

test("010 checkAndFix: a fix that is not better keeps the previous version and its faults", async () => {
  let calls = 0;
  const out = await checkAndFix({ html: "<p>v1</p>", check: async (h) => (h === "<p>v1</p>" ? [F("A")] : [F("A"), F("C")]), fix: async () => (calls++, "<p>v2</p>") });
  assert.equal(calls, 1, "never a second fix");
  assert.deepEqual(out, { html: "<p>v1</p>", faults: [F("A")], checked: true, fixed: false });
  const same = await checkAndFix({ html: "<p>v1</p>", check: async () => [F("A")], fix: async () => "<p>v2</p>" });
  assert.equal(same.html, "<p>v1</p>", "as many faults: not better");
});

test("010 checkAndFix: a slide that cannot be drawn, a failed fix, a stopped import", async () => {
  let calls = 0;
  const fix = async () => (calls++, "<p>v2</p>");
  assert.deepEqual(await checkAndFix({ html: "<p>v1</p>", check: async () => null, fix }), { html: "<p>v1</p>", faults: [], checked: false, fixed: false });
  const failed = await checkAndFix({ html: "<p>v1</p>", check: async () => [F("A")], fix: async () => { throw new Error("model down"); } });
  assert.deepEqual(failed, { html: "<p>v1</p>", faults: [F("A")], checked: true, fixed: false });
  const ctrl = new AbortController();
  ctrl.abort();
  const stopped = await checkAndFix({ html: "<p>v1</p>", check: async () => [F("A")], fix, signal: ctrl.signal });
  assert.equal(stopped.html, "<p>v1</p>");
  assert.equal(calls, 0, "no AI call once stopped (or when the drawing failed)");
});

// Timelines: dates on both sides of the line (seen twice on BU Germany milestones slides).
test("timeline: dates on both sides of a row of markers is a fault; dates all on one side, or no markers, are not", () => {
  const dot = (x: number, y = 560) => ({ x: x - 7, y: y - 7, w: 14, h: 14 });
  const markers = [dot(430), dot(625), dot(820)];
  // The zigzag (deck "One Knowledge Hub", slide 6 after Change layout): Q1 below, Q1–Q2 above, Q3 below.
  const zigzag = [
    block("Pilot", 439, 503, 60, 22), block("Launch the hub with two teams.", 439, 527, 160, 16), block("Q1", 439, 583, 34, 30),
    block("Q1–Q2", 634, 507, 82, 30), block("Measure", 634, 583, 80, 20), block("Track search success and time to onboard new joiners.", 634, 605, 160, 32),
    block("Roll out", 829, 503, 60, 22), block("Extend the hub to all 12 teams.", 829, 527, 150, 16), block("Q3", 829, 583, 34, 30),
  ];
  const faults = checkLayout({ stage, blocks: zigzag, markers });
  assert.deepEqual(faults.map((f) => f.kind), ["timeline-sides"]);
  assert.deepEqual(faults[0].texts, ["Q1", "Q1–Q2", "Q3"]);
  assert.match(faultText(faults[0]), /dates sit on both sides of its line \("Q1", "Q1–Q2", "Q3"\)/);
  // The same milestones with every date above the line: fine.
  const tidy = [
    block("Q1", 420, 500, 34, 30), block("Pilot", 420, 583, 60, 22),
    block("Q2", 615, 500, 34, 30), block("Measure", 615, 583, 80, 20),
    block("Q3", 810, 500, 34, 30), block("Roll out", 810, 583, 60, 22),
  ];
  assert.deepEqual(checkLayout({ stage, blocks: tidy, markers }), []);
  // No row of markers (a table of quarters): not a timeline.
  assert.deepEqual(checkLayout({ stage, blocks: zigzag }), []);
  assert.deepEqual(checkLayout({ stage, blocks: zigzag, markers: [dot(430), dot(625, 300), dot(820, 800)] }), [], "markers not in a row");
  // A vertical timeline: dates left and right of a column of markers.
  const col = [dot(400, 250), dot(400, 450), dot(400, 650)];
  const vertical = [block("2025", 300, 240, 60, 24), block("2026", 430, 440, 60, 24), block("2027", 300, 640, 60, 24)];
  assert.deepEqual(checkLayout({ stage, blocks: vertical, markers: col }).map((f) => f.kind), ["timeline-sides"]);
  // Dates far from the line (a footnote "2026" at the bottom) do not count.
  assert.deepEqual(checkLayout({ stage, blocks: [...tidy, block("Source: survey 2026", 120, 860, 200, 16)], markers }), []);
});
