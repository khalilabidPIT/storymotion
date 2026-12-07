import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createRequire } from "node:module";
import { csrfHeaders, startApp, type Harness } from "./helpers/auth-harness.ts";

// 007-keep-original-slides (T025): POST /api/rich/pptx-outline and the generate body checks.
const require = createRequire(import.meta.url);
const AdmZip = require("adm-zip");
const log = require("../../../server/log.cjs");
const { pdf } = require("./helpers/fake-soffice.cjs");
const { RenderUnavailable, RenderFailed, RenderTimeout } = require("../../../server/slide-render/index.cjs");

/** A PowerPoint with `count` visible slides titled "Slide title k" (and one hidden after the first). */
function pptx(count: number): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const rel = (id: string, target: string) => `<Relationship Id="${id}" Type="http://x/slide" Target="${target}"/>`;
  const files = Array.from({ length: count + 1 }, (_, i) => i + 1);
  add("ppt/presentation.xml", `<p:presentation><p:sldIdLst>${files.map((n) => `<p:sldId id="${255 + n}" r:id="r${n}"/>`).join("")}</p:sldIdLst><p:sldSz cx="1000" cy="1000"/></p:presentation>`);
  add("ppt/_rels/presentation.xml.rels", `<Relationships>${files.map((n) => rel(`r${n}`, `slides/slide${n}.xml`)).join("")}</Relationships>`);
  const title = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="50" y="50"/><a:ext cx="900" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  files.forEach((n) => add(`ppt/slides/slide${n}.xml`, `<p:sld${n === 2 ? ' show="0"' : ""}><p:cSld><p:spTree>${title(n === 2 ? "Hidden" : `Slide title ${n}`)}</p:spTree></p:cSld></p:sld>`));
  return zip.toBuffer();
}

type Fake = { available: () => boolean; toPdf: (b: Buffer, o: { signal?: AbortSignal }) => Promise<Buffer>; calls: number; lastSignal?: AbortSignal };

function fakeRenderer(behaviour: (signal?: AbortSignal) => Promise<Buffer>, available = true): Fake {
  const f: Fake = {
    available: () => available,
    calls: 0,
    toPdf: (_b, { signal } = {}) => {
      f.calls++;
      f.lastSignal = signal;
      return available ? behaviour(signal) : Promise.reject(new RenderUnavailable());
    },
  };
  return f;
}

async function setup(renderer: Fake) {
  const h = await startApp({}, { aiImpl: { renderer } });
  const { cookie } = await h.signInAs("dev-user");
  return { h, cookie: cookie! };
}

/** POST and read the NDJSON lines as they arrive; `onLine` may return "close" to hang up. */
function stream(h: Harness, path: string, body: unknown, cookie: string, onLine?: (e: any) => "close" | void): Promise<{ status: number; events: any[] }> {
  return new Promise((resolve, reject) => {
    const events: any[] = [];
    const req = http.request(h.url + path, { method: "POST", headers: { ...csrfHeaders, cookie, "content-type": "application/json" }, agent: false }, (res) => {
      let buf = "";
      res.on("data", (c) => {
        buf += c.toString();
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines.filter(Boolean)) {
          const e = JSON.parse(l);
          events.push(e);
          if (onLine?.(e) === "close") {
            req.destroy();
            resolve({ status: res.statusCode || 0, events });
          }
        }
      });
      res.on("end", () => resolve({ status: res.statusCode || 0, events: buf ? [...events, JSON.parse(buf)] : events }));
      res.on("error", () => resolve({ status: res.statusCode || 0, events }));
    });
    req.on("error", (e) => (events.length ? resolve({ status: 200, events }) : reject(e)));
    req.write(JSON.stringify(body));
    req.end();
  });
}

const body = (count = 3) => ({ pptxBase64: pptx(count).toString("base64") });

// 009-faithful-futuristic-import (T007): each outlined slide carries its automatic tier.
test("pptx-outline: every slide comes with its tier and the reason", async () => {
  const { h, cookie } = await setup(fakeRenderer(async () => pdf(3)));
  try {
    const { events } = await stream(h, "/api/rich/pptx-outline", body(3), cookie);
    const outline = events.find((e) => e.type === "outline");
    assert.equal(outline.slides.length, 3);
    for (const s of outline.slides) {
      assert.equal(s.tier, "A");
      assert.ok(typeof s.tierReason === "string" && s.tierReason.length > 0 && s.tierReason.length <= 80);
    }
  } finally {
    await h.close();
  }
});

