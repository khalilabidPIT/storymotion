import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { createRequire } from "node:module";
import { csrfHeaders, startApp, type Harness } from "./helpers/auth-harness.ts";

const require = createRequire(import.meta.url);
const { AbortError } = require("../../../server/rich-deck.cjs");
const { ExportAbortError } = require("../../../server/pptx-export.cjs");

type Behaviour = "ok" | "fail" | "hang" | "empty";

/** Stub AI and export functions; each advances the clock by 1.5 s. */
function stubs(h: () => Harness, mode: { b: Behaviour }) {
  const tick = () => (h().clock.now += 1500);
  const waitAbort = (signal: AbortSignal, Err: any) =>
    new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Err("aborted")), { once: true }));
  return {
    async generateRichStream(_payload: any, emit: (e: any) => void, signal: AbortSignal) {
      tick();
      emit({ type: "plan", title: "T", slides: [] });
      if (mode.b === "fail") throw new Error("model down");
      if (mode.b === "hang") {
        emit({ type: "slide", id: "s1", html: "<h1>secret slide</h1>" });
        return waitAbort(signal, AbortError);
      }
      if (mode.b === "ok") for (const id of ["s1", "s2", "s3"]) emit({ type: "slide", id, html: "<h1>secret slide</h1>" });
      emit({ type: "done" });
    },
    async generateOneSlide(_p: any, signal: AbortSignal) {
      tick();
      if (mode.b === "fail") throw new Error("model down");
      if (mode.b === "hang") return waitAbort(signal, AbortError);
      return { html: "<h1>secret slide</h1>" };
    },
    async editRichSlide(_p: any, signal: AbortSignal) {
      tick();
      if (mode.b === "fail") throw new Error("model down");
      if (mode.b === "hang") return waitAbort(signal, AbortError);
      return { note: "done", slides: ["<h1>a</h1>", "<h1>b</h1>"] };
    },
    async interview() {
      tick();
      if (mode.b === "fail") throw new Error("model down");
      if (mode.b === "hang") return new Promise(() => {});
      return { understanding: "x", refinedBrief: "y", enough: true, questions: [] };
    },
    async exportPptx(_p: any, signal: AbortSignal, onProgress: (p: any) => void) {
      tick();
      onProgress({ done: 1, total: 4 });
      if (mode.b === "fail") throw new Error("no browser");
      if (mode.b === "hang") return waitAbort(signal, ExportAbortError);
      onProgress({ done: 4, total: 4 });
      return Buffer.from("pptx");
    },
  };
}

const ROUTES = [
  { path: "/api/rich/generate", kind: "deck", body: { story: "secret prompt" }, okSlides: 3 },
  { path: "/api/rich/slide", kind: "slide", body: { brief: "secret prompt" }, okSlides: 1 },
  { path: "/api/rich/edit-slide", kind: "edit", body: { instruction: "secret prompt" }, okSlides: 2 },
  { path: "/api/interview", kind: "interview", body: { idea: "secret prompt" }, okSlides: 0 },
  { path: "/api/rich/export-pptx", kind: "export", body: { html: "<h1>secret</h1>", title: "T" }, okSlides: 4 },
];

async function setup() {
  const mode = { b: "ok" as Behaviour };
  let h: Harness;
  h = await startApp({}, { aiImpl: stubs(() => h, mode) });
  const signIn = await h.signInAs("dev-user");
  return { h, mode, cookie: signIn.cookie, userId: signIn.json.user.id };
}

const calls = (h: Harness) => h.store.db.prepare("SELECT * FROM activity_calls ORDER BY id").all() as any[];

// --- 008-editable-pptx (T046): migration 5, export mode and file size on activity_calls ---

import { DatabaseSync } from "node:sqlite";
const { migrate, MIGRATIONS } = require("../../../server/store/migrations.cjs");

test("migration 5 keeps every activity row, adds export_mode / file_bytes, checks the mode, stays append-only", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const m of MIGRATIONS.filter((m: any) => m.version <= 4)) {
    db.exec("BEGIN");
    m.up(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(m.version, "2026-11-01T00:00:00.000Z");
    db.exec("COMMIT");
  }
  const old = db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count) VALUES (?, ?, ?, ?, ?, ?)");
  old.run("2026-11-01T10:00:00.000Z", "u1", "export", "succeeded", 2000, 14);
  old.run("2026-11-01T11:00:00.000Z", "u1", "deck", "failed", 900, 0);
  const before = db.prepare("SELECT * FROM activity_calls ORDER BY id").all() as any[];
  migrate(db, "2026-11-18T09:00:00.000Z");
  const after = db.prepare("SELECT * FROM activity_calls ORDER BY id").all() as any[];
  assert.deepEqual(after.map(({ export_mode, file_bytes, ...rest }: any) => rest), before.map((r: any) => ({ ...r })), "rows kept as they were");
  assert.ok(after.every((r: any) => r.export_mode === null && r.file_bytes === null), "older rows have no mode or size");
  const insert = db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count, export_mode, file_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  insert.run("2026-11-18T10:00:00.000Z", "u1", "export", "succeeded", 1000, 3, "editable", 123456);
  assert.throws(() => insert.run("2026-11-18T10:00:00.000Z", "u1", "export", "succeeded", 1000, 3, "other", 1), /CHECK/);
  assert.throws(() => insert.run("2026-11-18T10:00:00.000Z", "u1", "export", "succeeded", 1000, 3, "pixel", -1), /CHECK/);
  assert.throws(() => db.exec("UPDATE activity_calls SET export_mode = 'pixel'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM activity_calls"), /append-only/);
  db.close();
});

