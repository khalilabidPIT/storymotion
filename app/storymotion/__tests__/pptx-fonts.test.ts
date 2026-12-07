import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// 008-editable-pptx (T011): which font names go into the file (research R7, spec FR-007).
const require = createRequire(import.meta.url);
const { exportFonts, firstFamily, metricCompatible, isOfficeFont } = require("../../../server/pptx/fonts.cjs");

const tokens = (display: string, body = display, mono = '"JetBrains Mono", monospace') => ({ display, body, mono });
const uploaded = {
  fonts: { display: "Arimo", body: "Open Sans", mono: "Cousine" },
  substitutes: { display: "Arial", body: "Segoe UI" },
};
const lookup = (look: unknown) => (id: string, v?: number) => (id === "t-up" && v === 3 ? look : null);

test("firstFamily: the first family of a CSS stack, unquoted", () => {
  assert.equal(firstFamily('"Inter", "Segoe UI", system-ui, sans-serif'), "Inter");
  assert.equal(firstFamily("Georgia, serif"), "Georgia");
  assert.equal(firstFamily(""), null);
  assert.equal(firstFamily(undefined), null);
});

test("a Brand panel font wins for headings and body; code keeps the template's mono font", () => {
  const f = exportFonts({ doc: { templateId: "t-up", templateVersion: 3, brand: { font: "Georgia" } }, tokens: tokens('"Georgia", serif', '"Georgia", serif', '"Cousine", monospace'), templateLook: lookup(uploaded) });
  assert.deepEqual([f.display, f.body, f.mono], ["Georgia", "Georgia", "Cousine"]);
  const builtIn = exportFonts({ doc: { templateId: "executive", brand: { font: "Calibri" } }, tokens: tokens('"Calibri", sans-serif', '"Calibri", sans-serif', '"JetBrains Mono", monospace'), templateLook: lookup(null) });
  assert.deepEqual([builtIn.display, builtIn.body, builtIn.mono], ["Calibri", "Calibri", "JetBrains Mono"]);
});

test("an uploaded template: the original PowerPoint name (substitutes) beats the web font", () => {
  const f = exportFonts({ doc: { templateId: "t-up", templateVersion: 3 }, tokens: tokens('"Arimo", sans-serif', '"Open Sans", sans-serif', '"Cousine", monospace'), templateLook: lookup(uploaded) });
  assert.deepEqual([f.display, f.body, f.mono], ["Arial", "Segoe UI", "Cousine"]);
  // Arimo -> Arial is metric-compatible: no note. Open Sans -> Segoe UI is not: replaced + metrics.
  assert.equal(f.notes.filter((n: any) => n.role === "display").length, 0);
  assert.deepEqual(f.notes.filter((n: any) => n.role === "body").map((n: any) => n.kind).sort(), ["font", "font-metrics"]);
  assert.deepEqual(f.notes.find((n: any) => n.kind === "font"), { kind: "font", role: "body", from: "Open Sans", to: "Segoe UI" });
  assert.ok(f.notes.some((n: any) => n.kind === "font-not-office" && n.name === "Cousine"));
  assert.deepEqual([...f.wideRoles], ["body"]);
});

test("a built-in template: the token's first family as it is, even a non-Office font", () => {
  const f = exportFonts({ doc: { templateId: "executive" }, tokens: tokens('"Inter", "Segoe UI", sans-serif'), templateLook: lookup(uploaded) });
  assert.deepEqual([f.display, f.body], ["Inter", "Inter"]);
  assert.equal(f.mono, "JetBrains Mono");
  assert.deepEqual(f.notes.filter((n: any) => n.kind === "font-not-office").map((n: any) => n.name).sort(), ["Inter", "JetBrains Mono"]);
  assert.equal(f.notes.filter((n: any) => n.kind === "font" || n.kind === "font-metrics").length, 0, "written as drawn: nothing replaced");
});

test("fallback Arial / Consolas only when nothing resolves", () => {
  const none = exportFonts({ doc: { templateId: "t-gone", templateVersion: 1 }, tokens: { display: "", body: "", mono: "" }, templateLook: lookup(null) });
  assert.deepEqual([none.display, none.body, none.mono], ["Arial", "Arial", "Consolas"]);
  const noDoc = exportFonts({ doc: null, tokens: null, templateLook: null });
  assert.deepEqual([noDoc.display, noDoc.body, noDoc.mono], ["Arial", "Arial", "Consolas"]);
});

test("metric-compatible pairs and the Office list", () => {
  assert.ok(metricCompatible("Arimo", "Arial"));
  assert.ok(metricCompatible("Liberation Serif", "Times New Roman"));
  assert.ok(metricCompatible("Carlito", "Calibri"));
  assert.ok(metricCompatible("arial", "Arial"));
  assert.ok(!metricCompatible("Inter", "Arial"));
  assert.ok(isOfficeFont("Calibri") && isOfficeFont("segoe ui") && isOfficeFont("Consolas"));
  assert.ok(!isOfficeFont("Inter") && !isOfficeFont("Ubuntu"));
});
