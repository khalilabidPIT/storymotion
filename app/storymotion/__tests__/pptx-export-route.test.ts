import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createRequire } from "node:module";
import { csrfHeaders, startApp, type Harness } from "./helpers/auth-harness.ts";

// 008-editable-pptx (T007): POST /api/rich/export-pptx — mode, file event, cancel.
const require = createRequire(import.meta.url);
const { ExportAbortError } = require("../../../server/pptx-export.cjs");
const log = require("../../../server/log.cjs");

type Seen = { payload?: any; lookup?: (id: string, v?: number) => unknown; signal?: AbortSignal };

function fakeExporter(seen: Seen, behaviour: "ok" | "hang" = "ok") {
  return async (payload: any, signal: AbortSignal, onProgress: (p: { done: number; total: number }) => void) => {
    seen.payload = payload;
    seen.signal = signal;
    onProgress({ done: 0, total: 2 });
    if (behaviour === "hang") {
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new ExportAbortError("cancelled"))));
    }
    onProgress({ done: 2, total: 2 });
    const file = Buffer.from("PK-fake-pptx");
    return { file, report: { mode: payload.mode, bytes: file.length } };
  };
}

function stream(h: Harness, body: unknown, cookie: string, onLine?: (e: any) => "close" | void): Promise<{ status: number; events: any[]; json?: any }> {
  return new Promise((resolve, reject) => {
    const events: any[] = [];
    const req = http.request(h.url + "/api/rich/export-pptx", { method: "POST", headers: { ...csrfHeaders, cookie, "content-type": "application/json" }, agent: false }, (res) => {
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
      res.on("end", () => {
        if ((res.headers["content-type"] || "").includes("application/json")) resolve({ status: res.statusCode || 0, events, json: JSON.parse(buf) });
        else resolve({ status: res.statusCode || 0, events: buf ? [...events, JSON.parse(buf)] : events });
      });
      res.on("error", () => resolve({ status: res.statusCode || 0, events }));
    });
    req.on("error", (e) => (events.length ? resolve({ status: 200, events }) : reject(e)));
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function setup(behaviour: "ok" | "hang" = "ok") {
  log.setSilent(true);
  const seen: Seen = {};
  const h = await startApp({}, { aiImpl: { exportPptx: fakeExporter(seen, behaviour) } });
  const { cookie } = await h.signInAs("dev-user");
  return { h, cookie: cookie!, seen };
}

const html = "<!doctype html><title>x</title>";

test("export-pptx: an unknown mode is refused before streaming", async () => {
  const { h, cookie, seen } = await setup();
  try {
    const r = await stream(h, { html, title: "T", mode: "other" }, cookie);
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { error: "invalid_mode" });
    assert.equal(seen.payload, undefined, "the exporter never ran");
  } finally {
    await h.close();
  }
});

test("export-pptx: a missing mode reaches the exporter as editable; pixel passes through", async () => {
  const { h, cookie, seen } = await setup();
  try {
    await stream(h, { html, title: "T" }, cookie);
    assert.equal(seen.payload.mode, "editable");
    assert.equal(typeof seen.payload.templateLook, "function", "a template-look lookup is passed");
    assert.equal(seen.payload.templateLook("t-unknown", 1), null);
    await stream(h, { html, title: "T", mode: "pixel" }, cookie);
    assert.equal(seen.payload.mode, "pixel");
  } finally {
    await h.close();
  }
});

test("export-pptx: the file event carries the data, its size and the report", async () => {
  const { h, cookie } = await setup();
  try {
    const r = await stream(h, { html, title: "T", mode: "pixel" }, cookie);
    assert.equal(r.status, 200);
    const file = r.events.find((e) => e.type === "file");
    assert.ok(file, "a file event");
    assert.equal(Buffer.from(file.data, "base64").toString(), "PK-fake-pptx");
    assert.equal(file.bytes, "PK-fake-pptx".length);
    assert.deepEqual(file.report, { mode: "pixel", bytes: "PK-fake-pptx".length });
  } finally {
    await h.close();
  }
});

test("export-pptx: hanging up cancels the export", async () => {
  const { h, cookie, seen } = await setup("hang");
  try {
    await stream(h, { html, title: "T" }, cookie, (e) => (e.type === "progress" ? "close" : undefined));
    for (let i = 0; i < 50 && !seen.signal?.aborted; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(seen.signal?.aborted, true);
  } finally {
    await h.close();
  }
});