test("an export records its mode, and its size when it succeeded; other calls record neither", async () => {
  const { h, mode, cookie } = await setup();
  try {
    await h.request("POST", "/api/rich/export-pptx", { cookie, body: { html: "<h1>x</h1>", title: "T" } });
    await h.request("POST", "/api/rich/export-pptx", { cookie, body: { html: "<h1>x</h1>", title: "T", mode: "pixel" } });
    await h.request("POST", "/api/interview", { cookie, body: { idea: "x" } });
    mode.b = "hang";
    await abandon(h, "/api/rich/export-pptx", { html: "<h1>x</h1>", title: "T", mode: "pixel" }, cookie!);
    const rows = calls(h).map((r: any) => [r.kind, r.outcome, r.export_mode, r.file_bytes]);
    assert.deepEqual(rows, [
      ["export", "succeeded", "editable", 4], // the stub's file is "pptx"
      ["export", "succeeded", "pixel", 4],
      ["interview", "succeeded", null, null],
      ["export", "abandoned", "pixel", null],
    ]);
  } finally {
    await h.close();
  }
});

/** Send a request and drop the connection once the server has started on it. */
function abandon(h: Harness, path: string, body: unknown, cookie: string) {
  return new Promise<void>((resolve) => {
    const req = http.request(h.url + path, { method: "POST", headers: { ...csrfHeaders, cookie, "content-type": "application/json" }, agent: false });
    req.on("error", () => {});
    req.on("response", (res) => {
      res.on("error", () => {});
      setTimeout(() => req.destroy(), 30);
    });
    req.write(JSON.stringify(body));
    req.end();
    setTimeout(() => req.destroy(), 150); // JSON routes never answer while hanging
    setTimeout(resolve, 400);
  });
}

test("each AI and export route records exactly one succeeded call with kind, duration and slide count", async () => {
  const { h, cookie, userId } = await setup();
  try {
    for (const r of ROUTES) {
      const before = calls(h).length;
      const reply = await h.request("POST", r.path, { cookie, body: r.body });
      assert.equal(reply.status, 200, r.path);
      const rows = calls(h).slice(before);
      assert.equal(rows.length, 1, `${r.path}: one row`);
      assert.deepEqual([rows[0].kind, rows[0].outcome, rows[0].user_id, rows[0].duration_ms, rows[0].slide_count], [r.kind, "succeeded", userId, 1500, r.okSlides], r.path);
    }
  } finally {
    await h.close();
  }
});

test("a failing AI request or export records 'failed'; a deck with no slides is failed too", async () => {
  const { h, mode, cookie } = await setup();
  try {
    mode.b = "fail";
    for (const r of ROUTES) {
      const before = calls(h).length;
      await h.request("POST", r.path, { cookie, body: r.body });
      const rows = calls(h).slice(before);
      assert.deepEqual(rows.map((x) => [x.kind, x.outcome]), [[r.kind, "failed"]], r.path);
    }
    mode.b = "empty";
    await h.request("POST", "/api/rich/generate", { cookie, body: {} });
    const last = calls(h).at(-1);
    assert.deepEqual([last.kind, last.outcome, last.slide_count], ["deck", "failed", 0]);
  } finally {
    await h.close();
  }
});

test("a browser that goes away mid-request records 'abandoned', once", async () => {
  const { h, mode, cookie } = await setup();
  try {
    mode.b = "hang";
    for (const r of ROUTES) {
      const before = calls(h).length;
      await abandon(h, r.path, r.body, cookie!);
      const rows = calls(h).slice(before);
      assert.deepEqual(rows.map((x) => [x.kind, x.outcome]), [[r.kind, "abandoned"]], r.path);
    }
  } finally {
    await h.close();
  }
});

test("opening a .pptx records nothing; a failed recording never changes the reply; rows hold no content", async () => {
  const { h, cookie } = await setup();
  try {
    await h.request("POST", "/api/rich/open-pptx", { cookie, body: { pptxBase64: Buffer.from("not a pptx").toString("base64") } });
    assert.equal(calls(h).length, 0);

    h.store.activity.record = () => false; // the insert failed (logged)
    for (const r of ROUTES) assert.equal((await h.request("POST", r.path, { cookie, body: r.body })).status, 200, r.path);
    assert.equal(calls(h).length, 0);
    const columns = h.store.db.prepare("PRAGMA table_info(activity_calls)").all().map((c: any) => c.name);
    assert.deepEqual(columns, ["id", "at", "user_id", "kind", "outcome", "duration_ms", "slide_count", "export_mode", "file_bytes"]); // no content column (008 adds mode and size)
  } finally {
    await h.close();
  }
});
