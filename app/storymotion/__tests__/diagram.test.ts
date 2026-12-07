import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { connectionLines, parseConnections } from "../rich/diagram.ts";
import { applyRichEvent, emptyRichDeck } from "../rich/deck.ts";
import { buildDeckHtml, type DiagramSpec } from "../rich/shell.ts";
import { parseDeckHtml } from "../rich/importHtml.ts";

const require = createRequire(import.meta.url);
const { normSpec, checkDiagram, isTangled } = require("../../../server/diagram.cjs");
const { buildSlidePrompt, buildSlideEditPrompt } = require("../../../server/rich-deck.cjs");

/** Slide 4 of the Crosslync deck, as the trace-only pass read it. */
const traced = () =>
  normSpec({
    isDiagram: true,
    containers: [
      { id: "staging", label: "Staging", contains: ["meta_data", "file_data"] },
      { id: "amip", label: "Automated Master Import Process", contains: ["pre_importer", "idf_file", "importer"] },
    ],
    nodes: [
      { id: "meta_data", label: "Meta-Data", kind: "box", container: "staging" },
      { id: "file_data", label: "File-Data", kind: "box", container: "staging" },
      { id: "pre_importer", label: "Pre-Importer", kind: "box", container: "amip" },
      { id: "idf_file", label: "Intermediate Data Format File", kind: "document", container: "amip" },
      { id: "importer", label: "Importer", kind: "box", container: "amip" },
      { id: "teamcenter_ua", label: "Teamcenter UA", kind: "database", container: null },
    ],
    edges: [
      { from: "meta_data", to: "amip", style: "solid", arrow: "end", label: null, endsOn: "BORDER of container amip" },
      { from: "file_data", to: "importer", style: "solid", arrow: "end", label: "input" },
      { from: "pre_importer", to: "idf_file", style: "solid", arrow: "end", label: "generates" },
      { from: "pre_importer", to: "teamcenter_ua", style: "dashed", arrow: "both", label: "Teamcenter Connect for Delta Import" },
      { from: "importer", to: "ghost", style: "solid", arrow: "end" }, // unknown id: dropped
    ],
    unclear: ["The short dashed edge into Pre-Importer has a loose start."],
  }) as DiagramSpec;

const svg = (pairs: Array<[string, string]>) =>
  `<svg>${pairs.map(([a, b]) => `<path data-from="${a}" data-to="${b}" d="M0 0"/>`).join("")}</svg>`;

test("normSpec keeps a valid structure and drops edges to unknown ids", () => {
  const spec = traced();
  assert.equal(spec.edges.length, 4);
  assert.deepEqual(spec.unclear, ["The short dashed edge into Pre-Importer has a loose start."]);
  assert.equal(normSpec({ isDiagram: false }), null);
  assert.equal(normSpec({ isDiagram: true, nodes: [{ id: "a", label: "A" }], edges: [] }), null);
});

test("checkDiagram catches the slide-4 bug: Meta-Data drawn into Pre-Importer instead of the group", () => {
  const spec = traced();
  const right = svg([["meta_data", "amip"], ["file_data", "importer"], ["pre_importer", "idf_file"], ["teamcenter_ua", "pre_importer"]]);
  assert.deepEqual(checkDiagram(right, [spec]), []); // "both" connections may be drawn either way round
  const wrong = svg([["meta_data", "pre_importer"], ["file_data", "importer"], ["pre_importer", "idf_file"], ["pre_importer", "teamcenter_ua"]]);
  const issues = checkDiagram(wrong, [spec]);
  assert.equal(issues.length, 2);
  assert.match(issues[0], /^Missing: meta_data → amip .*GROUP's border/);
  assert.match(issues[1], /^Extra: a connection meta_data → pre_importer/);
  assert.match(checkDiagram(svg([["idf_file", "pre_importer"]]), [spec]).join("\n"), /Reversed: pre_importer → idf_file/);
});

test("isTangled flags diagrams too intricate to redraw reliably", () => {
  assert.equal(isTangled(traced()), false);
  assert.equal(isTangled({ ...traced(), unclear: ["a", "b", "c"] }), true);
});

test("slide and edit prompts carry the traced structure and the tagging rules", () => {
  const figure = { id: "k-image18", name: "image18.png", share: 0.29, spec: traced() };
  const prompt = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "s", guide: "g", extra: "", fromPptx: true, figures: [figure] });
  assert.match(prompt, /Figure 1 is a DIAGRAM[\s\S]*AUTHORITATIVE/);
  assert.match(prompt, /meta_data → amip .*ending on the GROUP's border/);
  assert.match(prompt, /data-from="<id>" data-to="<id>"/);
  const tangled = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "s", guide: "g", extra: "", fromPptx: true, figures: [{ ...figure, spec: { ...traced(), unclear: ["a", "b", "c"] } }] });
  assert.match(tangled, /MUST KEEP THESE ORIGINALS[\s\S]*figure 1 \(asset id "k-image18"\)/);
  const edit = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "S", html: "<h2>x</h2>", instruction: "redraw", style: "s", guide: "g", figures: [figure] });
  assert.match(edit, /Traced structure of image18\.png[\s\S]*meta_data → amip/);
});

