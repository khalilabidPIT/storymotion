import assert from "node:assert/strict";
import test from "node:test";
import { canRebuild, cutAssetId, pageFigure, withOriginalArtwork } from "../rich/originals.ts";
import { applyRichEvent, emptyRichDeck } from "../rich/deck.ts";
import type { RichDeck } from "../rich/shell.ts";

// 011-import-charts-logos: "Rebuild as original" in the editor.
const deck = (over: Partial<RichDeck> = {}): RichDeck => ({
  title: "D", templateId: "t", source: { kind: "pptx", fileName: "a.pptx" }, assets: { old: "data:image/png;base64,AAAA" },
  slides: [
    { id: "s1", title: "One", status: "ready", n: 2, tier: "B", figures: [{ id: "old", name: "image1.png", share: 0.01 }] },
    { id: "s2", title: "Two", status: "ready", n: 3, figures: [{ id: "art", name: "artwork-3-1.png", share: 0.01, artwork: true }] },
  ],
  ...over,
} as RichDeck);
const cut = { n: 2, id: "a1", x: 25, y: 62.8, w: 10.2, h: 2.9, data: "iVBORw0KGgo" };

test("cut-outs become original pictures of the slide, with their place", () => {
  const next = withOriginalArtwork(deck(), "s1", 2, [cut]);
  const id = cutAssetId(2, cut);
  assert.equal(next.assets![id], "data:image/png;base64,iVBORw0KGgo");
  assert.equal(next.assets!.old, "data:image/png;base64,AAAA");
  const figs = next.slides[0].figures!;
  assert.equal(figs.length, 2);
  assert.deepEqual(figs[1], { id, name: "artwork-2-1.png", share: (10.2 * 2.9) / 10000, artwork: true, frame: { x: 25, y: 62.8, w: 10.2, h: 2.9 } });
});

test("a slide that already has artwork, or no cut-outs, is left as it is", () => {
  const d = deck();
  assert.equal(withOriginalArtwork(d, "s2", 3, [cut]), d);
  assert.equal(withOriginalArtwork(d, "s1", 2, []), d);
  assert.equal(withOriginalArtwork(d, "nope", 2, [cut]), d);
});

test("only imported PowerPoint slides with a source number can be rebuilt", () => {
  const d = deck();
  assert.equal(canRebuild(d, d.slides[0]), true);
  assert.equal(canRebuild(d, { ...d.slides[0], n: undefined }), false);
  assert.equal(canRebuild(d, { ...d.slides[0], original: { fileName: "a.pptx", n: 2, label: 2 } }), false);
  assert.equal(canRebuild(deck({ source: { kind: "story", story: "x" } }), d.slides[0]), false);
  assert.equal(canRebuild(d, undefined), false);
});

test("the slide picture is a page figure the server reads as the slide's picture", () => {
  const p = pageFigure(4, "/9j/AAA");
  assert.equal(p.page, true);
  assert.match(p.name, /^slide-\d+\.jpg$/);
});

test("the plan keeps each imported slide's source number", () => {
  const d = applyRichEvent(emptyRichDeck("T", "t"), { type: "plan", title: "T", slides: [{ id: "s1", title: "A", n: 5 }, { id: "s2", title: "B" }] });
  assert.equal(d.slides[0].n, 5);
  assert.equal("n" in d.slides[1], false);
});

test("a faithful slide gets its drawn logos laid over at their places, once", async () => {
  const { withArtworkOverlay, ART_LAYER } = await import("../rich/originals.ts");
  const d = deck({ slides: [{ id: "s1", title: "One", status: "ready", n: 2, tier: "A", html: "<div>x</div>", figures: [] }] } as Partial<RichDeck>);
  const next = withArtworkOverlay(d, "s1", 2, [cut]);
  const html = next.slides[0].html!;
  assert.ok(html.startsWith("<div>x</div>"));
  assert.ok(html.includes(ART_LAYER));
  assert.match(html, /<img data-ipx-asset="orig-s2-a1" alt="" style="position:absolute;left:25%;top:62.8%;width:10.2%;height:2.9%;object-fit:contain">/);
  assert.equal(next.slides[0].figures!.length, 1);
  assert.equal(withArtworkOverlay(next, "s1", 2, [cut]), next, "never twice");
  const redesign = deck({ slides: [{ id: "s1", title: "One", status: "ready", n: 2, tier: "B", html: "<div/>", figures: [] }] } as Partial<RichDeck>);
  assert.equal(withArtworkOverlay(redesign, "s1", 2, [cut]), redesign, "a redesign has another layout");
});

test("a drawn cut-out is not laid over a picture the slide already shows there", async () => {
  const { cutsClearOf } = await import("../rich/originals.ts");
  const at = (id: string, x: number, y: number, w: number, h: number) => ({ n: 4, id, x, y, w, h, data: "QQ==" });
  // Slide 4 of the walkthrough deck: the drawn cylinder (cut-out) and the PLATON logo the AI
  // placed inside it (in % of the slide).
  const cylinder = at("a1", 37, 42, 7.5, 13.3);
  const corner = at("a5", 94, 1.5, 3.5, 4.2);
  const icon = at("a6", 13, 48, 1.7, 4.8);
  const platon = { x: 39, y: 46.8, w: 4, h: 5 };
  // The logo lies wholly inside the cylinder: the cylinder is left out (the slide's picture wins).
  assert.deepEqual(cutsClearOf([cylinder, corner, icon], [platon]).map((c) => c.id), ["a5", "a6"]);
  // A picture that only touches a cut-out (under 30% of the smaller one) does not remove it.
  assert.deepEqual(cutsClearOf([corner], [{ x: 97, y: 5, w: 3, h: 3 }]).map((c) => c.id), ["a5"]);
  // No pictures drawn: every cut-out stays.
  assert.equal(cutsClearOf([cylinder, corner], []).length, 2);
});
