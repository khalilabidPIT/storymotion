import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { textBlocks, type PdfTextItem } from "../rich/pdfText.ts";
import { figurePayload } from "../rich/client.ts";
import { emptyRichDeck } from "../rich/deck.ts";

const require = createRequire(import.meta.url);
const { normPdfPages, pdfSlides, pdfSlideBrief, pdfDocumentText, pdfDocumentSlideCount, buildSlidePrompt, buildSlideEditPrompt, generateRichStream } = require("../../../server/rich-deck.cjs");

/** A pdf.js viewport transform at scale 1 for a W×H page (PDF y points up, the viewport's down). */
const viewport = (h: number) => [1, 0, 0, -1, 0, h];
/** A text run of `size` pt whose baseline starts at (x, yFromTop). */
const run = (str: string, x: number, yFromTop: number, size: number, h: number, width = str.length * size * 0.5, hasEOL = false): PdfTextItem => ({
  str, transform: [size, 0, 0, size, x, h - yFromTop], width, hasEOL,
});

test("pdf text: runs on a baseline make a line, wrapped lines one block, a bullet starts a new block", () => {
  const W = 800, H = 450;
  const items = [
    run("Quarterly", 40, 60, 32, H, 150),
    run("results", 196, 60, 32, H, 110, true),
    run("Revenue grew in every region and", 40, 140, 16, H, 260, true),
    run("margins held.", 40, 160, 16, H, 100, true),
    run("• Europe +12%", 40, 200, 16, H, 110, true),
    run("", 0, 0, 0, H, 0, true),
    run("• Americas +8%", 40, 220, 16, H, 115, true),
  ];
  const blocks = textBlocks(items, viewport(H), W, H);
  assert.deepEqual(blocks.map((b) => b.text), ["Quarterly results", "Revenue grew in every region and margins held.", "• Europe +12%", "• Americas +8%"]);
  assert.equal(blocks[0].size, 32);
  assert.equal(blocks[0].x, 5); // 40 / 800
  assert.ok(Math.abs(blocks[0].y - ((60 - 32) / H) * 100) < 0.2);
  assert.ok(blocks[1].h > blocks[2].h, "the wrapped paragraph spans two lines");
});

test("pdf text: a far-apart run on the same baseline is a separate block (columns)", () => {
  const W = 800, H = 450;
  const blocks = textBlocks([run("Before", 40, 100, 18, H, 60), run("After", 500, 100, 18, H, 50)], viewport(H), W, H);
  assert.deepEqual(blocks.map((b) => b.text), ["Before", "After"]);
});

test("pdf text: a short line over a longer one is a line break (' / '), not a wrap", () => {
  const W = 800, H = 450;
  const blocks = textBlocks([run("Assess", 40, 100, 20, H, 60, true), run("Inventory and risks", 40, 124, 20, H, 190, true)], viewport(H), W, H);
  assert.deepEqual(blocks.map((b) => b.text), ["Assess / Inventory and risks"]);
});

test("pdf text: a whitespace run spanning a gap does not glue two texts together", () => {
  const W = 800, H = 450;
  const items = [run("Acme Corp — Confidential", 40, 430, 10, H, 120), run(" ", 160, 430, 10, H, 560), run("4", 740, 430, 10, H, 6)];
  assert.deepEqual(textBlocks(items, viewport(H), W, H).map((b) => b.text), ["Acme Corp — Confidential", "4"]);
});

const page = (n: number, blocks: Array<Partial<{ x: number; y: number; w: number; h: number; size: number; text: string }>>, image = "") => ({
  n, image, blocks: blocks.map((b) => ({ x: 10, y: 50, w: 40, h: 5, size: 14, ...b })),
});

test("pdf slides: footers, page numbers and repeated lines are dropped; the title is the biggest upper text", () => {
  const pages = normPdfPages([1, 2, 3, 4].map((n) =>
    page(n, [
      { text: "Acme confidential", y: 94, size: 8 },
      { text: `${n} / 4`, y: 94, x: 90, size: 8 },
      { text: `Kicker ${["alpha", "beta", "gamma", "delta"][n - 1]}`, y: 8, size: 12 },
      { text: `Headline number ${n}`, y: 14, size: 36 },
      { text: `Body point for page ${n}`, y: 40 },
    ], "QUJD"),
  ));
  const slides = pdfSlides(pages);
  assert.equal(slides.length, 4);
  assert.equal(slides[1].title, "Headline number 2");
  assert.deepEqual(slides[1].blocks.map((b: { text: string }) => b.text), ["Kicker beta", "Headline number 2", "Body point for page 2"]);
  const brief = pdfSlideBrief(slides[1]);
  assert.match(brief, /LAYOUT OF THE ORIGINAL SLIDE/);
  assert.match(brief, /- \[x10 y14 w40 h5\] text: "Headline number 2" \(36pt\)/);
  assert.doesNotMatch(brief, /confidential/);
});

