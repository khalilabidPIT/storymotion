"use strict";
/**
 * Icons cut out of an original picture, for a redrawn diagram that keeps the real icons.
 *
 * A slide edit that redraws a picture marks each icon it does not redraw as
 *   <image data-ipx-crop="ASSET_ID" data-box="X Y W H" x=… y=… width=… height=…/>
 * (box in the picture's pixels). applyCrops cuts every box out of the original in headless
 * Chrome, tightens it to the icon's own pixels (the AI's box is approximate: label text next
 * to it is left out), makes the background transparent, and turns the element into
 * <image data-ipx-asset="ID"> with the crop as a new deck asset.
 */
const crypto = require("node:crypto");

/** Pixel size of a base64 PNG or JPEG, or null. */
function imageSize(b64) {
  let buf;
  try {
    buf = Buffer.from(String(b64).slice(0, 400000), "base64");
  } catch {
    return null;
  }
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  // 010: WebP (the transparent pictures of a lighter import): its first chunk carries the size.
  if (buf.length >= 25 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    const chunk = buf.toString("latin1", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
    if (chunk === "VP8 " && buf.length >= 30) return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

const CROP_TAG = /<image\b[^>]*\bdata-ipx-crop="[^"]*"[^>]*?(?:\/>|>\s*<\/image>|>)/g;

/** The crop requests in slide HTML: [{ tag, figureId, box: [x, y, w, h] }]. */
function cropRequests(html) {
  const out = [];
  for (const m of String(html).matchAll(CROP_TAG)) {
    const tag = m[0];
    const figureId = (tag.match(/\bdata-ipx-crop="([^"]*)"/) || [])[1];
    const box = ((tag.match(/\bdata-box="([^"]*)"/) || [])[1] || "").split(/[\s,]+/).map(Number);
    out.push({ tag, figureId, box: box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null });
  }
  return out;
}

/** Runs in the page: cut, tighten and clear the background of each box. */
/* istanbul ignore next */
async function cutInPage(src, boxes) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight;
  return boxes.map(([bx, by, bw, bh]) => {
    // Look around the box: the AI's box may be a little off.
    const pad = Math.max(bw, bh) * 0.35;
    const x0 = Math.max(0, Math.floor(bx - pad)), y0 = Math.max(0, Math.floor(by - pad));
    const x1 = Math.min(W, Math.ceil(bx + bw + pad)), y1 = Math.min(H, Math.ceil(by + bh + pad));
    const w = x1 - x0, h = y1 - y0;
    if (w < 2 || h < 2) return null;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, x0, y0, w, h, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h);
    const px = d.data;
    // Background: the most common colour on the region's border.
    const counts = new Map();
    const at = (x, y) => (y * w + x) * 4;
    const vote = (x, y) => { const i = at(x, y); const k = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4); counts.set(k, (counts.get(k) || 0) + 1); };
    for (let x = 0; x < w; x++) { vote(x, 0); vote(x, h - 1); }
    for (let y = 0; y < h; y++) { vote(0, y); vote(w - 1, y); }
    let bgKey = 0xfff, best = -1;
    for (const [k, n] of counts) if (n > best) { best = n; bgKey = k; }
    const bg = [((bgKey >> 8) & 15) * 17, ((bgKey >> 4) & 15) * 17, (bgKey & 15) * 17];
    const dist = new Float32Array(w * h);
    for (let p = 0; p < w * h; p++) dist[p] = Math.abs(px[p * 4] - bg[0]) + Math.abs(px[p * 4 + 1] - bg[1]) + Math.abs(px[p * 4 + 2] - bg[2]);
    const INK = 70, GAP = 2;
    // Ink blobs (pixels within GAP of each other belong together).
    const label = new Int32Array(w * h).fill(-1);
    const blobs = [];
    for (let p = 0; p < w * h; p++) {
      if (dist[p] < INK || label[p] !== -1) continue;
      const id = blobs.length;
      const blob = { sx: 0, sy: 0, n: 0, minX: w, minY: h, maxX: 0, maxY: 0 };
      const stack = [p];
      label[p] = id;
      while (stack.length) {
        const q = stack.pop();
        const qx = q % w, qy = (q - qx) / w;
        blob.sx += qx; blob.sy += qy; blob.n++;
        if (qx < blob.minX) blob.minX = qx; if (qx > blob.maxX) blob.maxX = qx;
        if (qy < blob.minY) blob.minY = qy; if (qy > blob.maxY) blob.maxY = qy;
        for (let dy = -GAP; dy <= GAP; dy++) for (let dx = -GAP; dx <= GAP; dx++) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const r = ny * w + nx;
          if (label[r] === -1 && dist[r] >= INK) { label[r] = id; stack.push(r); }
        }
      }
      blobs.push(blob);
    }
    // Keep the blobs centred in the AI's box (a little slack): the icon, not the label beside it.
    const slack = 0.12;
    const ix0 = bx - x0 - bw * slack, iy0 = by - y0 - bh * slack, ix1 = bx - x0 + bw * (1 + slack), iy1 = by - y0 + bh * (1 + slack);
    const keep = new Set();
    blobs.forEach((b, id) => {
      const cx = b.sx / b.n, cy = b.sy / b.n;
      if (b.n >= 4 && cx >= ix0 && cx <= ix1 && cy >= iy0 && cy <= iy1) keep.add(id);
    });
    if (!keep.size) return null;
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (const id of keep) { const b = blobs[id]; minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY); }
    minX = Math.max(0, minX - 2); minY = Math.max(0, minY - 2); maxX = Math.min(w - 1, maxX + 2); maxY = Math.min(h - 1, maxY + 2);
    const ow = maxX - minX + 1, oh = maxY - minY + 1;
    const o = document.createElement("canvas");
    o.width = ow; o.height = oh;
    const og = o.getContext("2d");
    const out = og.createImageData(ow, oh);
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      const p = (y + minY) * w + (x + minX), i = (y * ow + x) * 4;
      // Anti-aliased edges fade out; anything outside the kept blobs is cleared.
      const near = label[p] === -1 ? dist[p] >= 12 : keep.has(label[p]);
      out.data[i] = px[p * 4]; out.data[i + 1] = px[p * 4 + 1]; out.data[i + 2] = px[p * 4 + 2];
      out.data[i + 3] = near ? Math.min(255, Math.round(dist[p] * 2.2)) : 0;
    }
    og.putImageData(out, 0, 0);
    // Where the icon really is, in picture pixels.
    return { url: o.toDataURL("image/png"), box: [x0 + minX, y0 + minY, ow, oh] };
  });
}

