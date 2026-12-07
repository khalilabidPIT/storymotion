import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// 007-keep-original-slides: the server side of keeping original slides.
const require = createRequire(import.meta.url);
const { generateRichStream, checkGenerateBody } = require("../../../server/rich-deck.cjs");

const page = (n: number, title: string, image = "QUJD") => ({ n, blocks: [{ x: 10, y: 20, w: 60, h: 10, size: 40, text: title }], image });

/** The plan event of a run, aborted right after it (no AI call is made). */
async function planOf(payload: unknown) {
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream(payload, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  return events.find((e) => e.type === "plan");
}

test("pdf: only the ticked pages are planned, each with its own source number", async () => {
  const plan = await planOf({ pdf: { mode: "slides", fileName: "deck.pdf", pages: [page(1, "Opening"), page(3, "Three"), page(4, "Four"), page(6, "Six")] } });
  assert.deepEqual(plan.slides.map((s: any) => [s.id, s.title, s.n]), [["s1", "Opening", 1], ["s2", "Three", 3], ["s3", "Four", 4], ["s4", "Six", 6]]);
  assert.equal(plan.title, "Opening");
});

test("pdf: the first page kept → the deck title is not read from the slides (titleFromFile)", async () => {
  const plan = await planOf({ titleFromFile: true, pdf: { mode: "slides", fileName: "deck.pdf", pages: [page(2, "Second page"), page(3, "Three")] } });
  assert.equal(plan.title, "");
  assert.ok(!JSON.stringify(plan).includes("Opening"));
});

test("generate body: titleFromFile must be a boolean", () => {
  assert.equal(checkGenerateBody({ titleFromFile: true }), null);
  assert.equal(checkGenerateBody({}), null);
  assert.equal(checkGenerateBody({ titleFromFile: "yes" }), "invalid_body");
});

// --- PowerPoint (US2, T024) ---

const AdmZip = require("adm-zip");
const { pptxOutline, pickSlides, extractPptx } = require("../../../server/rich-deck.cjs");

/** Four slides in the file, the third hidden: visible positions 1-3, file numbers 1, 2, 4. */
function samplePptx(): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`;
  add("ppt/presentation.xml", '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rA"/><p:sldId id="257" r:id="rB"/><p:sldId id="258" r:id="rC"/><p:sldId id="259" r:id="rD"/></p:sldIdLst><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  add("ppt/_rels/presentation.xml.rels", `<Relationships>${rel("rA", "slide", "slides/slide1.xml")}${rel("rB", "slide", "slides/slide2.xml")}${rel("rC", "slide", "slides/slide3.xml")}${rel("rD", "slide", "slides/slide4.xml")}</Relationships>`);
  add("ppt/slideLayouts/slideLayout1.xml", "<p:sldLayout><p:cSld><p:spTree></p:spTree></p:cSld></p:sldLayout>");
  const title = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="50" y="50"/><a:ext cx="900" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const box = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="3" name="b"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="300"/><a:ext cx="400" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const slide = (body: string, extra = "") => `<p:sld${extra}><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
  add("ppt/slides/slide1.xml", slide(title("Opening") + box("Welcome everyone")));
  add("ppt/slides/slide2.xml", slide(title("Confidential terms") + box("Secret clause 7")));
  add("ppt/slides/slide3.xml", slide(title("Hidden one"), ' show="0"'));
  add("ppt/slides/slide4.xml", slide(title("Closing") + box("Thanks")));
  for (const n of [1, 2, 3, 4]) add(`ppt/slides/_rels/slide${n}.xml.rels`, `<Relationships>${rel("r1", "slideLayout", "../slideLayouts/slideLayout1.xml")}</Relationships>`);
  return zip.toBuffer();
}