test("pdf slides: a picture-only page is kept (untitled) and an empty deck is refused", () => {
  const slides = pdfSlides(normPdfPages([page(1, [], "QUJD")]));
  assert.equal(slides.length, 1);
  assert.equal(slides[0].untitled, true);
  assert.match(pdfSlideBrief(slides[0]), /read it from the attached page image/);
  assert.throws(() => pdfSlides(normPdfPages([page(1, [])])), /no text or pages/);
});

test("pdf pages: malformed input is dropped", () => {
  const pages = normPdfPages([null, { n: 2, blocks: [{ text: "  a   b " }, { text: 3 }, null], image: "not base64!" }]);
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].blocks.map((b: { text: string }) => b.text), ["a b"]);
  assert.equal(pages[0].image, "");
});

test("pdf document: text in reading order without chrome; slide count grows with length", () => {
  const pages = normPdfPages([1, 2, 3, 4].map((n) => page(n, [{ text: "Report 2026", y: 3 }, { text: `Paragraph ${n}.` }, { text: String(n), y: 95 }])));
  assert.equal(pdfDocumentText(pages), "Paragraph 1.\n\nParagraph 2.\n\nParagraph 3.\n\nParagraph 4.");
  assert.throws(() => pdfDocumentText(normPdfPages([page(1, [])])), /no readable text/);
  assert.equal(pdfDocumentSlideCount(1), 6);
  assert.equal(pdfDocumentSlideCount(10), 10);
  assert.equal(pdfDocumentSlideCount(80), 15);
});

const pageFigure = { id: "k-p1", name: "page-1.jpg", share: 1, page: true, spec: null, mediaType: "image/jpeg", data: "QUJD" };

test("pdf prompts: the page render is a reference, never placed on the slide", () => {
  const prompt = buildSlidePrompt({
    deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "", guide: "", extra: "",
    fromPptx: true, keepLook: true, figures: [pageFigure],
  });
  assert.match(prompt, /ATTACHED PAGE/);
  assert.match(prompt, /Never place the page image itself on the slide/);
  assert.doesNotMatch(prompt, /KEEP THE ORIGINAL/);
  assert.match(prompt, /a page of a PDF deck/);
  const edit = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<h1>A</h1>", instruction: "bigger", style: "", guide: "", figures: [pageFigure] });
  assert.match(edit, /THE ORIGINAL PDF PAGE/);
  assert.doesNotMatch(edit, /data-ipx-asset="ASSET_ID"/);
});

test("pdf import: a slide deck is planned page by page, the page render sent once as an asset", async () => {
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream(
    { pdf: { mode: "slides", fileName: "deck.pdf", pages: [page(1, [{ text: "Opening title", y: 20, size: 40 }], "QUJD"), page(2, [{ text: "Second", y: 20, size: 40 }], "REVG")] } },
    (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); },
    ctrl.signal,
  );
  const plan = events.find((e) => e.type === "plan");
  assert.equal(plan.title, "Opening title");
  assert.deepEqual(plan.slides.map((s: any) => s.title), ["Opening title", "Second"]);
  assert.equal(plan.slides[0].figures[0].page, true);
  assert.match(plan.slides[0].brief, /"Opening title" \(40pt\)/);
  const assets = events.filter((e) => e.type === "asset");
  assert.deepEqual(assets.map((a) => [a.mediaType, a.data]), [["image/jpeg", "QUJD"], ["image/jpeg", "REVG"]]);
  assert.ok(!events.some((e) => e.type === "done"), "aborted before any slide");
});

test("pdf import: the page flag survives a retry / AI edit payload", () => {
  const deck = { ...emptyRichDeck("D", "neutral"), assets: { "k-p1": "data:image/jpeg;base64,QUJD" } };
  const slide = { id: "s1", title: "A", status: "ready" as const, figures: [{ id: "k-p1", name: "page-1.jpg", share: 1, page: true }] };
  assert.deepEqual(figurePayload(deck, slide), [{ id: "k-p1", name: "page-1.jpg", share: 1, mediaType: "image/jpeg", data: "QUJD", page: true }]);
});

// --- pictures --------------------------------------------------------------