/** Cut boxes out of pictures: jobs [{ figure, boxes }] → per job, a crop (or null) per box. */
async function cutIcons(jobs) {
  const puppeteer = require("puppeteer-core");
  const { findBrowser } = require("./pptx-export.cjs");
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, protocolTimeout: 60000 });
  try {
    const page = await browser.newPage();
    const out = [];
    for (const job of jobs) out.push(await page.evaluate(cutInPage, `data:${job.figure.mediaType};base64,${job.figure.data}`, job.boxes));
    return out;
  } finally {
    const proc = browser.process();
    await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    if (proc && proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
  }
}

/** Runs in the page: keep the part of a picture a slide shows (fractions cut off each side). */
/* istanbul ignore next */
async function cropInPage(src, crop, type, trim = false) {
  const img = new Image();
  img.src = src;
  await img.decode();
  let W = img.naturalWidth, H = img.naturalHeight, ox = 0, oy = 0;
  if (trim) {
    // A vector picture drawn on a whole page (LibreOffice draws an EMF on a letter page): keep the
    // drawing only, the box of the pixels that are neither transparent nor page white.
    const t = document.createElement("canvas");
    t.width = W; t.height = H;
    const tc = t.getContext("2d");
    tc.drawImage(img, 0, 0);
    const d = tc.getImageData(0, 0, W, H).data;
    let l = W, r = -1, top = H, b = -1;
    for (let yy = 0; yy < H; yy++) {
      for (let xx = 0; xx < W; xx++) {
        const i = (yy * W + xx) * 4;
        if (d[i + 3] < 10 || (d[i] > 248 && d[i + 1] > 248 && d[i + 2] > 248)) continue;
        if (xx < l) l = xx;
        if (xx > r) r = xx;
        if (yy < top) top = yy;
        if (yy > b) b = yy;
      }
    }
    if (r >= l && b >= top) { ox = l; oy = top; W = r - l + 1; H = b - top + 1; }
  }
  const x = ox + Math.round(W * crop.l), y = oy + Math.round(H * crop.t);
  const w = Math.max(1, Math.round(W * (1 - crop.l - crop.r))), h = Math.max(1, Math.round(H * (1 - crop.t - crop.b)));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, x, y, w, h, 0, 0, w, h);
  return c.toDataURL(type, 0.92);
}

