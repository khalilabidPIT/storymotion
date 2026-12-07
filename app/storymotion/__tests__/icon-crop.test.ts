import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { imageSize, cropRequests, applyCrops, cutIcons } = require("../../../server/icon-crop.cjs");
const { findBrowser } = require("../../../server/pptx-export.cjs");

/** A minimal RGB PNG: white, with dark rectangles [x, y, w, h]. */
function png(width: number, height: number, rects: number[][]): string {
  const raw = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0;
  for (const [rx, ry, rw, rh] of rects) {
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) {
      const i = y * (width * 3 + 1) + 1 + x * 3;
      raw[i] = 20; raw[i + 1] = 40; raw[i + 2] = 110;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

test("imageSize reads PNG and JPEG headers", () => {
  assert.deepEqual(imageSize(png(120, 60, [])), { width: 120, height: 60 });
  // SOI, APP0 (16 bytes), SOF0 with height 900 and width 1600.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x84, 0x06, 0x40, 0x03]);
  assert.deepEqual(imageSize(jpeg.toString("base64")), { width: 1600, height: 900 });
  assert.equal(imageSize("bm90IGFuIGltYWdl"), null);
});

test("crop requests are read from the redrawn SVG", () => {
  const html = '<svg viewBox="0 0 800 450"><g><image data-ipx-crop="k-image31" data-box="10 20 30 28" x="10" y="20" width="30" height="28"/><text>Ordering</text></g><image data-ipx-crop="k-image31" data-box="bad" x="0" y="0" width="1" height="1"></image></svg>';
  const reqs = cropRequests(html);
  assert.equal(reqs.length, 2);
  assert.deepEqual(reqs[0].box, [10, 20, 30, 28]);
  assert.equal(reqs[0].figureId, "k-image31");
  assert.equal(reqs[1].box, null);
});

test("applyCrops turns crops into deck assets, moves each icon onto its found box, and explains missing ones", async () => {
  const figures = [{ id: "k-image31", name: "image31.png", data: png(10, 10, []), mediaType: "image/png" }];
  const html = '<svg viewBox="0 0 800 450"><image data-ipx-crop="k-image31" data-box="10 20 30 28" x="10" y="20" width="30" height="28"/><image data-ipx-crop="k-image31" data-box="100 100 20 20" x="5" y="5" width="9" height="9"/><image data-ipx-crop="k-image31" data-box="300 300 20 20" x="300" y="300" width="20" height="20"/></svg>';
  const fake = async (jobs: Array<{ boxes: number[][] }>) => jobs.map((j) => j.boxes.map((b) => (b[0] === 300 ? null : { url: `data:image/png;base64,${b[0]}`, box: [b[0] + 2, b[1] + 3, 24, 22] })));
  const out = await applyCrops([html], figures, fake);
  const ids = Object.keys(out.assets);
  assert.equal(ids.length, 2);
  assert.ok(ids.every((id) => /^k-image31-icon-[0-9a-f]{10}$/.test(id)));
  assert.doesNotMatch(out.slides[0], /data-ipx-crop|data-box/);
  assert.match(out.slides[0], new RegExp(`<image data-ipx-asset="${ids[0]}" x="12" y="23" width="24" height="22"/>`), "drawn in picture pixels: moved onto the icon as found");
  assert.match(out.slides[0], new RegExp(`<image data-ipx-asset="${ids[1]}" x="5" y="5" width="9" height="9"/>`), "drawn in other coordinates: left where the AI put it");
  assert.deepEqual(out.notes, ["1 icon could not be found in the original picture and is missing from the redrawn diagram."]);
  const broken = await applyCrops([html], figures, async () => { throw new Error("no browser"); });
  assert.doesNotMatch(broken.slides[0], /<image/);
  assert.match(broken.notes[0], /could not be cut out/);
  const none = await applyCrops(["<p>x</p>"], figures, fake);
  assert.deepEqual(none, { slides: ["<p>x</p>"], assets: {}, notes: [] });
});

let browser: string | null = null;
try {
  browser = findBrowser();
} catch {
  browser = null;
}

test("real cut: a loose box is tightened to the icon, leaving out its label", { skip: browser ? false : "no Chromium-based browser installed" }, async () => {
  // Icon: a 20×20 square at (10,20). Label: letter-like bars from x=40.
  const data = png(120, 60, [[10, 20, 20, 20], [40, 24, 3, 12], [46, 24, 3, 12], [52, 24, 3, 12], [58, 24, 3, 12]]);
  const [[crop]] = await cutIcons([{ figure: { mediaType: "image/png", data }, boxes: [[6, 15, 30, 28]] }]);
  assert.ok(crop.url.startsWith("data:image/png;base64,"));
  assert.deepEqual(crop.box, [8, 18, 24, 24]);
});

test("real crop: a picture keeps only the part its slide shows", { skip: browser ? false : "no Chromium-based browser installed" }, async () => {
  const { cropPictures } = require("../../../server/icon-crop.cjs");
  const [out] = await cropPictures([{ mediaType: "image/png", data: png(200, 100, [[0, 0, 200, 12]]), crop: { l: 0.1, t: 0.12, r: 0, b: 0.06 } }]);
  assert.equal(out.mediaType, "image/png");
  assert.deepEqual(imageSize(out.data), { width: 180, height: 82 });
});

// ---------------------------------------------------------------------------------------------
// 010-lighter-checked-imports, US1: pictures stored at most about 1.5 × their largest shown size.

/** An RGBA PNG from a pixel function (x, y) → [r, g, b, a]. */
function rgbaPng(width: number, height: number, pixel: (x: number, y: number) => number[]): string {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), body])) >>> 0);
    return Buffer.concat([len, Buffer.from(type), body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

/** A frame in % of the slide that shows `px` × `py` stage pixels (1600×900 stage). */
const frameOf = (px: number, py: number) => ({ x: 10, y: 10, w: (px / 1600) * 100, h: (py / 900) * 100 });

test("010 targetSize: 1.5 × the largest frame, the larger of two frames wins, clamped", () => {
  const { targetSize } = require("../../../server/icon-crop.cjs");
  assert.deepEqual(targetSize({ width: 2000, height: 2000 }, [frameOf(320, 320)]), { width: 480, height: 480 });
  assert.deepEqual(targetSize({ width: 2000, height: 2000 }, [frameOf(200, 200), frameOf(320, 320)]), { width: 480, height: 480 });
  assert.deepEqual(targetSize({ width: 2000, height: 1000 }, [frameOf(320, 160)]), { width: 480, height: 240 }, "a cropped picture: its own size and its frame");
  // Never under 256 px on the long side (an icon stays sharp), never over 2400 px.
  assert.deepEqual(targetSize({ width: 2000, height: 2000 }, [frameOf(40, 40)]), { width: 256, height: 256 });
  assert.deepEqual(targetSize({ width: 8000, height: 4000 }, [frameOf(1600, 800)]), { width: 2400, height: 1200 });
  // Never larger than the original: already small enough → null (kept as it is).
  assert.equal(targetSize({ width: 300, height: 300 }, [frameOf(320, 320)]), null);
  assert.equal(targetSize({ width: 200, height: 200 }, [frameOf(40, 40)]), null, "under 256 already: not enlarged");
  // No frame: the share of the slide's area, with the picture's own proportions.
  const byShare = targetSize({ width: 3000, height: 3000 }, [], 0.04);
  assert.ok(byShare && byShare.width === byShare.height && Math.abs(byShare.width - Math.round(1.5 * Math.sqrt(0.04 * 1600 * 900))) <= 1);
  assert.equal(targetSize({ width: 3000, height: 3000 }, [], 0), null, "nothing known about its size: kept");
});

test("010 pictureFormat and keepOriginal: transparency → WebP, few colours → PNG, photo → JPEG", () => {
  const { pictureFormat, keepOriginal } = require("../../../server/icon-crop.cjs");
  assert.equal(pictureFormat({ alpha: true, colours: 300 }), "image/webp");
  assert.equal(pictureFormat({ alpha: false, colours: 12 }), "image/png");
  assert.equal(pictureFormat({ alpha: false, colours: 256 }), "image/png");
  assert.equal(pictureFormat({ alpha: false, colours: 257 }), "image/jpeg");
  assert.equal(pictureFormat({ alpha: false, colours: 999, animated: true }), "keep");
  assert.equal(keepOriginal(1000, 950), true, "not 10% lighter");
  assert.equal(keepOriginal(1000, 900), false);
  assert.equal(keepOriginal(1000, 0), true, "nothing encoded");
});

test("010 imageSize reads WebP (VP8X, VP8, VP8L); isAnimatedGif tells a moving GIF", () => {
  const { isAnimatedGif } = require("../../../server/icon-crop.cjs");
  const riff = (chunk: string, body: Buffer) => {
    const head = Buffer.alloc(20);
    head.write("RIFF", 0);
    head.writeUInt32LE(12 + body.length, 4);
    head.write("WEBP", 8);
    head.write(chunk, 12);
    head.writeUInt32LE(body.length, 16);
    return Buffer.concat([head, body]).toString("base64");
  };
  const x = Buffer.alloc(10);
  x[0] = 0x10;
  x.writeUIntLE(640 - 1, 4, 3);
  x.writeUIntLE(480 - 1, 7, 3);
  assert.deepEqual(imageSize(riff("VP8X", x)), { width: 640, height: 480 });
  const lossy = Buffer.alloc(10);
  lossy.set([0x9d, 0x01, 0x2a], 3);
  lossy.writeUInt16LE(300, 6);
  lossy.writeUInt16LE(200, 8);
  assert.deepEqual(imageSize(riff("VP8 ", lossy)), { width: 300, height: 200 });
  const lossless = Buffer.alloc(5);
  lossless[0] = 0x2f;
  lossless.writeUInt32LE(((120 - 1) & 0x3fff) | (((90 - 1) & 0x3fff) << 14), 1);
  assert.deepEqual(imageSize(riff("VP8L", lossless)), { width: 120, height: 90 });
  const frame = Buffer.from([0x21, 0xf9, 0x04, 0, 0, 0, 0, 0, 0x2c]);
  const gif = (n: number) => Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(7), ...Array.from({ length: n }, () => frame)]).toString("base64");
  assert.equal(isAnimatedGif(gif(1)), false);
  assert.equal(isAnimatedGif(gif(3)), true);
  assert.equal(isAnimatedGif(rgbaPng(2, 2, () => [0, 0, 0, 255])), false);
});