import { imageBoxes, pictureBoxes } from "../rich/pdfText.ts";

const OPS = { save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77, paintImageXObject: 85, paintInlineImageXObject: 86 };

test("pdf pictures: image boxes follow save / restore, transforms and form XObjects", () => {
  const H = 450;
  const fn = [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore, OPS.paintFormXObjectBegin, OPS.save, OPS.transform, OPS.paintInlineImageXObject, OPS.restore, OPS.paintFormXObjectEnd, OPS.paintImageXObject];
  const args = [[], [80, 0, 0, 60, 100, 300], ["img1"], [], [[1, 0, 0, 1, 400, 0], null], [], [50, 0, 0, 50, 10, 10], [{}], [], [], ["img2"]];
  const boxes = imageBoxes(fn, args, OPS, viewport(H));
  // An upright XObject image keeps its id (its own pixels can be used); an inline image has none.
  assert.deepEqual(boxes[0], { left: 100, top: H - 360, right: 180, bottom: H - 300, image: "img1" });
  assert.deepEqual(boxes[1], { left: 410, top: H - 60, right: 460, bottom: H - 10 });
  // After restore + form end the matrix is back to identity: a 1×1 speck.
  assert.deepEqual(boxes[2], { left: 0, top: H - 1, right: 1, bottom: H, image: "img2" });
  // Mirrored: drawn from the render, not from its own pixels.
  const [flipped] = imageBoxes([OPS.transform, OPS.paintImageXObject], [[-80, 0, 0, 60, 180, 300], ["img3"]], OPS, viewport(H));
  assert.equal(flipped.image, undefined);
});

test("pdf pictures: backgrounds, specks and duplicates are dropped, the rest in reading order", () => {
  const W = 800, H = 450;
  const kept = pictureBoxes([
    { left: 0, top: 0, right: 800, bottom: 450 }, // background
    { left: 400, top: 200, right: 440, bottom: 240 }, // portrait 2
    { left: 50, top: 200, right: 90, bottom: 240 }, // portrait 1
    { left: 50.5, top: 200, right: 90, bottom: 240.5 }, // its soft mask
    { left: 10, top: 10, right: 14, bottom: 14 }, // bullet speck
  ], W, H);
  assert.deepEqual(kept.map((b) => b.left), [50, 400]);
});