test("pptx-outline: needs a session; refuses a missing or broken file", async () => {
  const { h, cookie } = await setup(fakeRenderer(async () => pdf(3)));
  try {
    assert.equal((await h.request("POST", "/api/rich/pptx-outline", { body: body() })).status, 401);
    assert.equal((await h.request("POST", "/api/rich/pptx-outline", { body: body(), cookie, csrf: false })).status, 403);
    const missing = await h.request("POST", "/api/rich/pptx-outline", { body: {}, cookie });
    assert.deepEqual([missing.status, missing.json], [400, { error: "missing pptx" }]);
    const broken = await h.request("POST", "/api/rich/pptx-outline", { body: { pptxBase64: Buffer.from("not a zip").toString("base64") }, cookie });
    assert.deepEqual([broken.status, broken.json], [400, { error: "invalid_pptx" }]);
  } finally {
    await h.close();
  }
});

test("pptx-outline: the outline comes first, before the conversion ends; then the PDF", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const renderer = fakeRenderer(async () => { await gate; return pdf(3); });
  const { h, cookie } = await setup(renderer);
  const lines: string[] = [];
  const captured = log.info;
  log.info = (event: string, fields: any) => lines.push(JSON.stringify({ event, ...fields }));
  try {
    const { status, events } = await stream(h, "/api/rich/pptx-outline", body(3), cookie, (e) => { if (e.type === "outline") setTimeout(release, 50); });
    assert.equal(status, 200);
    assert.equal(events[0].type, "outline");
    // 009: each slide also carries its automatic tier (checked in its own test).
    assert.deepEqual(events[0].slides.map(({ n, label, title }: any) => ({ n, label, title })), [
      { n: 1, label: 1, title: "Slide title 1" },
      { n: 2, label: 3, title: "Slide title 3" },
      { n: 3, label: 4, title: "Slide title 4" },
    ]);
    const last = events[events.length - 1];
    assert.equal(last.type, "pdf");
    assert.equal(last.pages, 3);
    assert.equal(Buffer.from(last.data, "base64").subarray(0, 5).toString(), "%PDF-");
    const logged = lines.filter((l) => l.includes("slides_rendered"));
    assert.equal(logged.length, 1);
    const entry = JSON.parse(logged[0]);
    assert.equal(entry.outcome, "ok");
    assert.equal(entry.pages, 3);
    assert.equal(typeof entry.ms, "number");
    assert.doesNotMatch(logged[0], /Slide title|pptx|PDF-/, "no titles, names or bytes in the log");
  } finally {
    log.info = captured;
    await h.close();
  }
});

test("pptx-outline: every way the pictures can fail ends with `unavailable` and its reason", async () => {
  const cases: Array<[string, Fake, number]> = [
    ["no_renderer", fakeRenderer(async () => pdf(3), false), 3],
    ["failed", fakeRenderer(async () => { throw new RenderFailed(); }), 3],
    ["timeout", fakeRenderer(async () => { throw new RenderTimeout(); }), 3],
    ["mismatch", fakeRenderer(async () => pdf(5)), 3],
    ["failed", fakeRenderer(async () => Buffer.from("%PDF-garbage")), 3],
    ["too_many", fakeRenderer(async () => pdf(81)), 81],
  ];
  for (const [reason, renderer, count] of cases) {
    const { h, cookie } = await setup(renderer);
    try {
      const { events } = await stream(h, "/api/rich/pptx-outline", body(count), cookie);
      assert.equal(events[0].type, "outline", reason);
      assert.deepEqual(events[events.length - 1], { type: "unavailable", reason }, reason);
      assert.ok(!events.some((e) => e.type === "pdf"));
    } finally {
      await h.close();
    }
  }
});

