import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";

// 009-faithful-futuristic-import (T006, T009): tiers in the generate body, the plan, the prompt
// and the motion check.
const require = createRequire(import.meta.url);
const rd = require("../../../server/rich-deck.cjs");
const { checkGenerateBody, generateRichStream, generateOneSlide, buildSlidePrompt, motionIssues, TIER_A_RULES, TIER_B_RULES, HIGHLIGHT_RULE, SIGNATURE_RULE, styleBrief, tiersFor } = rd;

const base = { deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", content: "- text" }, style: "STYLE", guide: "GUIDE", extra: "", figures: [] };

test("generate body: tiers are A/B, one per slide to rebuild", () => {
  assert.equal(checkGenerateBody({ tiers: ["A", "B"] }), null);
  assert.equal(checkGenerateBody({ rebuild: [1, 3], tiers: ["A", "B"] }), null);
  assert.equal(checkGenerateBody({ rebuild: [1, 3], tiers: ["A"] }), "invalid_tiers");
  assert.equal(checkGenerateBody({ tiers: ["A", "C"] }), "invalid_tiers");
  assert.equal(checkGenerateBody({ tiers: "B" }), "invalid_tiers");
  assert.equal(checkGenerateBody({ tiers: [] }), "invalid_tiers");
  assert.deepEqual(tiersFor(2, undefined), ["A", "A"]);
  assert.throws(() => tiersFor(2, ["B"]), /invalid_tiers/);
});

test("prompt: tier A is the faithful conversion with one signature and the highlight rule", () => {
  const p = buildSlidePrompt({ ...base, fromPptx: true, keepLook: true, tier: "A" });
  assert.ok(p.includes(TIER_A_RULES));
  assert.ok(p.includes(SIGNATURE_RULE));
  assert.ok(p.includes(HIGHLIGHT_RULE));
  assert.ok(p.includes("Do not add a second effect"));
  assert.ok(!p.includes("TIER B"));
  assert.ok(!p.includes('ONE emphasised phrase per headline with <span class="grad">'));
  // keepLook alone (callers before 009) means tier A.
  assert.ok(buildSlidePrompt({ ...base, fromPptx: true, keepLook: true }).includes(TIER_A_RULES));
});

test("prompt: tier B is the redesign — verbatim content, one hero element, nothing invented", () => {
  const p = buildSlidePrompt({ ...base, fromPptx: true, keepLook: true, tier: "B" });
  assert.ok(p.includes(TIER_B_RULES));
  assert.ok(p.includes(HIGHLIGHT_RULE));
  assert.match(TIER_B_RULES, /VERBATIM/);
  assert.match(TIER_B_RULES, /ONE hero element/);
  assert.match(TIER_B_RULES, /never drop or cut content/);
  assert.match(TIER_B_RULES, /do not add a headline, kicker, label, caption, claim or figure/);
  assert.match(TIER_B_RULES, /COLOUR CODING STAYS/);
  assert.doesNotMatch(TIER_B_RULES, /colours are not required/);
  assert.ok(!p.includes("TIER A —"));
});

test("prompt: a story keeps today's rules (no tier)", () => {
  const p = buildSlidePrompt({ ...base });
  assert.ok(!p.includes("TIER A") && !p.includes("TIER B") && !p.includes(HIGHLIGHT_RULE));
});

test("prompt: tiers apply whatever the template (FR-022)", () => {
  const style = styleBrief({ templateId: "executive", name: "Executive", palette: {}, fonts: {} });
  assert.ok(buildSlidePrompt({ ...base, style, fromPptx: true, keepLook: true, tier: "A" }).includes(TIER_A_RULES));
  assert.ok(buildSlidePrompt({ ...base, style, fromPptx: true, keepLook: true, tier: "B" }).includes(TIER_B_RULES));
});

const ENTRANCES = "<h1 data-reveal>T</h1><p data-reveal>x</p>";
test("motion check: a tier A slide needs one signature, not a second effect", () => {
  const oneSignature = `${ENTRANCES}<style>.ipx-IPXID.is-active .IPXID-ph{transition:transform 9s}</style>`;
  assert.deepEqual(motionIssues(oneSignature, "A"), []);
  assert.equal(motionIssues(oneSignature, "B").length, 1); // no loop: today's rule for tier B
  assert.equal(motionIssues(ENTRANCES, "A").length, 1);
  assert.match(motionIssues(ENTRANCES, "A")[0], /signature/);
  assert.equal(motionIssues("<style>@keyframes IPXID-a{}</style>", "A").length, 1); // entrances still required
});

async function planOf(payload: unknown) {
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream(payload, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  return events.find((e) => e.type === "plan");
}

test("plan: PowerPoint slides carry the requested tier and the original's texts", async () => {
  const pptx = buildPptx([shapes.title("First") + shapes.text("Alpha beta", 100, 300), shapes.title("Second"), shapes.title("Third")]);
  const plan = await planOf({ pptxBase64: pptx.toString("base64"), rebuild: [1, 3], tiers: ["B", "A"] });
  assert.deepEqual(plan.slides.map((s: any) => [s.n, s.tier]), [[1, "B"], [3, "A"]]);
  assert.deepEqual(plan.slides[0].texts, ["First", "Alpha beta"]);
  const plain = await planOf({ pptxBase64: pptx.toString("base64") });
  assert.deepEqual(plain.slides.map((s: any) => s.tier), ["A", "A", "A"]);
});

test("plan: a tier count that does not match the slides is an error, not a guess", async () => {
  const pptx = buildPptx([shapes.title("First"), shapes.title("Second")]);
  await assert.rejects(planOf({ pptxBase64: pptx.toString("base64"), tiers: ["B"] }), /invalid_tiers/);
});

test("plan: PDF slide-deck pages carry their tier by page and their texts", async () => {
  const page = (n: number, title: string) => ({ n, blocks: [{ x: 10, y: 20, w: 60, h: 10, size: 40, text: title }], image: "QUJD" });
  const plan = await planOf({ tiers: ["A", "B"], pdf: { mode: "slides", fileName: "d.pdf", pages: [page(2, "Two"), page(5, "Five")] } });
  assert.deepEqual(plan.slides.map((s: any) => [s.n, s.tier, s.texts]), [[2, "A", ["Two"]], [5, "B", ["Five"]]]);
});

const SLIDE = "<h1 data-reveal>One</h1><p data-reveal>text</p><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID p{animation:IPXID-g 9s infinite}</style>";
const onePayload = { source: "pptx", deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", brief: "- text" }, figures: [] };

test("one slide: the tier reaches the prompt; a PowerPoint slide without one is tier A", async () => {
  const prompts: string[] = [];
  const runText = async (p: string) => { prompts.push(p); return SLIDE; };
  await generateOneSlide({ ...onePayload, tier: "B" }, new AbortController().signal, { runText });
  assert.ok(prompts[0].includes("TIER B — REDESIGN"));
  prompts.length = 0;
  await generateOneSlide(onePayload, new AbortController().signal, { runText });
  assert.ok(prompts[0].includes("TIER A — FAITHFUL CONVERSION"));
});

test("one slide: a redesign that fails takes its retry as a faithful conversion", async () => {
  const prompts: string[] = [];
  const runText = async (p: string) => { prompts.push(p); if (prompts.length === 1) throw new Error("bad answer"); return SLIDE; };
  const { html } = await generateOneSlide({ ...onePayload, tier: "B" }, new AbortController().signal, { runText });
  assert.ok(html.includes("One"));
  assert.ok(prompts[0].includes("TIER B — REDESIGN"));
  assert.ok(prompts[1].includes("TIER A — FAITHFUL CONVERSION"));
});

test("figures: artwork and frame survive normalisation; a bad frame is dropped", () => {
  const [a, b] = rd.normFigures([
    { id: "x", name: "a.png", mediaType: "image/png", data: "QQ==", share: 0.01, artwork: true, frame: { x: 1, y: 2, w: 3, h: 4 } },
    { id: "y", name: "b.png", mediaType: "image/png", data: "QQ==", share: 0.01, frame: { x: 1, y: 2, w: 300, h: 4 } },
  ]);
  assert.deepEqual([a.artwork, a.spec, a.frame], [true, null, { x: 1, y: 2, w: 3, h: 4 }]);
  assert.equal(b.frame, undefined);
});
