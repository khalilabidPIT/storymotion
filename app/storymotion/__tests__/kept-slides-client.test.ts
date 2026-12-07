import assert from "node:assert/strict";
import test from "node:test";
import { aiOutline, applyRichEvent, emptyRichDeck, isKept, keptSlide, planPositions, withKeptSlides, type KeptInput } from "../rich/deck.ts";
import { buildDeckHtml, type RichDeck } from "../rich/shell.ts";
import { nothingToRebuild, outlineSlides, pickerCounts, requestParts, setAll, setChoice, withPreviews, type SourceSlide } from "../rich/sourceSlides.ts";

// 007-keep-original-slides: kept slides in the browser (pure logic, no DOM).

const PIC = "data:image/jpeg;base64,/9j/AAAA";
const keep = (n: number, title = `Page ${n}`): KeptInput => ({ fileName: "Deck & Co.pdf", n, label: n, title, picture: PIC });

/** A deck right after the plan event, with the given rebuilt titles. */
function planned(titles: string[]): RichDeck {
  return applyRichEvent(emptyRichDeck("Deck", "aurora"), {
    type: "plan",
    title: "Deck",
    slides: titles.map((title, i) => ({ id: `s${i + 1}`, title })),
  });
}

test("keptSlide: a ready slide holding only the original picture", () => {
  const { slide, assetId, dataUrl } = keptSlide(keep(2, ""));
  assert.match(slide.id, /^o-[0-9a-f]{8}-2$/);
  assert.match(assetId, /^orig-[0-9a-f]{8}-2$/);
  assert.equal(dataUrl, PIC);
  assert.equal(slide.status, "ready");
  assert.equal(slide.title, "Slide 2");
  assert.deepEqual(slide.original, { fileName: "Deck & Co.pdf", n: 2, label: 2 });
  assert.equal(slide.html, `<img class="ipx-original-img" data-ipx-asset="${assetId}" alt="Original slide 2 of Deck &amp; Co.pdf">`);
  assert.equal(slide.brief, undefined);
  assert.equal(slide.figures, undefined);
  assert.equal(isKept(slide), true);
  assert.equal(isKept({ id: "s1", title: "x", status: "ready" }), false);
});

test("withKeptSlides: plan slides go to their source positions, kept slides to theirs", () => {
  const deck = withKeptSlides(planned(["One", "Three", "Four", "Six"]), [1, 3, 4, 6], [keep(2), keep(5)]);
  assert.deepEqual(deck.slides.map((s) => s.title), ["One", "Page 2", "Three", "Four", "Page 5", "Six"]);
  const kept = deck.slides.filter(isKept);
  assert.equal(kept.length, 2);
  for (const s of kept) {
    const id = /data-ipx-asset="([^"]+)"/.exec(s.html ?? "")![1];
    assert.equal(deck.assets?.[id], PIC);
  }
});

test("planPositions: a plan slide's own source number wins over its rank", () => {
  // A blank page the server skipped: the plan has fewer slides than `rebuild`.
  const positions = planPositions([{ id: "s1", title: "One", n: 1 }, { id: "s2", title: "Four", n: 4 }], [1, 3, 4]);
  assert.deepEqual(positions, [1, 4]);
  assert.deepEqual(planPositions([{ id: "s1", title: "One" }, { id: "s2", title: "Three" }], [1, 3]), [1, 3]);
  const deck = withKeptSlides(planned(["One", "Four"]), positions, [keep(2)]);
  assert.deepEqual(deck.slides.map((s) => s.title), ["One", "Page 2", "Four"]);
});

test("withKeptSlides: fewer plan slides than rebuild leaves the missing positions out", () => {
  const deck = withKeptSlides(planned(["One"]), [1, 3], [keep(2)]);
  assert.deepEqual(deck.slides.map((s) => s.title), ["One", "Page 2"]);
});

