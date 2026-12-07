import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { startApp } from "./helpers/auth-harness.ts";
import { deckContent } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { createThumbnailer, renderThumbnail } = require("../../../server/decks/thumbnails.cjs");
const { findBrowser } = require("../../../server/pptx-export.cjs");

const FAKE_PNG = Buffer.from("89504e470d0a1a0a-fake-thumbnail", "utf8");

async function withApp(fn: (h: any, cookie: string, deckId: string, thumbs: any) => Promise<void>) {
  const renders: string[] = [];
  let thumbs: any;
  const h = await startApp({}, {
    // The store is created inside startApp; build the thumbnailer lazily around it.
    thumbnailer: {
      request: (job: any) => thumbs.request(job),
      idle: () => thumbs.idle(),
    },
  });
  thumbs = createThumbnailer({ store: h.store, render: async (html: string) => (renders.push(html), FAKE_PNG) });
  try {
    const cookie = (await h.signInAs("dev-user")).cookie!;
    const deckId = (await h.request("POST", "/api/decks", { cookie, body: { clientRef: "thumb-ref-0001", content: deckContent() } })).json.deck.id;
    await fn(h, cookie, deckId, Object.assign(thumbs, { renders }));
  } finally {
    await h.close();
  }
}

test("no thumbnail yet → 404; PUT queues a render (202) and GET serves the PNG", async () => {
  await withApp(async (h, cookie, deckId, thumbs) => {
    assert.equal((await h.request("GET", `/api/decks/${deckId}/thumbnail`, { cookie })).status, 404);
    const put = await h.request("PUT", `/api/decks/${deckId}/thumbnail`, { cookie, body: { html: "<html>slide 1</html>" } });
    assert.equal(put.status, 202);
    await thumbs.idle();
    const get = await h.request("GET", `/api/decks/${deckId}/thumbnail`, { cookie });
    assert.equal(get.status, 200);
    assert.equal(get.headers["content-type"], "image/png");
    assert.equal(get.text, FAKE_PNG.toString("utf8"));
    const list = await h.request("GET", "/api/decks", { cookie });
    assert.equal(list.json.decks[0].thumbnail, true);
  });
});

test("the same source again is not re-rendered (200 unchanged)", async () => {
  await withApp(async (h, cookie, deckId, thumbs) => {
    await h.request("PUT", `/api/decks/${deckId}/thumbnail`, { cookie, body: { html: "<html>same</html>" } });
    await thumbs.idle();
    const again = await h.request("PUT", `/api/decks/${deckId}/thumbnail`, { cookie, body: { html: "<html>same</html>" } });
    assert.equal(again.status, 200);
    assert.equal(thumbs.renders.length, 1);
  });
});

test("a failed render leaves no thumbnail (placeholder) and does not break anything", async () => {
  const h = await startApp();
  try {
    const thumbs = createThumbnailer({ store: h.store, render: async () => { throw new Error("no browser"); } });
    const cookie = (await h.signInAs("dev-user")).cookie!;
    const id = (await h.request("POST", "/api/decks", { cookie, body: { clientRef: "thumb-ref-0002", content: deckContent() } })).json.deck.id;
    const owner = h.store.users.list()[0].id;
    thumbs.request({ ownerId: owner, deckId: id, html: "<html/>", sourceSha: "x" });
    await thumbs.idle();
    assert.equal(h.store.decks.thumbnail(owner, id).sha256, null);
  } finally {
    await h.close();
  }
});

let browser: string | null = null;
try {
  browser = findBrowser();
} catch {
  browser = null;
}

test("real render: 480×270 PNG, JavaScript runs, every non-data: request is blocked", { skip: browser ? false : "no Chromium-based browser installed" }, async () => {
  const blocked: string[] = [];
  const html = `<!doctype html><html><head><link rel="stylesheet" href="https://fonts.example.invalid/x.css"></head>
    <body style="margin:0;background:#123"><img src="http://intranet.example.invalid/pixel.png">
    <script>var i = document.createElement("img"); i.src = "https://js-ran.example.invalid/"; document.body.appendChild(i);</script>
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></body></html>`;
  const png: Buffer = await renderThumbnail(html, { onBlocked: (u: string) => blocked.push(u) });
  assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
  assert.equal(png.readUInt32BE(16), 480, "width");
  assert.equal(png.readUInt32BE(20), 270, "height");
  assert.ok(blocked.some((u) => u.includes("intranet.example.invalid")), "remote picture not blocked");
  assert.ok(blocked.some((u) => u.includes("fonts.example.invalid")), "remote stylesheet not blocked");
  assert.ok(blocked.some((u) => u.includes("js-ran.example.invalid")), "JavaScript did not run");
  assert.ok(!blocked.some((u) => u.startsWith("data:")), "data: URLs must load");
});