test("connections round-trip as editable text, by visible labels", () => {
  const spec = traced();
  const text = connectionLines(spec);
  assert.equal(text.split("\n")[0], "Meta-Data → Automated Master Import Process");
  assert.match(text, /Pre-Importer ↔ Teamcenter UA \[dashed\] "Teamcenter Connect for Delta Import"/);
  const back = parseConnections(text, spec);
  assert.ok("spec" in back);
  assert.deepEqual(back.spec.edges.map((e) => [e.from, e.to, e.arrow, e.style]), spec.edges.map((e) => [e.from, e.to, e.arrow, e.style]));
  assert.deepEqual(back.spec.unclear, []); // the user has checked it
});

test("edited connections: ASCII arrows work; unknown boxes and missing arrows are explained", () => {
  const spec = traced();
  const fixed = parseConnections("meta-data -> automated master import process\nFile-Data <- Importer [dashed]", spec);
  assert.ok("spec" in fixed);
  assert.deepEqual(fixed.spec.edges.map((e) => [e.from, e.to, e.arrow, e.style]), [["meta_data", "amip", "end", "solid"], ["file_data", "importer", "start", "dashed"]]);
  const unknown = parseConnections("Meta-Data → Database", spec);
  assert.ok("error" in unknown && /no box called “Database”/.test(unknown.error));
  const noArrow = parseConnections("Meta-Data Importer", spec);
  assert.ok("error" in noArrow && /put an arrow/.test(noArrow.error));
});

test("traced structures and review notes flow into the deck and survive export / import", () => {
  let deck = applyRichEvent(emptyRichDeck("D", "technical"), { type: "plan", title: "T", slides: [{ id: "s4", title: "Architecture", figures: [{ id: "k-image18", name: "image18.png", share: 0.29 }] }] });
  deck = applyRichEvent(deck, { type: "figure-spec", id: "k-image18", spec: traced() });
  deck = applyRichEvent(deck, { type: "figure-spec", id: "k-photo", spec: null });
  deck = applyRichEvent(deck, { type: "slide", id: "s4", html: "<h2>x</h2>", review: ["Unclear in the original image18.png: loose start"] });
  assert.equal(deck.specs?.["k-image18"]?.edges.length, 4);
  assert.equal(deck.specs?.["k-photo"], null);
  assert.deepEqual(deck.slides[0].review, ["Unclear in the original image18.png: loose start"]);
  const back = parseDeckHtml(buildDeckHtml(deck));
  assert.deepEqual(back.specs, deck.specs);
  assert.deepEqual(back.slides[0].review, deck.slides[0].review);
});

test("a picture made of icons, logos or artwork must be kept as the original, first in the prompt and enforced", () => {
  const { mustKeep, missingOriginals } = require("../../../server/rich-deck.cjs");
  const art = normSpec({ isDiagram: true, artwork: true, nodes: [{ id: "a", label: "Ordering" }, { id: "b", label: "ERP" }], edges: [{ from: "a", to: "b" }] });
  assert.equal(art.artwork, true);
  assert.equal(traced().artwork, undefined, "plain diagrams carry no flag");
  assert.equal(isTangled(art), true);
  const figure = { id: "k-image31", name: "image31.jpeg", share: 0.56, spec: art };
  assert.equal(mustKeep(figure), true);
  assert.equal(mustKeep({ id: "k-x", name: "x.png", share: 0.5, spec: traced() }), false);
  const prompt = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "s", guide: "g", extra: "", fromPptx: true, figures: [figure] });
  const keepAt = prompt.indexOf("MUST KEEP THESE ORIGINALS");
  assert.ok(keepAt > 0 && keepAt < prompt.indexOf("REBUILD it as an inline SVG"), "the keep rule comes before the generic rebuild rule");
  assert.match(prompt, /figure 1 \(asset id "k-image31"\)/);
  assert.match(prompt, /other than the ones you MUST KEEP above/);
  assert.doesNotMatch(prompt, /Figure 1 is a DIAGRAM/, "no traced structure to rebuild from");
  assert.deepEqual(missingOriginals([figure], "<svg><circle/></svg>").map((f: any) => f.id), ["k-image31"]);
  assert.deepEqual(missingOriginals([figure], '<img data-ipx-asset="k-image31" alt="x">'), []);
});