/** Long side, in pixels, an SVG picture is drawn at. */
const SVG_RASTER_SIDE = 1600;

/**
 * An SVG with a pixel size on its root, so a browser draws it sharp at SVG_RASTER_SIDE on its
 * long side (Office SVGs often carry only a viewBox, which has no natural size). Unchanged
 * when it has no usable viewBox.
 */
function sizedSvg(svg) {
  const root = (svg.match(/<svg\b[^>]*>/) || [])[0];
  const box = root && root.match(/\bviewBox="\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)\s*"/);
  if (!box) return svg;
  const w = Number(box[1]), h = Number(box[2]);
  if (!(w > 0 && h > 0)) return svg;
  const k = SVG_RASTER_SIDE / Math.max(w, h);
  const sized = root.replace(/\s(width|height)="[^"]*"/g, "").replace(/^<svg\b/, `<svg width="${Math.round(w * k)}" height="${Math.round(h * k)}"`);
  return svg.replace(root, sized);
}

/**
 * Pictures of a PowerPoint ({ mediaType, data, crop?: { l, t, r, b } }) → per picture
 * { mediaType, data } of the part the slide shows (JPEG stays JPEG, anything else PNG), or
 * null. An SVG is drawn to PNG at SVG_RASTER_SIDE on its long side.
 */
async function cropPictures(figures) {
  const puppeteer = require("puppeteer-core");
  const { findBrowser } = require("./pptx-export.cjs");
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, protocolTimeout: 60000 });
  try {
    const page = await browser.newPage();
    const out = [];
    for (const f of figures) {
      const type = f.mediaType === "image/jpeg" ? "image/jpeg" : "image/png";
      const source = f.mediaType === "image/svg+xml" ? Buffer.from(sizedSvg(Buffer.from(f.data, "base64").toString("utf8")), "utf8").toString("base64") : f.data;
      try {
        const url = await page.evaluate(cropInPage, `data:${f.mediaType};base64,${source}`, f.crop || { l: 0, t: 0, r: 0, b: 0 }, type, !!f.trim);
        const data = url.slice(url.indexOf(",") + 1);
        out.push(data ? { mediaType: type, data } : null);
      } catch {
        out.push(null);
      }
    }
    return out;
  } finally {
    const proc = browser.process();
    await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    if (proc && proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
  }
}

// ---------------------------------------------------------------------------------------------
// 010-lighter-checked-imports (research R1): pictures stored at most about 1.5 × the largest size
// they are shown at, on the deck's 1600×900 stage, in a compact format.

const STAGE = { w: 1600, h: 900 };
const SHRINK = { factor: 1.5, minSide: 256, maxSide: 2400, lighter: 0.9, jpeg: 0.85, webp: 0.9, fewColours: 256 };

/**
 * The size to store a picture at: 1.5 × its largest frame (frames in % of the slide), or, with no
 * frame, 1.5 × the area its `share` of the slide gives it with its own proportions. The long side
 * stays within 256 to 2400 px. Null when the picture is already that small or smaller (it is kept
 * as it is, never enlarged) or when nothing is known about where it is shown.
 */
