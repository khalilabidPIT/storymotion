import assert from "node:assert/strict";
import test from "node:test";
import { b64Bytes, boxToPixels, cutSize, fitPictures, matte, SLIDE_PICTURE_WIDTH, trimBounds } from "../rich/slidePictures.ts";

// 009-faithful-futuristic-import (T024): the pure parts of the slide pictures and cut-outs.

test("boxToPixels: % of the page → whole pixels, outward and clamped", () => {
  assert.deepEqual(boxToPixels({ x: 10, y: 20, w: 5, h: 6 }, 3200, 1800), { sx: 320, sy: 360, sw: 160, sh: 108 });
  assert.deepEqual(boxToPixels({ x: 10.01, y: 0, w: 0.02, h: 1 }, 1000, 1000), { sx: 100, sy: 0, sw: 1, sh: 10 });
  assert.deepEqual(boxToPixels({ x: 10.05, y: 0, w: 0.1, h: 1 }, 1000, 1000), { sx: 100, sy: 0, sw: 2, sh: 10 });
  assert.deepEqual(boxToPixels({ x: 98, y: 98, w: 5, h: 5 }, 100, 100), { sx: 98, sy: 98, sw: 2, sh: 2 });
});

test("matte: recovers colour and transparency from the drawings on white and on black", () => {
  // Pixel 1: opaque red. Pixel 2: nothing. Pixel 3: half-transparent blue (a = 0.5).
  const light = new Uint8ClampedArray([255, 0, 0, 255, 255, 255, 255, 255, 128, 128, 255, 255]);
  const dark = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 128, 255]);
  const out = matte(light, dark);
  assert.deepEqual([...out.slice(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...out.slice(4, 8)], [0, 0, 0, 0]);
  assert.ok(Math.abs(out[11] - 128) <= 2, `alpha ${out[11]}`);
  assert.ok(out[10] >= 250, `blue ${out[10]}`);
});

test("trimBounds: the tight box of what shows, or null", () => {
  const w = 4, h = 3;
  const rgba = new Uint8ClampedArray(w * h * 4);
  rgba[(1 * w + 1) * 4 + 3] = 255;
  rgba[(2 * w + 2) * 4 + 3] = 200;
  assert.deepEqual(trimBounds(rgba, w, h), { x: 1, y: 1, w: 2, h: 2 });
  assert.equal(trimBounds(new Uint8ClampedArray(w * h * 4), w, h), null);
});

test("cutSize: scaled down to the long-side cap, never up", () => {
  assert.deepEqual(cutSize(2400, 600), { w: 1200, h: 300 });
  assert.deepEqual(cutSize(300, 200), { w: 300, h: 200 });
  assert.deepEqual(cutSize(500, 1000, 100), { w: 50, h: 100 });
  assert.equal(SLIDE_PICTURE_WIDTH, 1280);
});

test("fitPictures: cut-outs first, then slide pictures from the first slide; the last ones go", () => {
  const big = "A".repeat(4000); // 3000 bytes
  const pages = [{ n: 3, data: big }, { n: 1, data: big }, { n: 2, data: big }];
  const cuts = [{ data: "A".repeat(400) }];
  const fit = fitPictures(pages, cuts, 7000);
  assert.equal(fit.cuts.length, 1);
  assert.deepEqual(fit.pages.map((p) => p.n), [1, 2]);
  assert.equal(b64Bytes("AAAA"), 3);
});