test("withKeptSlides: a second plan event (regenerate) does not duplicate kept slides", () => {
  const once = withKeptSlides(planned(["One", "Three"]), [1, 3], [keep(2)]);
  const again = withKeptSlides(applyRichEvent(once, { type: "plan", title: "Deck", slides: [{ id: "s1", title: "One" }, { id: "s2", title: "Three" }] }), [1, 3], [keep(2)]);
  assert.equal(again.slides.filter(isKept).length, 1);
  assert.equal(again.slides.length, 3);
});

test("withKeptSlides: nothing to rebuild gives a deck of originals", () => {
  const deck = withKeptSlides(emptyRichDeck("Deck", "aurora"), [], [keep(1), keep(2)]);
  assert.deepEqual(deck.slides.map((s) => s.title), ["Page 1", "Page 2"]);
  assert.ok(deck.slides.every((s) => s.status === "ready"));
});

test("aiOutline: kept slides are invisible to the AI", () => {
  const deck = withKeptSlides(planned(["One", "Three"]), [1, 3], [keep(2, "Secret disclaimer")]);
  const three = deck.slides[2];
  const o = aiOutline(deck, three.id);
  assert.deepEqual(o.outline, ["One", "Three"]);
  assert.equal(o.index, 1);
  assert.ok(!JSON.stringify(o).includes("Secret"));
});

test("buildDeckHtml: a kept slide carries its origin for the runtime and for re-import", () => {
  const deck = withKeptSlides(planned(["One"]), [1], [keep(2)]);
  const html = buildDeckHtml({ ...deck, slides: deck.slides.map((s) => ({ ...s, status: "ready", html: s.html ?? "<h1>One</h1>" })) });
  const data = JSON.parse(/<script type="application\/json" id="ipx-data">([\s\S]*?)<\/script>/.exec(html)![1].replace(/\\u003c/g, "<"));
  const kept = data.slides.find((s: { original?: unknown }) => s.original);
  assert.deepEqual(kept.original, { fileName: "Deck & Co.pdf", n: 2, label: 2 });
  // The runtime marks the slide and the stage, and draws the picture whole on black.
  assert.match(html, /ipx-original/);
  assert.match(html, /ipx-showing-original/);
  assert.match(html, /\.ipx-original-img\{[^}]*object-fit:contain/);
});

// --- Picker state (sourceSlides.ts) ---

const src = (n: number, keepable = true, choice: SourceSlide["choice"] = "rebuild"): SourceSlide => ({ n, label: n, title: `T${n}`, keepable, choice });

test("picker: counts, tick and untick all, request parts", () => {
  let slides = [src(1), src(2), src(3, false)];
  assert.deepEqual(pickerCounts(slides), { rebuilt: 3, kept: 0 });
  slides = setAll(slides, "keep");
  assert.deepEqual(slides.map((s) => s.choice), ["keep", "keep", "rebuild"]); // not keepable: stays rebuilt
  assert.deepEqual(pickerCounts(slides), { rebuilt: 1, kept: 2 });
  assert.deepEqual(requestParts(slides), { rebuild: [3], keepNs: [1, 2], titleFromFile: true, tiers: ["A"] });
  assert.equal(nothingToRebuild(slides), false);
  slides = setAll(slides, "rebuild");
  assert.deepEqual(requestParts(slides), { rebuild: [1, 2, 3], keepNs: [], titleFromFile: false, tiers: ["A", "A", "A"] });
  assert.equal(nothingToRebuild([src(1, true, "keep")]), true);
});

