import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../../server/config.cjs");

// --- Configuration (007 T002) ---

test("slide renderer settings: defaults to libreoffice with auto-detected soffice", () => {
  const c = loadConfig({});
  assert.deepEqual(c.slideRender, { renderer: "libreoffice", soffice: "" });
});

test("slide renderer settings: explicit values are read", () => {
  const c = loadConfig({ STORYMOTION_SLIDE_RENDERER: "none", STORYMOTION_SOFFICE: "C:\\LO\\soffice.exe" });
  assert.deepEqual(c.slideRender, { renderer: "none", soffice: "C:\\LO\\soffice.exe" });
});

test("slide renderer settings: an unknown renderer is refused at startup", () => {
  assert.throws(() => loadConfig({ STORYMOTION_SLIDE_RENDERER: "graph" }), /STORYMOTION_SLIDE_RENDERER/);
});

// --- The renderer boundary (007 T023) ---

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const { createSlideRenderer, RenderUnavailable, RenderFailed, RenderTimeout } = require("../../../server/slide-render/index.cjs");
const FAKE = fileURLToPath(new URL("./helpers/fake-soffice.cjs", import.meta.url));
const PPTX = Buffer.from("PK fake pptx bytes");

/** A renderer running the fake soffice through node, with its own env and work folder. */
function fakeRenderer(env: Record<string, string> = {}, opts: Record<string, unknown> = {}) {
  const work = mkdtempSync(join(tmpdir(), "sm-render-test-"));
  const log = join(work, "runs.jsonl");
  const renderer = createSlideRenderer(
    { renderer: "libreoffice", soffice: process.execPath },
    { prefixArgs: [FAKE], env: { ...process.env, FAKE_SOFFICE_LOG: log, ...env }, tmpRoot: work, ...opts },
  );
  const runs = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const leftovers = () => readdirSync(work).filter((n) => n.startsWith("storymotion-render-"));
  return { renderer, runs, leftovers, done: () => rmSync(work, { recursive: true, force: true }) };
}

test("renderer none: never available, toPdf refuses", async () => {
  const r = createSlideRenderer({ renderer: "none", soffice: "" });
  assert.equal(r.available(), false);
  await assert.rejects(r.toPdf(PPTX), RenderUnavailable);
});

test("renderer libreoffice: a missing binary is not available", async () => {
  const r = createSlideRenderer({ renderer: "libreoffice", soffice: join(tmpdir(), "no-such-soffice.exe") });
  assert.equal(r.available(), false);
  await assert.rejects(r.toPdf(PPTX), RenderUnavailable);
});