test("010 real shrink: photos, logos, small pictures, artwork, slide pictures and shared ids", { skip: browser ? false : "no Chromium-based browser installed" }, async () => {
  const { shrinkPictures } = require("../../../server/icon-crop.cjs");
  let seed = 7;
  const rnd = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >>> 16) & 255;
  };
  const photo = rgbaPng(1200, 1200, () => [rnd(), rnd(), rnd(), 255]);
  // A detailed emblem on a transparent background (a flat one compresses so well as PNG that WebP
  // is not 10% lighter, and it is rightly kept).
  const logo = rgbaPng(400, 400, (x, y) => ((x - 200) ** 2 + (y - 200) ** 2 < 150 ** 2 ? [rnd(), 88, rnd(), 255] : [0, 0, 0, 0]));
  const small = rgbaPng(300, 300, (x) => [x % 256, 40, 90, 255]);
  const cropped = rgbaPng(1000, 500, () => [rnd(), rnd(), rnd(), 255]);
  const figures: any[] = [
    { id: "photo", mediaType: "image/png", data: photo, frame: frameOf(160, 160) },
    { id: "photo", mediaType: "image/png", data: photo, frame: frameOf(320, 320) },
    { id: "logo", mediaType: "image/png", data: logo, frame: frameOf(80, 80) },
    { id: "small", mediaType: "image/png", data: small, frame: frameOf(320, 320) },
    { id: "art", mediaType: "image/png", data: logo, frame: frameOf(40, 40), artwork: true },
    { id: "page", mediaType: "image/jpeg", data: photo, page: true },
    { id: "cropped", mediaType: "image/png", data: cropped, frame: frameOf(320, 160) },
  ];
  const { stats } = await shrinkPictures(figures);
  const [photo1, photo2, logoOut, smallOut, artOut, pageOut, croppedOut] = figures;
  // A photo: JPEG, sized for its largest frame (320 → 480), the same data on both slides.
  assert.equal(photo1.mediaType, "image/jpeg");
  assert.deepEqual(imageSize(photo1.data), { width: 480, height: 480 });
  assert.equal(photo2.data, photo1.data);
  // A transparent logo: WebP with its alpha, at the 256 px minimum.
  assert.equal(logoOut.mediaType, "image/webp");
  assert.deepEqual(imageSize(logoOut.data), { width: 256, height: 256 });
  const webp = Buffer.from(logoOut.data, "base64");
  assert.ok(webp.includes(Buffer.from("ALPH")) || webp.includes(Buffer.from("VP8L")), "keeps its transparency");
  // Already small enough: untouched.
  assert.equal(smallOut.data, small);
  assert.equal(smallOut.mediaType, "image/png");
  // Artwork: never resized (only re-encoded when that is 10% lighter).
  assert.deepEqual(imageSize(artOut.data), { width: 400, height: 400 });
  // The slide's own picture (AI only): untouched.
  assert.equal(pageOut.data, photo);
  // A cropped picture: its own size and its frame.
  assert.deepEqual(imageSize(croppedOut.data), { width: 480, height: 240 });
  assert.equal(stats.pictures, 5, "photo, logo, small, art, cropped: each id once, the page not counted");
  assert.ok(stats.reduced >= 3 && stats.bytesAfter < stats.bytesBefore);
  assert.deepEqual(Object.keys(stats).sort(), ["bytesAfter", "bytesBefore", "kept", "pictures", "reduced"]);
});
