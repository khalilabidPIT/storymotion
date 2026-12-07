import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createRequire } from "node:module";
import { csrfHeaders, startApp } from "./helpers/auth-harness.ts";
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";
import { UPLOAD_TYPE as CLIENT_UPLOAD_TYPE, uploadBody } from "../rich/client.ts";

// 009: a PowerPoint travels as bytes after a JSON part, so a file with videos (400 MB+, too big
// for a base64 string in the browser) can be imported.
const require = createRequire(import.meta.url);
const { parseUpload, UPLOAD_TYPE } = require("../../../server/router.cjs");
const { pptxBufferOf, generateRichStream } = require("../../../server/rich-deck.cjs");
const { aiRoutes } = require("../../../server/routes/ai.cjs");
const { pdf } = require("./helpers/fake-soffice.cjs");

test("the browser's upload body is what the server parses", async () => {
  assert.equal(CLIENT_UPLOAD_TYPE, UPLOAD_TYPE);
  const file = new Blob([new Uint8Array([1, 2, 3, 250])]);
  const raw = Buffer.from(await uploadBody({ rebuild: [1, 3], name: "é" }, file).arrayBuffer());
  const body = parseUpload(raw);
  assert.deepEqual(body.rebuild, [1, 3]);
  assert.equal(body.name, "é");
  assert.deepEqual([...body.fileBuffer], [1, 2, 3, 250]);
  assert.equal(pptxBufferOf(body), body.fileBuffer);
});

test("parseUpload refuses broken bodies; pptxBufferOf still reads base64 JSON", () => {
  assert.equal(parseUpload(Buffer.from([0, 0])), null);
  assert.equal(parseUpload(Buffer.from([0, 0, 0, 9, 123])), null); // length past the end
  const bad = Buffer.concat([Buffer.from([0, 0, 0, 3]), Buffer.from("{x}")]);
  assert.equal(parseUpload(bad), null);
  const arr = Buffer.concat([Buffer.from([0, 0, 0, 2]), Buffer.from("[]")]);
  assert.equal(parseUpload(arr), null);
  assert.deepEqual([...pptxBufferOf({ pptxBase64: Buffer.from([7, 8]).toString("base64") })], [7, 8]);
  assert.equal(pptxBufferOf({}), null);
  assert.equal(pptxBufferOf({ fileBuffer: Buffer.alloc(0) }), null);
});

test("the PowerPoint routes accept uploads far larger than a base64 string could be", () => {
  const routes = aiRoutes({ store: {}, config: {} });
  for (const path of ["/api/rich/generate", "/api/rich/pptx-outline", "/api/rich/open-pptx"]) {
    const r = routes.find((x: any) => x.path === path);
    assert.ok(r.bodyLimit >= 800 * 1000 * 1000, `${path}: ${r.bodyLimit}`);
  }
});

test("generate reads the PowerPoint from the upload body", async () => {
  const pptx = buildPptx([shapes.title("Uploaded"), shapes.title("Second")]);
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream({ fileBuffer: pptx, tiers: ["B", "A"] }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  const plan = events.find((e) => e.type === "plan");
  assert.deepEqual(plan.slides.map((s: any) => [s.title, s.tier]), [["Uploaded", "B"], ["Second", "A"]]);
});

test("pptx-outline over HTTP with an upload body (and a big file inside it)", async () => {
  const renderer = { available: () => true, toPdf: async () => pdf(2) };
  const h = await startApp({}, { aiImpl: { renderer } });
  try {
    const { cookie } = await h.signInAs("dev-user");
    const pptx = buildPptx([shapes.title("One"), shapes.title("Two")]);
    // 20 MB of padding after the zip still reads (the zip's directory is at its end).
    const AdmZip = require("adm-zip");
    const zip = new AdmZip(pptx);
    zip.addFile("ppt/media/video1.mp4", Buffer.alloc(20 * 1024 * 1024, 7));
    const file = zip.toBuffer();
    const head = Buffer.alloc(4);
    const json = Buffer.from("{}");
    head.writeUInt32BE(json.length);
    const body = Buffer.concat([head, json, file]);
    const events: any[] = await new Promise((resolve, reject) => {
      const req = http.request(h.url + "/api/rich/pptx-outline", { method: "POST", headers: { ...csrfHeaders, cookie: cookie!, "content-type": UPLOAD_TYPE }, agent: false }, (res) => {
        let buf = "";
        res.on("data", (c) => (buf += c));
        res.on("end", () => resolve(buf.split("\n").filter(Boolean).map((l) => JSON.parse(l))));
      });
      req.on("error", reject);
      req.end(body);
    });
    const outline = events.find((e) => e.type === "outline");
    assert.deepEqual(outline.slides.map((s: any) => s.title), ["One", "Two"]);
    assert.ok(events.some((e) => e.type === "pdf"));
  } finally {
    await h.close();
  }
});