test("picker (PowerPoint): titles first, nothing keepable until the pictures arrive", () => {
  let slides = outlineSlides([{ n: 1, label: 1, title: "A" }, { n: 2, label: 3, title: "" }]);
  assert.deepEqual(slides.map((s) => [s.label, s.keepable, s.choice]), [[1, false, "rebuild"], [3, false, "rebuild"]]);
  slides = setChoice(slides, 2, "keep");
  assert.equal(slides[1].choice, "rebuild", "not keepable yet");
  slides = withPreviews(slides, new Map([[2, PIC]]));
  assert.deepEqual(slides.map((s) => s.keepable), [false, true]);
  slides = setChoice(slides, 2, "keep");
  assert.deepEqual(requestParts(slides), { rebuild: [1], keepNs: [2], titleFromFile: false, tiers: ["A"] });
  // Pictures arriving later keep the choices already made.
  assert.equal(withPreviews(slides, new Map([[1, PIC]]))[1].choice, "keep");
});

// --- US3 (T036): re-import, AI edit targets ---

import { parseDeckHtml } from "../rich/importHtml.ts";
import { aiEditTargets } from "../rich/deck.ts";

/** A deck with slides One, kept Page 2, Three, exported and read back. */
function exported(edit: (deck: RichDeck) => RichDeck = (d) => d): RichDeck {
  return parseDeckHtml(buildDeckHtml(edit(withKeptSlides(planned(["One", "Three"]), [1, 3], [keep(2)]))));
}
const ready = (d: RichDeck): RichDeck => ({ ...d, slides: d.slides.map((s) => ({ ...s, status: "ready", html: s.html ?? `<h1>${s.title}</h1>` })) });

test("re-import: a kept slide stays kept, with its picture", () => {
  const deck = exported(ready);
  const kept = deck.slides.filter(isKept);
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0].original, { fileName: "Deck & Co.pdf", n: 2, label: 2 });
  const asset = /data-ipx-asset="([^"]+)"/.exec(kept[0].html!)![1];
  assert.equal(deck.assets?.[asset], PIC);
});

test("re-import: an invalid `original` or other html makes it a normal slide", () => {
  const bad: Array<(o: any, s: any) => void> = [
    (o) => (o.fileName = ""),
    (o) => (o.fileName = "x".repeat(256)),
    (o) => (o.fileName = 7),
    (o) => (o.n = 0),
    (o) => (o.n = 1.5),
    (o) => (o.label = "2"),
    (_o, s) => (s.html = `<h1>Anything</h1>`),
    (_o, s) => (s.html = `${s.html}<script>alert(1)</script>`),
  ];
  for (const spoil of bad) {
    const deck = exported((d) => {
      const r = ready(d);
      const s = r.slides.find(isKept)! as any;
      s.original = { ...s.original };
      spoil(s.original, s);
      return r;
    });
    assert.equal(deck.slides.filter(isKept).length, 0, spoil.toString());
    assert.equal(deck.slides.length, 3);
  }
});

test("aiEditTargets: All slides skips kept slides; This slide on a kept slide is refused", () => {
  const deck = ready(withKeptSlides(planned(["One", "Three"]), [1, 3], [keep(2)]));
  const all = aiEditTargets(deck, "all", 0);
  assert.deepEqual(all.targets.map((s) => s.title), ["One", "Three"]);
  assert.equal(all.refused, undefined);
  const onKept = aiEditTargets(deck, "slide", 1);
  assert.deepEqual(onKept.targets, []);
  assert.equal(onKept.refused, "This is an original slide; AI changes are off for it.");
  assert.deepEqual(aiEditTargets(deck, "slide", 2).targets.map((s) => s.title), ["Three"]);
  const onlyKept = ready(withKeptSlides(planned([]), [], [keep(1), keep(2)]));
  assert.match(aiEditTargets(onlyKept, "all", 0).refused ?? "", /original/);
});

test("retry outline: the AI sees no kept titles and an index without kept slides", () => {
  const deck = withKeptSlides(planned(["One", "Three"]), [1, 3], [keep(2, "Secret page")]);
  assert.deepEqual(aiOutline(deck, deck.slides[2].id), { outline: ["One", "Three"], index: 1 });
});

// --- 009-faithful-futuristic-import (T008, T018): tiers in the picker and on saved slides ---
import { pdfSlideSummary, setTier } from "../rich/sourceSlides.ts";
import { generateRichSlide } from "../rich/client.ts";