test("renderer libreoffice: converts in its own folder and profile, then cleans up", async () => {
  const f = fakeRenderer({ FAKE_SOFFICE_PAGES: "4" });
  try {
    assert.equal(f.renderer.available(), true);
    const [a, b] = await Promise.all([f.renderer.toPdf(PPTX), f.renderer.toPdf(PPTX)]);
    assert.ok(a.subarray(0, 5).toString() === "%PDF-" && b.length > 100);
    const runs = f.runs();
    assert.equal(runs.length, 2);
    assert.notEqual(runs[0].profileUrl, runs[1].profileUrl, "each conversion has its own profile");
    for (const run of runs) {
      assert.match(run.profileUrl, /^file:\/\/\//);
      assert.ok(run.args.includes("--headless") && run.args.includes("--convert-to"));
      // Macros at "very high" (3: only signed macros from trusted places), no remote content.
      assert.match(run.profileXcu, /MacroSecurityLevel[\s\S]*?<value>3<\/value>/);
      assert.match(run.profileXcu, /BlockUntrustedRefererLinks[\s\S]*?<value>true<\/value>/);
    }
    assert.deepEqual(f.leftovers(), [], "temp folders are deleted");
  } finally {
    f.done();
  }
});

test("renderer libreoffice: failure and no output reject with RenderFailed and clean up", async () => {
  for (const mode of ["fail", "empty"]) {
    const f = fakeRenderer({ FAKE_SOFFICE_MODE: mode });
    try {
      await assert.rejects(f.renderer.toPdf(PPTX), RenderFailed);
      assert.deepEqual(f.leftovers(), []);
    } finally {
      f.done();
    }
  }
});

test("renderer libreoffice: a timeout kills the converter; so does an abort", async () => {
  const f = fakeRenderer({ FAKE_SOFFICE_MODE: "hang" }, { timeoutMs: 600 });
  try {
    const t0 = Date.now();
    await assert.rejects(f.renderer.toPdf(PPTX), RenderTimeout);
    assert.ok(Date.now() - t0 < 5000);
    const ctrl = new AbortController();
    const run = f.renderer.toPdf(PPTX, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 300);
    await assert.rejects(run, (e: Error) => e.name === "AbortError");
    // Give Windows a moment to release the folder of the killed process.
    for (let i = 0; i < 20 && f.leftovers().length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(f.leftovers(), []);
    for (const { pid } of f.runs()) assert.throws(() => process.kill(pid, 0), "the converter process is gone");
  } finally {
    f.done();
  }
});

test("renderer libreoffice: at most two conversions run at once", async () => {
  const f = fakeRenderer({ FAKE_SOFFICE_DELAY_MS: "700" });
  try {
    await Promise.all([f.renderer.toPdf(PPTX), f.renderer.toPdf(PPTX), f.renderer.toPdf(PPTX)]);
    const starts = f.runs().map((r) => r.at).sort((a, b) => a - b);
    assert.equal(starts.length, 3);
    assert.ok(starts[2] - starts[0] >= 500, `the third waited for a free slot (${starts[2] - starts[0]} ms)`);
  } finally {
    f.done();
  }
});

// --- 009-faithful-futuristic-import (T021): several files in one LibreOffice run ---
test("toPdfs: several PowerPoints in ONE run, PDFs in order; toPdf is the one-file case", async () => {
  const f = fakeRenderer({ FAKE_SOFFICE_PAGES: "2" });
  try {
    const pdfs = await f.renderer.toPdfs([PPTX, Buffer.from("PK artwork copy")]);
    assert.equal(pdfs.length, 2);
    for (const p of pdfs) assert.equal(p.subarray(0, 5).toString(), "%PDF-");
    const runs = f.runs();
    assert.equal(runs.length, 1, "one soffice run for both files");
    assert.equal(runs[0].args.filter((a: string) => a.endsWith(".pptx")).length, 2);
    assert.deepEqual(await f.renderer.toPdfs([]), []);
    assert.equal((await f.renderer.toPdf(PPTX)).subarray(0, 5).toString(), "%PDF-");
    assert.deepEqual(f.leftovers(), []);
  } finally {
    f.done();
  }
});

test("toPdfs: a later file that does not convert is null; the first one must convert", async () => {
  const later = fakeRenderer({ FAKE_SOFFICE_SKIP: "in1.pptx" });
  try {
    const [first, second] = await later.renderer.toPdfs([PPTX, PPTX]);
    assert.ok(first && first.length > 0);
    assert.equal(second, null);
  } finally {
    later.done();
  }
  const firstFails = fakeRenderer({ FAKE_SOFFICE_SKIP: "in.pptx" });
  try {
    await assert.rejects(firstFails.renderer.toPdfs([PPTX, PPTX]), RenderFailed);
  } finally {
    firstFails.done();
  }
});

test("toPdfs: timeouts and the none renderer behave like toPdf", async () => {
  await assert.rejects(createSlideRenderer({ renderer: "none" }).toPdfs([PPTX]), RenderUnavailable);
  const f = fakeRenderer({ FAKE_SOFFICE_MODE: "hang" }, { timeoutMs: 300 });
  try {
    await assert.rejects(f.renderer.toPdfs([PPTX, PPTX]), RenderTimeout);
  } finally {
    f.done();
  }
});
