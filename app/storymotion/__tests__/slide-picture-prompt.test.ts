import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";

// 009-faithful-futuristic-import (T023): the original slide's picture and the artwork cut-outs in
// the generate body, the plan, the assets and the prompt.
const require = createRequire(import.meta.url);
const rd = require("../../../server/rich-deck.cjs");
const { checkGenerateBody, generateRichStream, buildSlidePrompt, generateSlide, SLIDE_PICTURE_RULES, mustKeep, missingOriginals } = rd;

const JPEG = "/9j/4AAQSkZJRgABAQ";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const art = (n: number, id = "a1", over: Record<string, unknown> = {}) => ({ n, id, x: 10, y: 20, w: 5, h: 6, data: PNG, ...over });

test("generate body: pages and artwork are checked (shape, slides rebuilt, signatures, sizes)", () => {
  assert.equal(checkGenerateBody({ rebuild: [1, 3], pages: [{ n: 1, data: JPEG }, { n: 3, data: JPEG }], artwork: [art(1), art(3, "a2")] }), null);
  assert.equal(checkGenerateBody({ pages: [{ n: 1, data: JPEG }] }), null); // no rebuild list: every slide
  for (const pages of ["x", [{ n: 2, data: JPEG }], [{ n: 1, data: PNG }], [{ n: 1, data: JPEG }, { n: 1, data: JPEG }], [{ n: 0, data: JPEG }], [{ n: 1, data: JPEG + "A".repeat(3_500_000) }]]) {
    assert.equal(checkGenerateBody({ rebuild: [1, 3], pages }), "invalid_pages", JSON.stringify(pages).slice(0, 60));
  }
  for (const artwork of ["x", [art(2)], [art(1, "b1")], [art(1, "a1", { x: 101 })], [art(1, "a1", { w: "5" })], [art(1, "a1", { data: JPEG })], [art(1, "a1", { data: PNG + "A".repeat(420_000) })], Array.from({ length: 41 }, (_, i) => art(1, `a${i + 1}`))]) {
    assert.equal(checkGenerateBody({ rebuild: [1, 3], artwork }), "invalid_artwork", JSON.stringify(artwork).slice(0, 60));
  }
});

async function run(payload: unknown) {
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream(payload, (e: any) => { events.push(e); if (e.type === "plan") setImmediate(() => ctrl.abort()); }, ctrl.signal);
  return events;
}

test("plan: the slide picture is for the AI only; the artwork is kept like the other originals", async () => {
  const pptx = buildPptx([shapes.title("One") + shapes.text("Hello", 100, 300), shapes.title("Two")]);
  const events = await run({ pptxBase64: pptx.toString("base64"), pages: [{ n: 1, data: JPEG }], artwork: [art(1), art(1, "a2", { x: 50 })] });
  const plan = events.find((e) => e.type === "plan");
  const figs = plan.slides[0].figures;
  assert.ok(!figs.some((f: any) => f.page), "no slide picture in the plan");
  const arts = figs.filter((f: any) => f.artwork);
  assert.equal(arts.length, 2);
  assert.deepEqual(arts[0].frame, { x: 10, y: 20, w: 5, h: 6 });
  assert.match(arts[0].id, /-s1-a1$/);
  assert.equal(arts[0].name, "artwork-1-1.png");
  const assets = events.filter((e) => e.type === "asset");
  assert.ok(!assets.some((a) => a.mediaType === "image/jpeg" && a.data === JPEG), "the slide picture is never sent back");
  assert.equal(assets.filter((a) => a.data === PNG).length, 2);
  assert.equal(plan.slides[1].figures, undefined);
});

const base = { deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", content: "- text" }, style: "S", guide: "G", extra: "", fromPptx: true, keepLook: true };
const slidePic = { id: "k-slide1", name: "slide-1.jpg", share: 1, page: true, spec: null, mediaType: "image/jpeg", data: JPEG };
const icon = { id: "k-s1-a1", name: "artwork-1-1.png", share: 0.003, artwork: true, spec: null, frame: { x: 10, y: 20, w: 5, h: 6 }, mediaType: "image/png", data: PNG };

test("prompt: the slide picture brings its own rules; artwork must be kept, may be tinted", () => {
  const p = buildSlidePrompt({ ...base, tier: "A", figures: [slidePic, icon] });
  assert.ok(p.includes(SLIDE_PICTURE_RULES));
  assert.ok(!p.includes("ATTACHED PAGE"), "not the PDF page rules");
  assert.match(p, /ARTWORK OF THE ORIGINAL: figure 2 is an icon/);
  assert.match(p, /at its place and size on the original slide/);
  assert.match(p, /x 10%, y 20%, 5% × 6%/);
  assert.match(p, /brightness\(0\) invert\(1\)/);
  assert.match(buildSlidePrompt({ ...base, tier: "B", figures: [slidePic, icon] }), /next to the text it belongs to/);
  // Without them, nothing changes.
  const plain = buildSlidePrompt({ ...base, tier: "A", figures: [] });
  assert.ok(!plain.includes(SLIDE_PICTURE_RULES) && !plain.includes("ARTWORK OF THE ORIGINAL"));
  // A PDF page keeps its own rules.
  assert.match(buildSlidePrompt({ ...base, figures: [{ ...slidePic, name: "page-1.jpg" }] }), /ATTACHED PAGE/);
});

test("artwork must be shown: a slide that redraws it gets one corrective call", async () => {
  assert.equal(mustKeep(icon), true);
  assert.equal(mustKeep(slidePic), false);
  const without = "<h1 data-reveal>One</h1><p data-reveal>x</p><style>.ipx-IPXID.is-active h1{transition:transform 2s}</style>";
  const withIcon = `<img data-ipx-asset="${icon.id}" alt="icon">${without}`;
  assert.equal(missingOriginals([icon], without).length, 1);
  const prompts: string[] = [];
  const runText = async (p: string) => { prompts.push(p); return prompts.length === 1 ? without : withIcon; };
  const { html } = await generateSlide({ ...base, tier: "A", figures: [slidePic, icon] }, new AbortController().signal, runText);
  assert.ok(html.includes(icon.id));
  assert.match(prompts[1], /REDREW PICTURES THAT MUST BE SHOWN AS THE ORIGINAL/);
});
