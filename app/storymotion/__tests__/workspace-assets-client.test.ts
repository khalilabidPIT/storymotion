import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { bytesToDataUrl, dataUrlToBytes, fromWire, sha256Hex, toWire } from "../workspace/assets.ts";

const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 250]);
const url = bytesToDataUrl(png, "image/png");

function deck(extra: Record<string, unknown> = {}) {
  return {
    title: "T",
    templateId: "executive",
    slides: [
      { id: "a", title: "A", status: "ready", html: '<img data-ipx-asset="p1"><img data-ipx-asset="p2">' },
      { id: "b", title: "B", status: "pending" },
    ],
    assets: { p1: url, p2: url },
    ...extra,
  } as any;
}

test("data URL ↔ bytes round trip", () => {
  const p = dataUrlToBytes(url)!;
  assert.equal(p.mediaType, "image/png");
  assert.deepEqual([...p.bytes], [...png]);
  assert.equal(dataUrlToBytes("not a data url"), null);
  assert.equal(dataUrlToBytes("data:image/svg+xml,%3Csvg%2F%3E")!.mediaType, "image/svg+xml");
});

test("sha256Hex matches Node's hash", async () => {
  assert.equal(await sha256Hex(png), crypto.createHash("sha256").update(png).digest("hex"));
});

test("toWire replaces pictures by references, de-duplicates by hash, interrupts pending slides", async () => {
  const { content, pictures } = await toWire(deck());
  assert.equal((content as any).assets, undefined);
  const sha = await sha256Hex(png);
  assert.deepEqual(content.assetRefs, {
    p1: { sha256: sha, mediaType: "image/png", size: png.length },
    p2: { sha256: sha, mediaType: "image/png", size: png.length },
  });
  assert.equal(pictures.size, 1);
  assert.equal(content.slides[1].status, "error");
  assert.equal(content.slides[1].error, "Interrupted");
});

test("fromWire fetches each picture once and restores identical data URLs", async () => {
  const { content, pictures } = await toWire(deck());
  let fetches = 0;
  const back = await fromWire(content, async (sha) => {
    fetches++;
    return pictures.get(sha)!;
  });
  assert.equal(fetches, 1);
  assert.deepEqual(back.assets, { p1: url, p2: url });
  assert.equal((back as any).assetRefs, undefined);
});

test("a picture that cannot be fetched does not stop the deck from opening", async () => {
  const { content } = await toWire(deck());
  const back = await fromWire(content, async () => {
    throw new Error("gone");
  });
  assert.equal(back.assets, undefined);
  assert.equal(back.slides.length, 2);
});

test("a deck without pictures has no assetRefs", async () => {
  const { content, pictures } = await toWire(deck({ assets: undefined }));
  assert.equal(content.assetRefs, undefined);
  assert.equal(pictures.size, 0);
});