test("pptx-outline: closing the request stops the conversion", async () => {
  const renderer = fakeRenderer((signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(Object.assign(new Error("stopped"), { name: "AbortError" })))));
  const { h, cookie } = await setup(renderer);
  try {
    await stream(h, "/api/rich/pptx-outline", body(2), cookie, (e) => (e.type === "outline" ? "close" : undefined));
    for (let i = 0; i < 20 && !renderer.lastSignal?.aborted; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(renderer.lastSignal?.aborted, true);
  } finally {
    await h.close();
  }
});

test("generate: a bad rebuild list is refused before anything streams", async () => {
  const { h, cookie } = await setup(fakeRenderer(async () => pdf(3)));
  try {
    for (const [rebuild, error] of [[[], "nothing_to_rebuild"], [[2, 1], "invalid_rebuild"], [[1, 1], "invalid_rebuild"], ["1", "invalid_rebuild"], [[0], "invalid_rebuild"]] as const) {
      const r = await h.request("POST", "/api/rich/generate", { body: { ...body(), rebuild }, cookie });
      assert.deepEqual([r.status, r.json], [400, { error }], JSON.stringify(rebuild));
    }
  } finally {
    await h.close();
  }
});

// --- 009 (T022): the artwork event, after the slides' PDF ---
import { buildPptx, shapes } from "./helpers/pptx-fixture.ts";

function artworkRenderer(pages: number, artwork: (signal?: AbortSignal) => Promise<Array<Buffer | null>>) {
  const r: any = fakeRenderer(async () => pdf(pages));
  r.toPdfsCalls = 0;
  r.toPdfs = (_b: Buffer[], { signal }: { signal?: AbortSignal } = {}) => { r.toPdfsCalls++; return artwork(signal); };
  return r;
}
const artBody = () => ({ pptxBase64: buildPptx([shapes.title("Icons") + shapes.freeform(100, 100) + shapes.groupIcon(500, 500), shapes.title("Plain")]).toString("base64") });

test("pptx-outline: with artwork, `artwork` follows `pdf` (two copies, boxes by slide)", async () => {
  const renderer = artworkRenderer(2, async () => [pdf(2), pdf(2)]);
  const { h, cookie } = await setup(renderer);
  const lines: string[] = [];
  const captured = log.info;
  log.info = (event: string, fields: any) => lines.push(JSON.stringify({ event, ...fields }));
  try {
    const { events } = await stream(h, "/api/rich/pptx-outline", artBody(), cookie);
    const types = events.map((e) => e.type).filter((t) => t !== "ping");
    assert.deepEqual(types, ["outline", "pdf", "artwork"]);
    const art = events.find((e) => e.type === "artwork");
    assert.equal(art.pages, 2);
    assert.ok(art.light.length > 10 && art.dark.length > 10);
    assert.deepEqual(art.boxes.map((b: any) => [b.n, b.page, b.id]), [[1, 1, "a1"], [1, 1, "a2"]]);
    assert.equal(renderer.toPdfsCalls, 1);
    const line = lines.map((l) => JSON.parse(l)).find((l) => l.event === "slides_rendered");
    assert.equal(line.artwork, 2);
    assert.ok(!JSON.stringify(line).includes("Icons"));
  } finally {
    log.info = captured;
    await h.close();
  }
});

test("pptx-outline: no artwork, a failed or mismatched artwork run → just the slides' PDF", async () => {
  const cases: Array<[string, any, unknown]> = [
    ["no artwork shapes", artworkRenderer(3, async () => [pdf(3), pdf(3)]), body(3)],
    ["artwork run fails", artworkRenderer(2, async () => { throw new Error("soffice died"); }), artBody()],
    ["one copy missing", artworkRenderer(2, async () => [pdf(2), null]), artBody()],
    ["page count differs", artworkRenderer(2, async () => [pdf(1), pdf(1)]), artBody()],
  ];
  for (const [why, renderer, b] of cases) {
    const { h, cookie } = await setup(renderer);
    try {
      const { events } = await stream(h, "/api/rich/pptx-outline", b, cookie);
      assert.ok(events.some((e) => e.type === "pdf"), why);
      assert.ok(!events.some((e) => e.type === "artwork"), why);
    } finally {
      await h.close();
    }
  }
});
