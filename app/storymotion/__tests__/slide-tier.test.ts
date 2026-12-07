import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { slideTier, TIER_RULES } from "../rich/slide-tier.mjs";
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";

// 009-faithful-futuristic-import (T004, T005): the slide summary and the tier rule.
const require = createRequire(import.meta.url);
const { extractPptx, slideSummary, slideTexts } = require("../../../server/rich-deck.cjs");
const fixture = JSON.parse(readFileSync(new URL("./fixtures/009-summaries.json", import.meta.url), "utf8"));

test("the reference deck's slides get the tiers of the reference (research R1)", () => {
  for (const s of fixture.slides) {
    assert.equal(slideTier(s.summary).tier, s.tier, `slide ${s.n}: ${slideTier(s.summary).reason}`);
  }
  assert.deepEqual(fixture.slides.filter((s: { tier: string }) => s.tier === "B").map((s: { n: number }) => s.n), [3, 5, 12]);
});

test("the server loads the shared rule with require()", () => {
  const viaRequire = require("../rich/slide-tier.mjs");
  assert.equal(viaRequire.slideTier({ table: true }).tier, "B");
});

test("each rule tips at its threshold", () => {
  const base = { words: 30, blocks: 4, columns: 1, pictures: 0, smallPictures: 0, table: false };
  assert.equal(slideTier(base).tier, "A");
  assert.equal(slideTier({ ...base, table: true }).tier, "B");
  assert.equal(slideTier({ ...base, columns: TIER_RULES.columns, blocks: TIER_RULES.columnBlocks }).tier, "B");
  assert.equal(slideTier({ ...base, columns: TIER_RULES.columns, blocks: TIER_RULES.columnBlocks - 1 }).tier, "A");
  assert.equal(slideTier({ ...base, columns: TIER_RULES.columns - 1, blocks: 30 }).tier, "A");
  assert.equal(slideTier({ ...base, words: TIER_RULES.words, blocks: TIER_RULES.wordBlocks }).tier, "B");
  assert.equal(slideTier({ ...base, words: TIER_RULES.words - 1, blocks: TIER_RULES.wordBlocks }).tier, "A");
  assert.equal(slideTier({ ...base, smallPictures: TIER_RULES.smallPictures, blocks: TIER_RULES.pictureBlocks }).tier, "B");
  assert.equal(slideTier({ ...base, smallPictures: TIER_RULES.smallPictures, blocks: TIER_RULES.pictureBlocks - 1 }).tier, "A");
});

test("the reason is short and an empty summary is tier A", () => {
  assert.equal(slideTier({}).tier, "A");
  assert.equal(slideTier(undefined as never).tier, "A");
  for (const s of fixture.slides) assert.ok(slideTier(s.summary).reason.length <= 80);
});

test("slideSummary counts words, text boxes, columns, pictures and tables", () => {
  const cols = [100, 400, 700].flatMap((x) => [200, 400, 600].map((y) => shapes.text(`Item ${x} ${y} with words`, x, y)));
  // The small picture sits beside the columns (one in a corner is a corner mark, cut out as artwork).
  const [three] = extractPptx(buildPptx([shapes.title("Three columns") + cols.join("") + shapes.picture(850, 450, 50, 50)]));
  assert.equal(three.summary.blocks, 10);
  assert.equal(three.summary.columns, 3);
  assert.equal(three.summary.pictures, 1);
  assert.equal(three.summary.smallPictures, 1);
  assert.equal(three.summary.words, 2 + 9 * 5);
  assert.equal(three.summary.table, false);
  assert.equal(slideTier(three.summary).tier, "B");

  const [table] = extractPptx(buildPptx([shapes.title("A table") + shapes.table(3, 3)]));
  assert.equal(table.summary.table, true);

  const grid = [100, 400, 700].flatMap((x) => [200, 400, 600].map((y) => shapes.card(`Card ${x}-${y}`, x, y, 200, 120)));
  const [cards] = extractPptx(buildPptx([shapes.title("Cards") + grid.join("")]));
  assert.equal(cards.summary.table, true);

  const [cover] = extractPptx(buildPptx([shapes.title("Hello") + shapes.picture(0, 0, 1000, 1000)]));
  assert.equal(slideTier(cover.summary).tier, "A");
});

test("slideTexts lists the original's texts, capped", () => {
  const items = [{ text: [{ text: "  A   b " }, { text: "\n" }, { text: "x".repeat(400) }] }, ...Array.from({ length: 300 }, (_, i) => ({ text: [{ text: `t${i}` }] }))];
  const out = slideTexts(items);
  assert.equal(out[0], "A b");
  assert.equal(out[1].length, 300);
  assert.equal(out.length, 200);
  assert.deepEqual(slideSummary([]), { words: 0, blocks: 0, columns: 0, pictures: 0, smallPictures: 0, table: false });
});
