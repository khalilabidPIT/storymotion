import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { makePptx, tinyPng } from "./helpers/template-fixtures.ts";

// 010-lighter-checked-imports, US1: a PowerPoint import stores its pictures shrunk, and logs
// counts only.
const require = createRequire(import.meta.url);
const { generateRichStream } = require("../../../server/rich-deck.cjs");

const SECRET_TITLE = "Confidential merger plan";

function deck() {
  return makePptx({
    title: SECRET_TITLE,
    slides: [[SECRET_TITLE, "Why now"], ["Market photo"]],
    // 40% × 50% of the slide: a real figure, on one slide only (not a repeated logo).
    slidePictures: [{ slide: 2, picture: tinyPng("#336699", 64, 64), cx: 4876800, cy: 3429000 }],
  }).toString("base64");
}

/** Run an import up to its asset events (aborted right after the plan: no AI call). */
async function run(opts: Record<string, unknown>) {
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream({ pptxBase64: deck(), fileName: "merger-plan.pptx" }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal, opts).catch(() => {});
  return events;
}

test("010 import: pictures are shrunk before they are sent, and one counts-only log line is written", async () => {
  const lines: Array<[string, Record<string, unknown>]> = [];
  let seen: any[] = [];
  const shrink = async (figures: any[]) => {
    seen = figures;
    for (const f of figures) if (!f.page) Object.assign(f, { mediaType: "image/webp", data: Buffer.from("small").toString("base64") });
    return { figures, stats: { pictures: 1, reduced: 1, kept: 0, bytesBefore: 900, bytesAfter: 5 } };
  };
  const events = await run({ shrink, log: { info: (event: string, fields: Record<string, unknown>) => lines.push([event, fields]) } });
  const assets = events.filter((e) => e.type === "asset");
  assert.equal(assets.length, 1);
  assert.equal(assets[0].mediaType, "image/webp");
  assert.equal(Buffer.from(assets[0].data, "base64").toString(), "small");
  assert.ok(seen.length >= 1 && seen.every((f) => typeof f.id === "string"), "shrink gets the deck's figures with their ids");
  const shrunk = lines.filter(([e]) => e === "pictures_shrunk");
  assert.equal(shrunk.length, 1);
  const fields = shrunk[0][1];
  assert.deepEqual(Object.keys(fields).sort(), ["bytesAfter", "bytesBefore", "kept", "ms", "pictures", "reduced"]);
  assert.ok(Object.values(fields).every((v) => typeof v === "number"), "counts only");
  assert.doesNotMatch(JSON.stringify(lines), /Confidential|merger|Market photo/i);
});

test("010 one slide: a stored WebP picture still reaches the AI on a retry or rebuild", async () => {
  const { generateOneSlide } = require("../../../server/rich-deck.cjs");
  const seen: any[] = [];
  const runText = async (_p: string, opts: any = {}) => {
    seen.push(...(opts.images || []));
    return "<h1 data-reveal>One</h1><img data-ipx-asset=\"w1\" alt=\"\"><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID h1{animation:IPXID-g 9s infinite}</style>";
  };
  const webp = Buffer.from("RIFF0000WEBPVP8X").toString("base64");
  await generateOneSlide(
    { source: "pptx", deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", brief: "- text" }, figures: [{ id: "w1", name: "logo.webp", mediaType: "image/webp", data: webp, share: 0.2, spec: null }] },
    new AbortController().signal,
    { runText },
  );
  assert.ok(seen.some((i) => i.mediaType === "image/webp" && i.data === webp), "the WebP figure is attached to the slide call as it is");
});

test("010 privacy (FR-015, SC-009): an import writes no deck title, text or file name to any server log", async () => {
  const log = require("../../../server/log.cjs");
  const saved = { info: log.info, warn: log.warn, error: log.error };
  const lines: string[] = [];
  for (const level of ["info", "warn", "error"] as const) log[level] = (event: string, fields: unknown) => lines.push(log.line(level, event, fields));
  try {
    const events: any[] = [];
    const ctrl = new AbortController();
    // The real logger and the real shrink step (with or without a browser on this machine).
    await generateRichStream({ pptxBase64: deck(), fileName: "merger-plan-secret.pptx" }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal).catch(() => {});
    assert.ok(events.some((e) => e.type === "plan"), "the import reached its plan");
  } finally {
    Object.assign(log, saved);
  }
  const all = lines.join("\n");
  for (const secret of [SECRET_TITLE, "Why now", "Market photo", "merger-plan-secret", "content1"]) assert.ok(!all.includes(secret), `"${secret}" is not logged`);
});

test("010 import: a failing shrink keeps the original pictures and the import goes on", async () => {
  const events = await run({ shrink: async () => { throw new Error("no browser"); }, log: { info() {} } });
  const asset = events.find((e) => e.type === "asset");
  assert.ok(asset, "the picture is still sent");
  assert.equal(asset.mediaType, "image/png");
  assert.ok(events.some((e) => e.type === "plan"));
});