function targetSize({ width, height }, frames = [], share = 0) {
  if (!(width > 0 && height > 0)) return null;
  const shown = (frames || [])
    .filter((f) => f && f.w > 0 && f.h > 0)
    .map((f) => ({ w: (f.w / 100) * STAGE.w, h: (f.h / 100) * STAGE.h }));
  if (!shown.length && share > 0) {
    const area = Math.min(1, share) * STAGE.w * STAGE.h;
    const w = Math.sqrt(area * (width / height));
    shown.push({ w, h: w / (width / height) });
  }
  if (!shown.length) return null;
  // Cover the largest frame at 1.5 × (a picture stretched to its frame needs both sides).
  let scale = Math.max(...shown.map((s) => Math.max((SHRINK.factor * s.w) / width, (SHRINK.factor * s.h) / height)));
  const long = Math.max(width, height);
  scale = Math.max(scale, SHRINK.minSide / long);
  scale = Math.min(scale, SHRINK.maxSide / long);
  if (scale >= 1) return null;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The format to store a picture in: transparency → WebP, few colours (line art) → PNG, photo → JPEG. */
function pictureFormat({ alpha, colours, animated }) {
  if (animated) return "keep";
  if (alpha) return "image/webp";
  return colours <= SHRINK.fewColours ? "image/png" : "image/jpeg";
}

/** True when a re-encode is not at least 10% lighter than the original (the original is kept). */
function keepOriginal(before, after) {
  return !(after > 0) || after > before * SHRINK.lighter;
}

/** True for a GIF with more than one frame (resizing it would drop the animation). */
function isAnimatedGif(b64) {
  let buf;
  try {
    buf = Buffer.from(String(b64), "base64");
  } catch {
    return false;
  }
  if (buf.toString("latin1", 0, 3) !== "GIF") return false;
  let frames = 0;
  for (let i = buf.indexOf(Buffer.from([0x21, 0xf9, 0x04])); i !== -1; i = buf.indexOf(Buffer.from([0x21, 0xf9, 0x04]), i + 3)) {
    if (++frames > 1) return true;
  }
  return false;
}

/** Runs in the page: whether the picture has transparent pixels, and how many colours it has. */
/* istanbul ignore next */
async function probeInPage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight;
  // Transparency: on a copy at most 512 px on its long side (a soft edge survives the scaling).
  const k = Math.min(1, 512 / Math.max(W, H));
  const a = document.createElement("canvas");
  a.width = Math.max(1, Math.round(W * k)); a.height = Math.max(1, Math.round(H * k));
  const ag = a.getContext("2d", { willReadFrequently: true });
  ag.drawImage(img, 0, 0, a.width, a.height);
  const ad = ag.getImageData(0, 0, a.width, a.height).data;
  let alpha = false;
  for (let i = 3; i < ad.length; i += 4) if (ad[i] < 250) { alpha = true; break; }
  // Colours: a 64 × 64 nearest-neighbour sample (no smoothing, so no blended colours appear).
  const s = document.createElement("canvas");
  s.width = 64; s.height = 64;
  const sg = s.getContext("2d", { willReadFrequently: true });
  sg.imageSmoothingEnabled = false;
  sg.drawImage(img, 0, 0, 64, 64);
  const sd = sg.getImageData(0, 0, 64, 64).data;
  const seen = new Set();
  for (let i = 0; i < sd.length && seen.size <= 256; i += 4) seen.add((sd[i] << 16) | (sd[i + 1] << 8) | sd[i + 2]);
  return { width: W, height: H, alpha, colours: seen.size };
}

/** Runs in the page: the picture at width × height, encoded as `type` (base64, no prefix). */
/* istanbul ignore next */
async function encodeInPage(src, width, height, type, quality) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, width, height); }
  g.drawImage(img, 0, 0, width, height);
  const url = c.toDataURL(type, quality);
  // A browser that cannot encode the type answers PNG: report nothing rather than the wrong type.
  return url.startsWith(`data:${type};base64,`) ? url.slice(url.indexOf(",") + 1) : "";
}

/** One headless page for a batch of pictures (the same browser `cropPictures` uses). */
async function withPage(work) {
  const puppeteer = require("puppeteer-core");
  const { findBrowser } = require("./pptx-export.cjs");
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, protocolTimeout: 60000 });
  try {
    return await work(await browser.newPage());
  } finally {
    const proc = browser.process();
    await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
    if (proc && proc.exitCode === null && !proc.killed) proc.kill("SIGKILL");
  }
}

/**
 * Shrink the pictures of an import in place (research R1). Figures sharing an id are one picture,
 * sized for its largest frame, and all get the same new data. Untouched: a slide's own picture
 * (`page`, for the AI only), animated GIFs, pictures already small enough, and any re-encode that
 * is not at least 10% lighter. Artwork cut-outs (`artwork`) are already sized: only re-encoded.
 * Returns { figures, stats: { pictures, reduced, kept, bytesBefore, bytesAfter } }; without a
 * browser the figures are unchanged (the caller catches the error).
 */
