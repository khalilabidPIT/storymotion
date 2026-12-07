import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { startApp } from "./helpers/auth-harness.ts";

// 010-lighter-checked-imports, US2: one layout fix per faulty slide, through /api/rich/slide.
const require = createRequire(import.meta.url);
const { generateOneSlide, checkSlideBody } = require("../../../server/rich-deck.cjs");
const log = require("../../../server/log.cjs");

const SLIDE = "<h1 data-reveal>One</h1><p data-reveal>text</p><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID p{animation:IPXID-g 9s infinite}</style>";
const onePayload = { source: "pptx", deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", brief: "- text" }, figures: [], tier: "A" };

test("010 fix prompt: problems and the previous version are added; without them the prompt is unchanged", async () => {
  const prompts: string[] = [];
  const runText = async (p: string) => { prompts.push(p); return SLIDE; };
  await generateOneSlide(onePayload, new AbortController().signal, { runText });
  const plain = prompts[0];
  assert.doesNotMatch(plain, /LAYOUT PROBLEMS/);
  prompts.length = 0;
  await generateOneSlide({ ...onePayload, problems: ['Layout: "Revenue grew 12%" overlaps "Two new markets"', 'Layout: "Our plan" is cut off'], previousHtml: "<h1>OLD-VERSION</h1>" }, new AbortController().signal, { runText });
  const fix = prompts[0];
  assert.ok(fix.startsWith(plain.slice(0, 200)), "the same slide prompt, with the block added");
  assert.match(fix, /YOUR PREVIOUS VERSION OF THIS SLIDE \(below\) HAS THESE LAYOUT PROBLEMS:/);
  assert.match(fix, /- Layout: "Revenue grew 12%" overlaps "Two new markets"/);
  assert.match(fix, /- Layout: "Our plan" is cut off/);
  assert.match(fix, /<h1>OLD-VERSION<\/h1>/);
  assert.match(fix, /Keep every text of the original/);
  assert.match(fix, /TIER A — FAITHFUL CONVERSION/, "the tier stays");
});

test("010 slide body: problems need previousHtml, and both are capped", () => {
  assert.equal(checkSlideBody({}), null);
  assert.equal(checkSlideBody({ problems: ["a"], previousHtml: "<p>x</p>" }), null);
  assert.equal(checkSlideBody({ problems: ["a"] }), "invalid_body");
  assert.equal(checkSlideBody({ problems: "a", previousHtml: "<p>x</p>" }), "invalid_body");
  assert.equal(checkSlideBody({ problems: [1], previousHtml: "<p>x</p>" }), "invalid_body");
  assert.equal(checkSlideBody({ problems: Array.from({ length: 21 }, () => "a"), previousHtml: "<p>x</p>" }), "invalid_body");
  assert.equal(checkSlideBody({ problems: ["x".repeat(301)], previousHtml: "<p>x</p>" }), "invalid_body");
  assert.equal(checkSlideBody({ problems: ["a"], previousHtml: "x".repeat(200001) }), "invalid_body");
  assert.equal(checkSlideBody({ problems: [], previousHtml: "<p>x</p>" }), "invalid_body", "an empty list is not a fix");
});

test("010 POST /api/rich/slide: invalid fixes get 400; a valid fix logs its count only", async () => {
  const seen: any[] = [];
  const h = await startApp({}, { aiImpl: { generateOneSlide: async (payload: any) => (seen.push(payload), { html: "<h2>B</h2>" }) } });
  const lines: Array<[string, any]> = [];
  const info = log.info;
  log.info = (event: string, fields: any) => { lines.push([event, fields]); };
  try {
    const user = (await h.signInAs("dev-user")).cookie!;
    const bad = await h.request("POST", "/api/rich/slide", { cookie: user, body: { slide: { title: "A" }, problems: ["Layout: x"] } });
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { error: "invalid_body" });
    const long = await h.request("POST", "/api/rich/slide", { cookie: user, body: { slide: { title: "A" }, problems: Array.from({ length: 21 }, () => "p"), previousHtml: "<p>x</p>" } });
    assert.equal(long.status, 400);
    assert.equal(seen.length, 0, "the AI is not called for an invalid body");
    const ok = await h.request("POST", "/api/rich/slide", { cookie: user, body: { slide: { title: "Secret title" }, problems: ['Layout: "Secret words" is cut off', "Layout: b"], previousHtml: "<p>Secret html</p>" } });
    assert.equal(ok.status, 200);
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].problems.length, 2);
    const fix = lines.filter(([e]) => e === "slide_fix");
    assert.equal(fix.length, 1);
    assert.deepEqual(fix[0][1], { problems: 2 });
    assert.doesNotMatch(JSON.stringify(lines), /Secret/);
    const plain = await h.request("POST", "/api/rich/slide", { cookie: user, body: { slide: { title: "A" } } });
    assert.equal(plain.status, 200);
    assert.equal(lines.filter(([e]) => e === "slide_fix").length, 1, "no slide_fix line without problems");
  } finally {
    log.info = info;
    await h.close();
  }
});
