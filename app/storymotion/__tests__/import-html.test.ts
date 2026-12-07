import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { buildDeckHtml, type RichDeck } from "../rich/shell.ts";
import { paletteFromTokens, parseDeckHtml } from "../rich/importHtml.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** A deck as the editor holds it: one slide shows an original picture, one is still generating. */
const deck = (): RichDeck => ({
  title: "Crosslync migration",
  templateId: "technical",
  brand: { font: "Inter", logoUrl: PNG },
  source: { kind: "pptx", fileName: "migration.pptx" },
  slides: [
    {
      id: "s1",
      title: "Monitoring",
      chapter: "PROOF",
      layout: "split",
      brief: "- live runs",
      figures: [{ id: "k-image28", name: "image28.png", share: 0.7 }],
      status: "ready",
      html: '<h2 class="h2">Every run</h2><figure class="shot"><img data-ipx-asset="k-image28" alt="dashboard"></figure>',
    },
    { id: "s2", title: "Pipeline", status: "ready", html: "<h2>Flow</h2>" },
    { id: "s3", title: "Ask", status: "pending", brief: "- approve" },
  ],
  assets: { "k-image28": PNG, "k-unused": PNG },
});

test("an exported deck re-opens with its template, brand, source, slides and pictures", () => {
  const back = parseDeckHtml(buildDeckHtml(deck()));
  assert.equal(back.title, "Crosslync migration");
  assert.equal(back.templateId, "technical");
  assert.deepEqual(back.brand, { font: "Inter", logoUrl: PNG });
  assert.deepEqual(back.source, { kind: "pptx", fileName: "migration.pptx" });
  // Only finished slides are exported; they come back ready to edit, with their editing data.
  assert.deepEqual(back.slides.map((s) => [s.id, s.status]), [["s1", "ready"], ["s2", "ready"]]);
  assert.equal(back.slides[0].html, deck().slides[0].html);
  assert.equal(back.slides[0].brief, "- live runs");
  assert.equal(back.slides[0].layout, "split");
  assert.deepEqual(back.slides[0].figures, [{ id: "k-image28", name: "image28.png", share: 0.7 }]);
  // The export carries only pictures its slides show.
  assert.deepEqual(back.assets, { "k-image28": PNG });
});

test("an older export (no editing data) recognises its template from the colours", () => {
  const legacy = buildDeckHtml({ ...deck(), brand: undefined }).replace(/,"doc":\{[^}]*\}\}?/, "");
  assert.doesNotMatch(legacy, /"doc":/);
  const back = parseDeckHtml(legacy);
  assert.equal(back.templateId, "technical");
  assert.equal(back.brand, undefined);
  assert.equal(back.slides.length, 2);
});

test("an older export with custom colours keeps them as a brand override", () => {
  const palette = { bg: "#101010", fg: "#fafafa", accent: "#ff0066", accent2: "#00ccff" };
  const legacy = buildDeckHtml({ ...deck(), brand: { palette } }).replace(/,"doc":\{.*?\}\}(?=\}<\/script>)/, "");
  const back = parseDeckHtml(legacy);
  assert.equal(back.templateId, "executive");
  assert.deepEqual(back.brand?.palette, palette);
});

test("files that are not StoryMotion decks are rejected with a clear message", () => {
  assert.throws(() => parseDeckHtml("<html><body><h1>Hello</h1></body></html>"), /not a StoryMotion deck/);
  assert.throws(() => parseDeckHtml('<script type="application/json" id="ipx-data">{oops</script>'), /damaged/);
  assert.throws(() => parseDeckHtml('<script type="application/json" id="ipx-data">{"slides":[]}</script>'), /no finished slides/);
});

test("paletteFromTokens reads the four brand colours", () => {
  assert.deepEqual(paletteFromTokens("--bg:#04121F;--fg:#eaf6ff;--accent:#28b7ff;--accent2:#51dec2;--muted:color-mix(…)"), {
    bg: "#04121f", fg: "#eaf6ff", accent: "#28b7ff", accent2: "#51dec2",
  });
  assert.equal(paletteFromTokens("--bg:#04121f"), null);
});

test("an HTML page StoryMotion did not export raises ForeignHtmlError (the app offers an AI rebuild)", async () => {
  const { ForeignHtmlError } = await import("../rich/importHtml.ts");
  assert.throws(() => parseDeckHtml("<html><body><svg><text>Six levels</text></svg></body></html>"), ForeignHtmlError);
});

test("HTML rebuild: the source is cleaned for the outline call and the prompt asks for text, layout and motion", () => {
  const require = createRequire(import.meta.url);
  const { prepareHtmlSource, buildHtmlPlanPrompt } = require("../../../server/rich-deck.cjs");
  const src = prepareHtmlSource(`<html><!-- note --><body><img src="data:image/png;base64,${"A".repeat(5000)}"><h1>Six   levels</h1></body></html>`);
  assert.doesNotMatch(src, /AAAA|note/);
  assert.match(src, /data:image\/removed/);
  assert.throws(() => prepareHtmlSource("just text"), /no HTML/);
  const prompt = buildHtmlPlanPrompt(src, "");
  assert.match(prompt, /LAYOUT OF THE ORIGINAL SLIDE/);
  assert.match(prompt, /MOTION IN THE ORIGINAL/);
});

// 005-admin-templates (FR-009, SC-004): a deck made with an uploaded template reopens with its look.
test("an exported deck with an uploaded template's look reopens with the same look, version and logo placement", async () => {
  const { buildDeckHtml: build, resolveBrand: resolve } = await import("../rich/shell.ts");
  const { parseDeckHtml: parse } = await import("../rich/importHtml.ts");
  const look = {
    version: 4,
    name: "Brandco",
    palette: { bg: "#101820", fg: "#f2f5f8", accent: "#ff6b35", accent2: "#2ec4b6" },
    fonts: { display: '"Poppins", system-ui', body: '"Inter", system-ui', mono: '"JetBrains Mono", monospace', href: "https://fonts.googleapis.com/css2?family=Poppins&display=swap" },
    logo: { url: "data:image/png;base64,iVBORw0KGgo=", placement: "title_closing" as const },
  };
  const deck = { title: "Q4", templateId: "t-22222222-2222-2222-2222-222222222222", templateVersion: 4, look, slides: [{ id: "s1", title: "A", status: "ready" as const, html: "<h2 class=\"h2\">A</h2>" }] };
  const back = parse(build(deck));
  assert.equal(back.templateId, deck.templateId);
  assert.equal(back.templateVersion, 4);
  assert.deepEqual(back.look, look);
  assert.deepEqual(resolve(back), resolve(deck), "same palette, fonts and logo placement");
});