async function shrinkPictures(figures, { page: usePage = withPage } = {}) {
  const groups = new Map();
  for (const f of figures || []) {
    if (!f || f.page || !f.id || typeof f.data !== "string") continue;
    if (!groups.has(f.id)) groups.set(f.id, []);
    groups.get(f.id).push(f);
  }
  const stats = { pictures: groups.size, reduced: 0, kept: 0, bytesBefore: 0, bytesAfter: 0 };
  if (!groups.size) return { figures, stats };
  await usePage(async (page) => {
    for (const group of groups.values()) {
      const first = group[0];
      const before = Math.floor((first.data.length * 3) / 4);
      stats.bytesBefore += before;
      let next = null;
      try {
        if (first.mediaType === "image/gif" && isAnimatedGif(first.data)) throw new Error("keep");
        const src = `data:${first.mediaType};base64,${first.data}`;
        const probe = await page.evaluate(probeInPage, src);
        const type = pictureFormat(probe);
        const size = group.some((f) => f.artwork) ? null : targetSize(probe, group.map((f) => f.frame), Math.max(...group.map((f) => Number(f.share) || 0)));
        if (type !== "keep" && (size || first.artwork)) {
          const { width, height } = size || probe;
          const quality = type === "image/jpeg" ? SHRINK.jpeg : SHRINK.webp;
          const data = await page.evaluate(encodeInPage, src, width, height, type, quality);
          if (!keepOriginal(before, Math.floor((data.length * 3) / 4))) next = { mediaType: type, data };
        }
      } catch {
        next = null;
      }
      if (next) {
        for (const f of group) Object.assign(f, next);
        stats.reduced++;
        stats.bytesAfter += Math.floor((next.data.length * 3) / 4);
      } else {
        stats.kept++;
        stats.bytesAfter += before;
      }
    }
  });
  return { figures, stats };
}

/**
 * Turn the crop requests in the edited slides into deck assets.
 * Returns { slides, assets: { id: dataUrl }, notes }.
 */
async function applyCrops(slides, figures, cut = cutIcons) {
  const byId = new Map((figures || []).filter((f) => f.id && f.data).map((f) => [f.id, f]));
  const requests = slides.map(cropRequests);
  if (!requests.some((r) => r.length)) return { slides, assets: {}, notes: [] };
  const jobs = new Map();
  for (const r of requests.flat()) {
    const figure = byId.get(r.figureId);
    if (!figure || !r.box) continue;
    if (!jobs.has(figure.id)) jobs.set(figure.id, { figure, reqs: [] });
    jobs.get(figure.id).reqs.push(r);
  }
  const crops = new Map(); // tag → crop
  let failed = false;
  if (jobs.size) {
    try {
      const list = [...jobs.values()];
      const results = await cut(list.map((j) => ({ figure: j.figure, boxes: j.reqs.map((r) => r.box) })));
      list.forEach((j, n) => j.reqs.forEach((r, k) => { if (results[n] && results[n][k]) crops.set(r.tag, results[n][k]); }));
    } catch {
      failed = true;
    }
  }
  const assets = {};
  let missing = 0;
  const out = slides.map((html, s) => {
    let next = html;
    for (const r of requests[s]) {
      const crop = crops.get(r.tag);
      if (!crop) { missing++; next = next.replace(r.tag, ""); continue; }
      const id = `${r.figureId}-icon-${crypto.createHash("sha1").update(crop.url).digest("hex").slice(0, 10)}`;
      assets[id] = crop.url;
      let tag = r.tag.replace(/\s*data-ipx-crop="[^"]*"/, ` data-ipx-asset="${id}"`).replace(/\s*data-box="[^"]*"/, "");
      // Drawn in the picture's own pixels (x/y/width/height = its box): move it onto the icon as found.
      const attr = (n) => Number((tag.match(new RegExp(`\\s${n}="([^"]*)"`)) || [])[1]);
      if (r.box.every((v, i) => Math.abs(attr(["x", "y", "width", "height"][i]) - v) <= 1)) {
        ["x", "y", "width", "height"].forEach((n, i) => { tag = tag.replace(new RegExp(`(\\s${n}=")[^"]*(")`), `$1${Math.round(crop.box[i])}$2`); });
      }
      next = next.replace(r.tag, tag);
    }
    return next;
  });
  const notes = missing ? [failed ? "The icons could not be cut out of the original picture; they are missing from the redrawn diagram." : `${missing} icon${missing === 1 ? "" : "s"} could not be found in the original picture and ${missing === 1 ? "is" : "are"} missing from the redrawn diagram.`] : [];
  return { slides: out, assets, notes };
}

module.exports = { imageSize, cropRequests, applyCrops, cutIcons, cropPictures, sizedSvg, targetSize, pictureFormat, keepOriginal, isAnimatedGif, shrinkPictures };
