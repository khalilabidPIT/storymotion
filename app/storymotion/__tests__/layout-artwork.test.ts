import assert from "node:assert/strict";
import test from "node:test";
import { artworkBoxes, keyOutBackground, withLayoutArtwork } from "../rich/layoutArtwork.ts";
import { ART_LAYER } from "../rich/originals.ts";

// Blind review fix C: the template's small pictures (social icons, badge logos) are cut from the
// layout's text-free preview and laid over the generated slide.

const layout = {
  id: "Lend", name: "End slide", purpose: "", kinds: ["closing"], preview: "/api/templates/t/files/abc",
  areas: [
    { kind: "picture" as const, x: 96, y: 8, w: 3, h: 5 },
    { kind: "decoration" as const, x: 67, y: 0, w: 33, h: 100 },
    { kind: "decoration" as const, x: 73, y: 81, w: 3, h: 5, picture: true },
    { kind: "picture" as const, x: 50, y: 0, w: 50, h: 100 },
    { kind: "decoration" as const, x: 101, y: 10, w: 3, h: 5, picture: true },
  ],
};

test("artwork boxes: small pictures and picture decorations on the slide; never big photos, shapes or off-slide items", () => {
  assert.deepEqual(artworkBoxes(layout).map((b) => [b.x, b.y]), [[96, 8], [73, 81]]);
});

test("key out: the crop's border colour becomes transparent; an empty crop reports nothing left", () => {
  // 4×4 blue crop with a white 2×2 icon in the middle.
  const w = 4, h = 4;
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([0, 87, 171, 255], i * 4);
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]]) px.set([255, 255, 255, 255], (y * w + x) * 4);
  const share = keyOutBackground(px, w, h);
  assert.equal(px[3], 0, "a border pixel is transparent");
  assert.equal(px[(1 * w + 1) * 4 + 3], 255, "the icon stays opaque");
  assert.equal(share, 0.25);
  const flat = new Uint8ClampedArray(w * h * 4).fill(200);
  assert.equal(keyOutBackground(flat, w, h), 0, "a flat stand-in leaves nothing");
});

test("withLayoutArtwork: assets per layout, one layer over the slide at the boxes' places; applied once", () => {
  const deck: any = { title: "D", templateId: "t", slides: [{ id: "s1", title: "A", status: "ready", html: "<h1>A</h1>", layoutId: "Lend" }], assets: {} };
  const cuts = [{ x: 73, y: 81, w: 3, h: 5, data: "AAAA" }];
  const out: any = withLayoutArtwork(deck, "s1", "Lend", cuts);
  assert.equal(out.assets["lay-Lend-1"], "data:image/png;base64,AAAA");
  assert.ok(out.slides[0].html.includes(ART_LAYER));
  assert.match(out.slides[0].html, /data-ipx-asset="lay-Lend-1"[^>]*left:73%;top:81%;width:3%;height:5%/);
  assert.equal(withLayoutArtwork(out, "s1", "Lend", cuts), out, "a slide with a layer is left alone");
  assert.equal(withLayoutArtwork(deck, "s1", "Lend", []), deck);
});
