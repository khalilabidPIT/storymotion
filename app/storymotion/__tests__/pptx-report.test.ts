import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tinyPng } from "./helpers/template-fixtures.ts";

const require = createRequire(import.meta.url);
const { sizeReport, CATEGORIES } = require("../../../server/pptx/size.cjs");
const PptxGenJS = require("pptxgenjs");
const AdmZip = require("adm-zip");

const png = (c: string, w = 40, h = 30) => `image/png;base64,${tinyPng(c, w, h).toString("base64")}`;

/** A small deck with one picture per category name, a master background and an embedded deck part. */
async function sample(): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.defineSlideMaster({ title: "StoryMotion", background: { data: png("#101010", 64, 36) } });
  const s1 = pptx.addSlide({ masterName: "StoryMotion" });
  s1.addImage({ data: png("#aa0000"), x: 0, y: 0, w: 1, h: 1, objectName: "Slide art 1" });
  s1.addImage({ data: png("#00aa00"), x: 1, y: 0, w: 1, h: 1, objectName: "Reveal 1" });
  s1.addImage({ data: png("#0000aa"), x: 2, y: 0, w: 1, h: 1, objectName: "Demo 1" });
  s1.addImage({ data: png("#aaaa00"), x: 3, y: 0, w: 1, h: 1, objectName: "Finished demo" });
  s1.addImage({ data: png("#00aaaa"), x: 4, y: 0, w: 1, h: 1, objectName: "Picture: logo" });
  const s2 = pptx.addSlide();
  s2.addImage({ data: png("#aa00aa"), x: 0, y: 0, w: 10, h: 5.625, objectName: "Background" });
  s2.addImage({ data: png("#a0a0a0"), x: 0, y: 0, w: 10, h: 5.625, objectName: "Finished slide" });
  const zip = new AdmZip(await pptx.write({ outputType: "nodebuffer" }));
  zip.addFile("storymotion/deck.html", Buffer.from("<html>" + "x".repeat(5000) + "</html>"));
  return zip.toBuffer();
}

test("sizeReport: bytes per category add up to the file's entries, named by picture role", async () => {
  const file = await sample();
  const r = sizeReport(file);
  for (const c of ["frame", "art", "layers", "segments", "finished", "pictures", "background", "deck", "xml"]) {
    assert.ok(r.parts[c] > 0, `category ${c} has bytes`);
  }
  assert.equal(r.parts.svg, 0);
  assert.equal(r.parts.video, 0);
  const sum = CATEGORIES.reduce((n: number, c: string) => n + r.parts[c], 0);
  assert.equal(sum, r.entries);
  assert.equal(r.bytes, file.length);
  assert.ok(r.entries <= r.bytes);
});

test("sizeReport: both finished-state names count as finished; unknown pictures count as other", async () => {
  const pptx = new PptxGenJS();
  const s = pptx.addSlide();
  s.addImage({ data: png("#111111"), x: 0, y: 0, w: 1, h: 1, objectName: "Finished slide" });
  s.addImage({ data: png("#222222"), x: 1, y: 0, w: 1, h: 1, objectName: "Something else" });
  const r = sizeReport(await pptx.write({ outputType: "nodebuffer" }));
  assert.ok(r.parts.finished > 0);
  assert.ok(r.parts.other > 0);
});

test("size CLI prints one line per category and the total", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-size-"));
  const file = path.join(dir, "deck.pptx");
  fs.writeFileSync(file, await sample());
  const out = execFileSync(process.execPath, [path.resolve("server/pptx/size.cjs"), file], { encoding: "utf8" });
  assert.match(out, /^total\s+\d+/m);
  for (const c of CATEGORIES) assert.match(out, new RegExp(`^${c}\\s+\\d+`, "m"));
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- 008-editable-pptx (T045): the export summary (research R17) ---

const { buildReport } = require("../../../server/pptx/report.cjs");

test("buildReport: groups notes into fonts replaced, fonts not in Office, line-break warning and pictures by reason", () => {
  const r = buildReport([
    { kind: "font", role: "body", from: "Open Sans", to: "Segoe UI" },
    { kind: "font-metrics", role: "body", from: "Open Sans", to: "Segoe UI" },
    { kind: "font-not-office", name: "Inter" },
    { kind: "picture-text", reason: "covered", chars: 30, slide: 4 },
    { kind: "picture-text", reason: "emoji", chars: 1, slide: 4 },
    { kind: "picture-text", reason: "covered", chars: 12, slide: 2 },
    { kind: "effect", reason: "blur", slide: 4 },
    { kind: "effect", reason: "blur", slide: 4 },
    { kind: "effect", reason: "effect", slide: 7 },
  ], { mode: "editable", bytes: 1234 });
  assert.deepEqual(r, {
    mode: "editable",
    bytes: 1234,
    fontsReplaced: [{ role: "body", from: "Open Sans", to: "Segoe UI" }],
    fontsNotInOffice: ["Inter"],
    lineBreaksMayDiffer: true,
    keptAsPicture: [
      { reason: "covered", count: 2, slides: [2, 4] },
      { reason: "blur", count: 2, slides: [4] },
      { reason: "emoji", count: 1, slides: [4] },
      { reason: "effect", count: 1, slides: [7] },
    ],
  });
});

test("buildReport: nothing to say gives an empty report; Pixel-exact has mode and size only", () => {
  assert.deepEqual(buildReport([], { mode: "editable", bytes: 10 }), { mode: "editable", bytes: 10, fontsReplaced: [], fontsNotInOffice: [], lineBreaksMayDiffer: false, keptAsPicture: [] });
  assert.deepEqual(buildReport([{ kind: "font-not-office", name: "Inter" }], { mode: "pixel", bytes: 99 }), { mode: "pixel", bytes: 99 });
});

// --- T049 [US4]: the summary lines on the progress card ---

import { exportSummary, formatBytes } from "../rich/exportSummary.ts";

test("exportSummary: plain lines for each kind of note; none for an empty or Pixel-exact report", () => {
  const lines = exportSummary({
    mode: "editable", bytes: 1,
    fontsReplaced: [{ role: "body", from: "Open Sans", to: "Segoe UI" }],
    fontsNotInOffice: ["Inter", "JetBrains Mono"],
    lineBreaksMayDiffer: true,
    keptAsPicture: [{ reason: "blur", count: 3, slides: [4, 6] }, { reason: "emoji", count: 1, slides: [2] }],
  });
  assert.deepEqual(lines, [
    "Fonts: Open Sans replaced by Segoe UI for body text.",
    "Line breaks may differ slightly where a font was replaced.",
    "Inter and JetBrains Mono are not Office fonts: PowerPoint shows a substitute unless they are installed.",
    "Kept as picture: 3 blurred (glass) effects (slides 4, 6).",
    "Kept as picture: 1 text with emoji (slide 2).",
  ]);
  assert.deepEqual(exportSummary({ mode: "editable", bytes: 1, fontsReplaced: [], fontsNotInOffice: [], lineBreaksMayDiffer: false, keptAsPicture: [] }), []);
  assert.deepEqual(exportSummary({ mode: "pixel", bytes: 1 }), []);
  assert.equal(formatBytes(2.34 * 1024 * 1024), "2.3 MB");
  assert.equal(formatBytes(640 * 1024), "640 KB");
});