test("pptxOutline: visible slides only, with their position, file number and title", () => {
  // 009: each slide also carries its automatic tier (slide-tier.test.ts, pptx-outline-route).
  assert.deepEqual(pptxOutline(samplePptx()).map(({ n, label, title }: any) => ({ n, label, title })), [
    { n: 1, label: 1, title: "Opening" },
    { n: 2, label: 2, title: "Confidential terms" },
    { n: 3, label: 4, title: "Closing" },
  ]);
});

test("pickSlides: keeps only the listed visible positions, in source order", () => {
  const slides = extractPptx(samplePptx());
  assert.deepEqual(pickSlides(slides, [1, 3]).map((s: any) => s.title), ["Opening", "Closing"]);
  assert.deepEqual(pickSlides(slides, undefined).map((s: any) => s.title), ["Opening", "Confidential terms", "Closing"]);
});

test("pptx with rebuild: unticked slides are dropped before the plan (nothing of them reaches the AI)", async () => {
  const pptxBase64 = samplePptx().toString("base64");
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream({ pptxBase64, rebuild: [1, 3] }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  const plan = events.find((e) => e.type === "plan");
  assert.deepEqual(plan.slides.map((s: any) => [s.id, s.title, s.n]), [["s1", "Opening", 1], ["s2", "Closing", 3]]);
  // Every AI prompt is built from the plan's slides, title and outline: none carries slide 2.
  assert.ok(!JSON.stringify(events).includes("Confidential"), "no trace of the kept slide");
  assert.ok(!JSON.stringify(events).includes("Secret clause"));
});

test("pptx, first slide kept: the plan title is empty (titleFromFile)", async () => {
  const plan = await planOf({ pptxBase64: samplePptx().toString("base64"), rebuild: [2, 3], titleFromFile: true });
  assert.equal(plan.title, "");
  assert.deepEqual(plan.slides.map((s: any) => s.n), [2, 3]);
});

test("generate body: rebuild is checked", () => {
  assert.equal(checkGenerateBody({ pptxBase64: "x", rebuild: [1, 3] }), null);
  assert.equal(checkGenerateBody({ pptxBase64: "x", rebuild: [] }), "nothing_to_rebuild");
  for (const bad of ["1", [0], [1.5], [2, 1], [1, 1], [1, "2"], new Array(201).fill(1).map((_, i) => i + 1)]) {
    assert.equal(checkGenerateBody({ pptxBase64: "x", rebuild: bad }), "invalid_rebuild", JSON.stringify(bad).slice(0, 40));
  }
});

// --- Usage event (US3, T037) ---

import { startApp } from "./helpers/auth-harness.ts";
import { deckContent } from "./helpers/workspace-fixtures.ts";

test("deck_generated records keptCount (slides with `original`) next to the total slideCount", async () => {
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-user");
    const detailFor = async (content: any) => {
      const created = await h.request("POST", "/api/decks", { cookie: cookie!, body: { clientRef: `kept-ref-${content.title.length}-${Date.now()}`, title: content.title, content, cause: "created" } });
      const id = created.json.deck.id;
      const put = await h.request("PUT", `/api/decks/${id}`, { cookie: cookie!, body: { baseRevision: 1, content, checkpoint: "generated" } });
      assert.equal(put.status, 200);
      const row = h.store.db.prepare("SELECT detail FROM usage_events WHERE deck_id = ? AND type = 'deck_generated'").get(id) as any;
      return JSON.parse(row.detail);
    };
    const kept = deckContent("Kept check", 3);
    (kept.slides[0] as any).original = { fileName: "deck.pdf", n: 1, label: 1 };
    (kept.slides[2] as any).original = { fileName: "deck.pdf", n: 3, label: 3 };
    const withKept = await detailFor(kept);
    assert.equal(withKept.keptCount, 2);
    assert.equal(withKept.slideCount, 3);
    const plain = await detailFor(deckContent("Plain", 2));
    assert.equal(plain.keptCount, 0);
    assert.equal(plain.slideCount, 2);
  } finally {
    await h.close();
  }
});