test("pdf pictures: kept as figures after the page, logos repeated on every page dropped, placed by their caption", async () => {
  const pictures = (n: number) => [
    { x: 90, y: 3, w: 6, h: 6, data: "iVBORw0KGgoTE9HTw==", light: true }, // the same logo on every page
    { x: 10, y: 30, w: 6, h: 10, data: `/9j/UE9SVFJBSVQ${n}` },
  ];
  const pages = [1, 2, 3, 4].map((n) => ({
    n, image: "QUJD", pictures: pictures(n),
    blocks: [{ x: 10, y: 14, w: 40, h: 6, size: 30, text: `Team ${n}` }, { x: 18, y: 30, w: 20, h: 4, size: 16, text: `Person ${n}` }, { x: 18, y: 35, w: 20, h: 4, size: 12, text: "Role" }],
  }));
  const slides = pdfSlides(normPdfPages(pages));
  assert.equal(slides[0].pictures.length, 1, "the logo is chrome");
  const brief = pdfSlideBrief(slides[0]);
  const lines = brief.split("\n").slice(1);
  assert.match(lines[0], /"Team 1"/);
  assert.match(lines[1], /picture "page-1-picture-1.jpg"/);
  assert.match(lines[2], /"Person 1"/);

  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream({ pdf: { mode: "slides", pages } }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  const figs = events.find((e) => e.type === "plan").slides[0].figures;
  assert.deepEqual(figs.map((f: any) => [f.name, !!f.page]), [["page-1.jpg", true], ["page-1-picture-1.jpg", false]]);
  assert.ok(Math.abs(figs[1].share - 0.006) < 1e-9);
});

test("pdf pictures: the prompt numbers pictures after the page and keeps portraits", () => {
  const picture = { id: "k-p1-i1", name: "page-1-picture-1.jpg", share: 0.006, mediaType: "image/jpeg", data: "QUJD" };
  const prompt = buildSlidePrompt({
    deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "", guide: "", extra: "",
    fromPptx: true, keepLook: true, figures: [pageFigure, picture],
  });
  assert.match(prompt, /ATTACHED PAGE/);
  assert.match(prompt, /attached separately after it/);
  assert.match(prompt, /2\. page-1-picture-1\.jpg — covers 1% of the original slide — asset id "k-p1-i1"/);
  assert.match(prompt, /Portraits of people .* KEEP every original/);
  assert.doesNotMatch(prompt, /1\. page-1\.jpg/);
  const edit = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<h1>A</h1>", instruction: "x", style: "", guide: "", figures: [pageFigure, picture] });
  assert.match(edit, /THE ORIGINAL PDF PAGE/);
  assert.match(edit, /attached after the page, in this order: 2\. page-1-picture-1\.jpg \(asset id "k-p1-i1"\)/);
});

test("pdf pictures: logos are listed with the company name above them, PNG and light ones flagged", () => {
  const png = (k: number) => `iVBORw0KGgo${"A".repeat(k)}`;
  const page = {
    n: 6, image: "/9j/QUJD",
    blocks: [
      { x: 4, y: 10, w: 70, h: 8, size: 29, text: "14 strategic accounts" },
      { x: 8, y: 37, w: 11, h: 3, size: 12, text: "01 Siemens / Omterra" },
      { x: 29, y: 37, w: 11, h: 3, size: 12, text: "02 Rheinmetall Naval" },
      { x: 8, y: 50, w: 12, h: 2, size: 12, text: "05 Robert Bosch / BSH" },
    ],
    pictures: [
      { x: 34, y: 41, w: 10, h: 5, data: png(1), light: true }, // Rheinmetall
      { x: 18, y: 42, w: 9, h: 4, data: png(2), light: true }, // Omterra
      { x: 8, y: 42, w: 9, h: 3, data: png(3), light: true }, // Siemens
      { x: 8, y: 55, w: 9, h: 4, data: "/9j/Qk9TQ0g=" }, // Bosch, a JPEG
      { x: 50, y: 50, w: 5, h: 5, data: "R0lGODlh" }, // not a JPEG or PNG: dropped
    ],
  };
  const [p] = normPdfPages([page]);
  assert.equal(p.pictures.length, 4);
  const lines = pdfSlideBrief(pdfSlides([p])[0]).split("\n").slice(1);
  const at = (re: RegExp) => lines.findIndex((l: string) => re.test(l));
  assert.ok(at(/"01 Siemens/) < at(/picture-3\.png/) && at(/picture-3\.png/) < at(/picture-2\.png/) && at(/picture-2\.png/) < at(/"02 Rheinmetall/), lines.join("\n"));
  assert.match(lines[at(/picture-3\.png/)], /goes with "01 Siemens \/ Omterra" — white artwork on a transparent background/);
  assert.match(lines[at(/picture-1\.png/)], /goes with "02 Rheinmetall Naval"/);
  assert.match(lines[at(/picture-4\.jpg/)], /goes with "05 Robert Bosch \/ BSH"$/);
});

test("pdf pictures: PNG pictures are sent with their media type; edits get the original layout", async () => {
  const pages = [{ n: 1, image: "/9j/QUJD", blocks: [{ x: 8, y: 37, w: 11, h: 3, size: 12, text: "01 ABB" }], pictures: [{ x: 8, y: 42, w: 9, h: 3, data: "iVBORw0KGgoQUJC", light: true }] }];
  const events: any[] = [];
  const ctrl = new AbortController();
  await generateRichStream({ pdf: { mode: "slides", pages } }, (e: any) => { events.push(e); if (e.type === "plan") ctrl.abort(); }, ctrl.signal);
  const figs = events.find((e) => e.type === "plan").slides[0].figures;
  assert.deepEqual(figs.map((f: any) => f.name), ["page-1.jpg", "page-1-picture-1.png"]);
  const assets = events.filter((e) => e.type === "asset");
  assert.deepEqual(assets.map((e) => e.mediaType), ["image/jpeg", "image/png"]);
  const pageFig = { ...figs[0], mediaType: "image/jpeg", data: "/9j/QUJD", page: true, spec: null };
  const layout = pdfSlideBrief(pdfSlides(normPdfPages(pages))[0]);
  const edit = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<h1>A</h1>", instruction: "add the logos", style: "", guide: "", figures: [pageFig, figs[1]], layout });
  assert.match(edit, /picture "page-1-picture-1\.png" \(attached\) — goes with "01 ABB"/);
  assert.match(edit, /which logo goes with which company/);
  const slideGen = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: layout }, style: "", guide: "", extra: "", fromPptx: true, keepLook: true, figures: [pageFig, { ...figs[1], id: "k-p1-i1" }] });
  assert.match(slideGen, /Logos of the companies, clients or partners the slide names .* are CONTENT/);
});