test("tiers: the outline's tier is pre-set and can be changed or reset per slide", () => {
  let slides = outlineSlides([{ n: 1, label: 1, title: "Cover", tier: "A", tierReason: "title and picture" }, { n: 2, label: 2, title: "Dashboard", tier: "B", tierReason: "5 columns, 26 text boxes" }, { n: 3, label: 4, title: "Old server" }]);
  assert.deepEqual(slides.map((s) => [s.tier, s.autoTier]), [["A", "A"], ["B", "B"], ["A", "A"]]);
  assert.equal(slides[1].tierReason, "5 columns, 26 text boxes");
  slides = setTier(slides, 1, "B");
  assert.equal(slides[0].tier, "B");
  assert.equal(setTier(slides, 1, "auto")[0].tier, "A");
  // Ticking / unticking keeps the tiers.
  assert.deepEqual(setAll(slides, "rebuild").map((s) => s.tier), ["B", "B", "A"]);
});

test("tiers: requestParts sends one tier per rebuilt slide, none for kept ones", () => {
  let slides = withPreviews(outlineSlides([{ n: 1, label: 1, title: "A", tier: "A" }, { n: 2, label: 2, title: "B", tier: "B" }, { n: 3, label: 3, title: "C", tier: "A" }]), new Map([[1, PIC], [2, PIC], [3, PIC]]));
  slides = setChoice(slides, 1, "keep");
  slides = setTier(slides, 3, "B");
  const parts = requestParts(slides);
  assert.deepEqual(parts.rebuild, [2, 3]);
  assert.deepEqual(parts.tiers, ["B", "B"]);
});

test("tiers: a PDF page's summary counts words, blocks, columns and tables", () => {
  const grid = [10, 40, 70].flatMap((x) => [20, 45, 70].map((y) => ({ x, y, text: `cell ${x} ${y}` })));
  const s = pdfSlideSummary(grid, [{ w: 5, h: 5 }, { w: 50, h: 50 }]);
  assert.deepEqual(s, { words: 27, blocks: 9, columns: 3, pictures: 2, smallPictures: 1, table: true });
  assert.deepEqual(pdfSlideSummary([{ x: 10, y: 10, text: "Hello world" }]), { words: 2, blocks: 1, columns: 0, pictures: 0, smallPictures: 0, table: false });
});

test("tiers: the plan's tier is kept on the slide, and a fallback updates it", () => {
  let deck = applyRichEvent(emptyRichDeck("D", "capgemini-group"), { type: "plan", title: "D", slides: [{ id: "s1", title: "One", tier: "B", texts: ["One"] }, { id: "s2", title: "Two" }] });
  assert.equal(deck.slides[0].tier, "B");
  assert.equal(deck.slides[1].tier, undefined);
  assert.equal("texts" in deck.slides[0], false); // the slide check's texts are not kept with the deck
  deck = applyRichEvent(deck, { type: "slide", id: "s1", html: "<h1>One</h1>", tier: "A" });
  assert.equal(deck.slides[0].tier, "A");
});

test("tiers: regenerating a slide sends its tier; a deck saved before 009 sends none (server default A)", async () => {
  const sent: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ html: "<h1>x</h1>", review: [], specs: {} }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const deck = { ...emptyRichDeck("D", "capgemini-group"), source: { kind: "pptx" as const }, slides: [{ id: "s1", title: "One", status: "ready" as const, tier: "B" as const }, { id: "s2", title: "Old", status: "ready" as const }] } as RichDeck;
    await generateRichSlide(deck, deck.slides[0]);
    await generateRichSlide(deck, deck.slides[1]);
    assert.equal(sent[0].tier, "B");
    assert.equal("tier" in sent[1], false);
    assert.equal(sent[1].source, "pptx");
  } finally {
    globalThis.fetch = real;
  }
});
