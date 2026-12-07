import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { adoptChatImages, applyRichEvent, emptyRichDeck, formatSlideSelection, insertSlidesAfter, moveSlide, parseSlideSelection, removeSlide, splitLines, withSourceLook } from "../rich/deck.ts";
import { brandPayload, buildDeckHtml, deckProgress, isLightPalette, resolveBrand, type RichDeck } from "../rich/shell.ts";
import { figurePayload } from "../rich/client.ts";
import { getTemplate } from "../templates.ts";

const require = createRequire(import.meta.url);
const { extractFragment, parsePlan, parseSlideEdit, extractPptx, deckLook, pptxSlideBrief, buildSlidePrompt, buildSlideEditPrompt, streamJsonResult } = require("../../../server/rich-deck.cjs");
const AdmZip = require("adm-zip");

const planned = (): RichDeck =>
  applyRichEvent(emptyRichDeck("Draft", "executive"), {
    type: "plan",
    title: "Quarterly update",
    slides: [
      { id: "s1", title: "Opening", chapter: "INTRO", layout: "title", brief: "- open strong" },
      { id: "s2", title: "Results", chapter: "PROOF" },
      { id: "s3", title: "Ask", chapter: "ASK" },
    ],
  });

const PNG64 = "iVBORw0KGgo=";
const withFigure = (): RichDeck => {
  let deck = applyRichEvent(emptyRichDeck("D", "technical"), {
    type: "plan",
    title: "T",
    slides: [{ id: "s1", title: "Pipeline", figures: [{ id: "k-image25", name: "image25.png", share: 0.79 }] }, { id: "s2", title: "Plain" }],
  });
  deck = applyRichEvent(deck, { type: "asset", id: "k-image25", mediaType: "image/png", data: PNG64 });
  deck = applyRichEvent(deck, { type: "asset", id: "k-unused", mediaType: "image/png", data: PNG64 });
  return deck;
};

test("plan keeps each slide's figures; asset events fill the deck's picture store", () => {
  const deck = withFigure();
  assert.deepEqual(deck.slides[0].figures, [{ id: "k-image25", name: "image25.png", share: 0.79 }]);
  assert.equal(deck.assets?.["k-image25"], `data:image/png;base64,${PNG64}`);
  // A new plan (regenerate) starts a fresh picture store.
  assert.deepEqual(applyRichEvent(deck, { type: "plan", title: "T", slides: [] }).assets, {});
});

test("figurePayload sends a slide's pictures back with their data (retry / AI edit)", () => {
  const deck = withFigure();
  assert.deepEqual(figurePayload(deck, deck.slides[0]), [{ id: "k-image25", name: "image25.png", share: 0.79, mediaType: "image/png", data: PNG64 }]);
  assert.deepEqual(figurePayload(deck, deck.slides[1]), []);
  assert.deepEqual(figurePayload({ ...deck, assets: {} }, deck.slides[0]), []);
});

test("export embeds only the pictures its slides show; the live preview carries all", () => {
  let deck = withFigure();
  deck = { ...deck, slides: deck.slides.map((s) => ({ ...s, status: "ready" as const, html: s.id === "s1" ? '<figure class="shot"><img data-ipx-asset="k-image25" alt="pipeline"></figure>' : "<h2>x</h2>" })) };
  const data = (html: string) => JSON.parse(html.match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
  assert.deepEqual(Object.keys(data(buildDeckHtml(deck)).assets), ["k-image25"]);
  assert.deepEqual(Object.keys(data(buildDeckHtml(deck, { live: true })).assets).sort(), ["k-image25", "k-unused"]);
});

test("plan event creates pending slots in order", () => {
  const deck = planned();
  assert.equal(deck.title, "Quarterly update");
  assert.deepEqual(deck.slides.map((s) => [s.id, s.status]), [["s1", "pending"], ["s2", "pending"], ["s3", "pending"]]);
  assert.equal(deck.slides[0].brief, "- open strong", "the brief is kept so a failed slide can be retried");
  assert.equal(deck.slides[0].layout, "title");
});

test("rail operations reorder and remove slides by position / id", () => {
  const moved = moveSlide(planned(), 2, 0);
  assert.deepEqual(moved.slides.map((s) => s.id), ["s3", "s1", "s2"]);
  assert.equal(moveSlide(planned(), 0, -1).slides[0].id, "s1", "out-of-range move is a no-op");
  assert.deepEqual(removeSlide(planned(), "s2").slides.map((s) => s.id), ["s1", "s3"]);
  // A slide deleted mid-generation is simply ignored when it arrives later.
  const after = applyRichEvent(removeSlide(planned(), "s2"), { type: "slide", id: "s2", html: "<p>late</p>" });
  assert.deepEqual(after.slides.map((s) => s.id), ["s1", "s3"]);
});

test("slides fill in as they arrive, in any order", () => {
  let deck = planned();
  deck = applyRichEvent(deck, { type: "slide", id: "s3", html: "<h2 class='h2'>Ask</h2>" });
  deck = applyRichEvent(deck, { type: "slide-error", id: "s2", error: "timed out" });
  assert.equal(deck.slides[2].status, "ready");
  assert.equal(deck.slides[1].status, "error");
  assert.deepEqual(deckProgress(deck), { ready: 1, pending: 1, failed: 1, total: 3 });
  // Unknown ids are ignored rather than appended.
  assert.equal(applyRichEvent(deck, { type: "slide", id: "zzz", html: "<p>x</p>" }), deck);
});

test("insertSlidesAfter places new slides right after the edited one", () => {
  const deck = insertSlidesAfter(planned(), "s1", ["<p>a</p>", "<p>b</p>"]);
  assert.equal(deck.slides.length, 5);
  assert.equal(deck.slides[0].id, "s1");
  assert.equal(deck.slides[1].html, "<p>a</p>");
  assert.equal(deck.slides[2].html, "<p>b</p>");
  assert.equal(deck.slides[3].id, "s2");
  assert.equal(new Set(deck.slides.map((s) => s.id)).size, 5);
});

test("splitLines keeps a trailing partial NDJSON line for the next chunk", () => {
  const { lines, rest } = splitLines('{"type":"ping"}\n\n{"type":"slide"');
  assert.deepEqual(lines, ['{"type":"ping"}']);
  assert.equal(rest, '{"type":"slide"');
});

test("export includes only ready slides and cannot be broken out of by slide markup", () => {
  let deck = planned();
  deck = applyRichEvent(deck, { type: "slide", id: "s1", html: "<h1 class='title'>Hi</h1><script>ipx.onEnter(() => {});</script>" });
  const html = buildDeckHtml(deck);
  const data = html.match(/<script type="application\/json" id="ipx-data">([\s\S]*?)<\/script>/);
  assert.ok(data, "deck data is embedded");
  assert.ok(!data[1].includes("</script>"), "embedded JSON never closes the script element");
  const parsed = JSON.parse(data[1]);
  assert.equal(parsed.live, false);
  assert.deepEqual(parsed.slides.map((s: { id: string }) => s.id), ["s1"]);
  assert.match(parsed.slides[0].html, /<script>ipx\.onEnter/);
});

test("live preview includes pending slots", () => {
  const html = buildDeckHtml(planned(), { live: true });
  const parsed = JSON.parse(html.match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
  assert.equal(parsed.live, true);
  assert.equal(parsed.slides.length, 3);
});

test("light templates are detected from the palette", () => {
  assert.equal(isLightPalette(getTemplate("commercial").theme.palette), true);
  assert.equal(isLightPalette(getTemplate("neutral").theme.palette), true);
  assert.equal(isLightPalette(getTemplate("executive").theme.palette), false);
});

test("brand overrides win over the template; unset values fall back", () => {
  const base = { templateId: "commercial" };
  assert.equal(resolveBrand(base).palette.bg, "#f5f7fc");
  assert.match(resolveBrand(base).fonts.display, /Archivo/);
  const palette = { bg: "#0a0a14", fg: "#f2f2f7", accent: "#12abdb", accent2: "#2b0a3d" };
  const branded = resolveBrand({ ...base, brand: { palette, font: "Poppins", logoUrl: "data:image/png;base64,AA" } });
  assert.equal(branded.palette, palette);
  assert.equal(branded.light, false);
  assert.match(branded.fonts.display, /Poppins/);
  assert.match(branded.fonts.href, /family=Poppins/);
  assert.equal(branded.logoUrl, "data:image/png;base64,AA");
});

test("the exported deck carries the brand (tokens, font, logo)", () => {
  const deck: RichDeck = { ...planned(), brand: { palette: { bg: "#111111", fg: "#eeeeee", accent: "#ff0000", accent2: "#00ff00" }, font: "Georgia", logoUrl: "data:image/png;base64,AA" } };
  const html = buildDeckHtml(deck);
  assert.match(html, /--accent:#ff0000/);
  assert.match(html, /color-scheme:dark/);
  const parsed = JSON.parse(html.match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
  assert.deepEqual(parsed.brand, brandPayload(deck));
  assert.equal(parsed.brand.logoUrl, "data:image/png;base64,AA");
  assert.doesNotMatch(parsed.brand.fontHref, /Georgia/, "system fonts are not requested from Google Fonts");
});

test("extractFragment strips fences, document wrappers and chatter", () => {
  assert.equal(extractFragment("Here you go:\n```html\n<h2 class=\"h2\">Hi</h2>\n```\nEnjoy!"), '<h2 class="h2">Hi</h2>');
  assert.equal(extractFragment("<html><body><p>x</p></body></html>"), "<p>x</p>");
  assert.equal(extractFragment('<section class="ipx-slide ipx-IPXID"><p>y</p></section>'), "<p>y</p>");
  assert.throws(() => extractFragment("Sorry, I can't do that."));
  assert.throws(() => extractFragment("<style>.a{}</style>"));
});

test("parsePlan normalises ids, chapters and content", () => {
  const plan = parsePlan('```json\n{"title":"T","slides":[{"title":"A","chapter":"intro","content":"say {hi}"},{"title":"B"}]}\n```', 2);
  assert.equal(plan.title, "T");
  assert.deepEqual(plan.slides.map((s: { id: string }) => s.id), ["s1", "s2"]);
  assert.equal(plan.slides[0].chapter, "INTRO");
  assert.equal(plan.slides[0].content, "say {hi}");
  assert.equal(plan.slides[1].content, "B");
});

test("parseSlideEdit returns the note, the edited slide and any added slides", () => {
  const out = parseSlideEdit("NOTE: Tightened the headline and added a pricing slide.\n<!--SLIDE-->\n<h2>New</h2>\n<!--SLIDE-->\n<h2>Pricing</h2>");
  assert.equal(out.note, "Tightened the headline and added a pricing slide.");
  assert.deepEqual(out.slides, ["<h2>New</h2>", "<h2>Pricing</h2>"]);
});

// A tiny .pptx built in memory: 4 slides sharing a footer and a logo; slide 2 is
// a screenshot-only slide (title + one big picture + a small icon) with notes.
function fakePptx(): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  add("ppt/presentation.xml", '<p:presentation><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  for (const m of ["diagram.png", "icon.png", "logo.png"]) zip.addFile(`ppt/media/${m}`, png);
  const sp = (text: string, ph = "") => `<p:sp><p:nvSpPr><p:cNvPr id="9" name="x"/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const pic = (rid: string, cx: number, cy: number) => `<p:pic><p:blipFill><a:blip r:embed="${rid}"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`;
  const footer = sp("Company Confidential &#169; 2026");
  for (let n = 1; n <= 4; n++) {
    const shot = n === 2;
    add(`ppt/slides/slide${n}.xml`, `<p:sld><p:cSld><p:spTree>${sp(shot ? "Automation Pipline" : `Topic ${n}`, '<p:ph type="title"/>')}${shot ? "" : sp(`Point ${n}`)}${footer}${sp(String(n))}${pic("rLogo", 100, 100)}${shot ? pic("rDiag", 900, 800) + pic("rIcon", 100, 100) : ""}</p:spTree></p:cSld></p:sld>`);
    add(`ppt/slides/_rels/slide${n}.xml.rels`, `<Relationships><Relationship Id="rLogo" Type="x/image" Target="../media/logo.png"/><Relationship Id="rDiag" Type="x/image" Target="../media/diagram.png"/><Relationship Id="rIcon" Type="x/image" Target="../media/icon.png"/>${shot ? '<Relationship Id="rN" Type="http://x/notesSlide" Target="../notesSlides/notesSlide1.xml"/>' : ""}</Relationships>`);
  }
  add("ppt/notesSlides/notesSlide1.xml", "<p:notes><a:p><a:r><a:t>Explain the three folders.</a:t></a:r></a:p><a:p><a:r><a:t>2</a:t></a:r></a:p></p:notes>");
  return zip.toBuffer();
}

test("extractPptx keeps screenshot-only slides, their figures and notes; drops footers, page numbers, logos, icons", () => {
  const slides = extractPptx(fakePptx());
  assert.equal(slides.length, 4);
  const shot = slides[1];
  assert.equal(shot.title, "Automation Pipline");
  assert.deepEqual(shot.lines, []);
  assert.deepEqual(shot.notes, ["Explain the three folders."]);
  assert.deepEqual(shot.figures.map((f: { name: string }) => f.name), ["diagram.png"]);
  assert.equal(shot.figures[0].mediaType, "image/png");
  assert.ok(shot.figures[0].share > 0.7);
  assert.deepEqual(slides[0].lines, ["Point 1"]);
  const brief = pptxSlideBrief(shot);
  assert.match(brief, /Original figures: diagram\.png \(72% of the slide\)/);
  assert.match(brief, /Speaker notes/);
  assert.doesNotMatch(brief, /Confidential/);
});

test("extractPptx reads the part of a picture the slide shows (a cropped picture)", () => {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  add("ppt/presentation.xml", '<p:presentation><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  zip.addFile("ppt/media/wheel.png", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"));
  zip.addFile("ppt/media/photo.png", Buffer.from("89504e470d0a1a0a0000000d49484453", "hex"));
  const pic = (rid: string, crop: string) => `<p:pic><p:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="700" cy="500"/></a:xfrm></p:spPr></p:pic>`;
  add("ppt/slides/slide1.xml", `<p:sld><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>PLM Drives Value</a:t></a:r></a:p></p:txBody></p:sp>${pic("rW", '<a:srcRect t="11992" b="6591"/>')}${pic("rP", '<a:srcRect l="-5000"/>')}</p:spTree></p:cSld></p:sld>`);
  add("ppt/slides/_rels/slide1.xml.rels", '<Relationships><Relationship Id="rW" Type="x/image" Target="../media/wheel.png"/><Relationship Id="rP" Type="x/image" Target="../media/photo.png"/></Relationships>');
  const [slide] = extractPptx(zip.toBuffer());
  const wheel = slide.figures.find((f: { name: string }) => f.name === "wheel.png");
  assert.deepEqual(wheel.crop, { l: 0, t: 0.11992, r: 0, b: 0.06591 });
  const photo = slide.figures.find((f: { name: string }) => f.name === "photo.png");
  assert.equal(photo.crop, undefined, "padding (a negative crop) shows the whole picture");
});

test("extractPptx keeps the portraits of a team slide and an SVG-only logo; a lone icon stays out", () => {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  add("ppt/presentation.xml", '<p:presentation><p:sldSz cx="10000" cy="10000"/></p:presentation>');
  const png = (k: number) => Buffer.from(`89504e470d0a1a0a0000000d494844${String(k).padStart(2, "0")}`, "hex");
  const title = (t: string) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const pic = (blip: string, cx: number, cy: number) => `<p:pic><p:blipFill>${blip}</p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`;
  // Slide 1: five portraits of 0.25% each (500 x 500 on 10000 x 10000).
  let rels = "";
  let tree = title("Our team");
  for (let k = 1; k <= 5; k++) {
    zip.addFile(`ppt/media/face${k}.png`, png(k));
    rels += `<Relationship Id="rF${k}" Type="x/image" Target="../media/face${k}.png"/>`;
    tree += pic(`<a:blip r:embed="rF${k}"/>`, 500, 500);
  }
  add("ppt/slides/slide1.xml", `<p:sld><p:cSld><p:spTree>${tree}</p:spTree></p:cSld></p:sld>`);
  add("ppt/slides/_rels/slide1.xml.rels", `<Relationships>${rels}</Relationships>`);
  // Slide 2: an SVG-only logo (2% of the slide) and one lone 0.25% icon.
  zip.addFile("ppt/media/logo.svg", Buffer.from('<svg viewBox="0 0 400 50" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="50"/></svg>'));
  zip.addFile("ppt/media/icon.png", png(9));
  const svgBlip = '<a:blip><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rL"/></a:ext></a:extLst></a:blip>';
  add("ppt/slides/slide2.xml", `<p:sld><p:cSld><p:spTree>${title("Welcome")}${pic(svgBlip, 4000, 500)}${pic('<a:blip r:embed="rI"/>', 500, 500)}</p:spTree></p:cSld></p:sld>`);
  add("ppt/slides/_rels/slide2.xml.rels", '<Relationships><Relationship Id="rL" Type="x/image" Target="../media/logo.svg"/><Relationship Id="rI" Type="x/image" Target="../media/icon.png"/></Relationships>');
  const [team, cover] = extractPptx(zip.toBuffer());
  assert.deepEqual(team.figures.map((f: { name: string }) => f.name).sort(), ["face1.png", "face2.png", "face3.png", "face4.png", "face5.png"]);
  // The layout names each picture at its place, so a portrait is paired with the name beside it.
  const brief = pptxSlideBrief(team);
  for (let k = 1; k <= 5; k++) assert.match(brief, new RegExp(`\\] picture face${k}\\.png`));
  assert.match(brief, /face1\.png \(under 1% of the slide\)/);
  assert.deepEqual(cover.figures.map((f: { name: string; mediaType: string }) => [f.name, f.mediaType]), [["logo.svg", "image/svg+xml"]]);
});

test("sizedSvg gives a viewBox-only SVG a pixel size so a browser draws it sharp", () => {
  const { sizedSvg } = require("../../../server/icon-crop.cjs");
  assert.match(sizedSvg('<svg viewBox="0 0 731.86 90.47" xmlns="x"><g/></svg>'), /^<svg width="1600" height="198" viewBox=/);
  assert.match(sizedSvg('<svg width="10" height="5" viewBox="0 0 200 100"><g/></svg>'), /^<svg width="1600" height="800" viewBox="0 0 200 100">/);
  assert.equal(sizedSvg("<svg><g/></svg>"), "<svg><g/></svg>");
});

// A 4-slide deck where "03." is a numbered badge placed differently on 3 slides (content),
// while a footer and a section label sit in the same place on every slide (chrome).
function badgesPptx(): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  add("ppt/presentation.xml", '<p:presentation><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  const at = (text: string, x: number, y: number) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="5" name="t"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="100" cy="50"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const badge = [[600, 200], [600, 200], [250, 550], null];
  for (let n = 1; n <= 4; n++) {
    const b = badge[n - 1];
    add(`ppt/slides/slide${n}.xml`, `<p:sld><p:cSld><p:spTree>${at(`Topic ${n}`, 50, 50)}${b ? at("03.", b[0], b[1]) : ""}${at("Section A", 500, 400)}${at("Confidential", 50, 930)}</p:spTree></p:cSld></p:sld>`);
  }
  return zip.toBuffer();
}

test("extractPptx keeps repeated text that sits in different places (badges, headings); drops same-place and footer chrome", () => {
  const slides = extractPptx(badgesPptx());
  assert.equal(slides.length, 4);
  for (const n of [0, 1, 2]) assert.ok(slides[n].lines.includes("03."), `slide ${n + 1} keeps its 03. badge`);
  assert.match(slides[2].layout, /"03\."/);
  for (const s of slides) {
    assert.ok(!s.lines.includes("Confidential"), "footer dropped");
    assert.ok(!s.lines.includes("Section A"), "same-place label dropped");
  }
});

test("slideLayout describes a freeform line by its path and colour, not its box", () => {
  const { slideLayout, layoutText } = require("../../../server/pptx-layout.cjs");
  const curve = `<p:sp><p:nvSpPr><p:cNvPr id="7" name="c"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="500"/><a:ext cx="1000" cy="400"/></a:xfrm>
    <a:custGeom><a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="100"/></a:moveTo><a:cubicBezTo><a:pt x="20" y="100"/><a:pt x="30" y="0"/><a:pt x="50" y="0"/></a:cubicBezTo><a:lnTo><a:pt x="100" y="0"/></a:lnTo></a:path></a:pathLst></a:custGeom><a:noFill/></p:spPr>
    <p:style><a:lnRef idx="1"><a:srgbClr val="BE4D01"/></a:lnRef></p:style></p:sp>`;
  const items = slideLayout(`<p:sld><p:cSld><p:spTree>${curve}</p:spTree></p:cSld></p:sld>`, { cx: 1000, cy: 1000 });
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "curve");
  assert.equal(items[0].line, "#BE4D01");
  assert.deepEqual(items[0].points[0], { x: 0, y: 90 });
  assert.deepEqual(items[0].points.at(-1), { x: 100, y: 50 });
  assert.ok(items[0].points.some((p: any) => p.x > 0 && p.x < 50 && p.y < 90 && p.y > 50), "the rise is sampled");
  const text = layoutText(items);
  assert.match(text, /- curve #BE4D01 through \(0,90\) → .* → \(100,50\)/);
  assert.doesNotMatch(text, /outlined/);
});

// A themed .pptx whose slide files are not in presentation order, with a hidden
// slide, a dark title slide and theme colours (one darkened with lumMod).
function themedPptx(): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`;
  add("ppt/presentation.xml", '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rA"/><p:sldId id="257" r:id="rB"/><p:sldId id="258" r:id="rC"/><p:sldId id="259" r:id="rD"/></p:sldIdLst><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  add("ppt/_rels/presentation.xml.rels", `<Relationships>${rel("rA", "slide", "slides/slide1.xml")}${rel("rB", "slide", "slides/slide9.xml")}${rel("rC", "slide", "slides/slide5.xml")}${rel("rD", "slide", "slides/slide2.xml")}</Relationships>`);
  add("ppt/theme/theme1.xml", '<a:theme><a:clrScheme name="Corp"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1B2240"/></a:dk2><a:lt2><a:srgbClr val="ECECEC"/></a:lt2><a:accent1><a:srgbClr val="0070AD"/></a:accent1><a:accent2><a:srgbClr val="12ABDB"/></a:accent2></a:clrScheme><a:fontScheme><a:majorFont><a:latin typeface="Ubuntu Medium"/></a:majorFont><a:minorFont><a:latin typeface="Ubuntu"/></a:minorFont></a:fontScheme></a:theme>');
  add("ppt/slideMasters/slideMaster1.xml", '<p:sldMaster><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/></p:sldMaster>');
  add("ppt/slideMasters/_rels/slideMaster1.xml.rels", `<Relationships>${rel("r1", "theme", "../theme/theme1.xml")}</Relationships>`);
  add("ppt/slideLayouts/slideLayout1.xml", "<p:sldLayout><p:cSld><p:spTree></p:spTree></p:cSld></p:sldLayout>");
  add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", `<Relationships>${rel("r1", "slideMaster", "../slideMasters/slideMaster1.xml")}</Relationships>`);
  const long = "What I am accountable for from the acquisition to the end of 2027: done, next, and my proposal for the targets";
  const box = (text: string, fill: string) => `<p:sp><p:nvSpPr><p:cNvPr id="3" name="b"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="300"/><a:ext cx="400" cy="100"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill>${fill}</a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const title = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="50" y="50"/><a:ext cx="900" cy="100"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const slide = (body: string, extra = "", bg = "") => `<p:sld${extra}><p:cSld>${bg}<p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
  add("ppt/slides/slide1.xml", slide(title("Opening"), "", '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="272936"/></a:solidFill></p:bgPr></p:bg>'));
  add("ppt/slides/slide9.xml", slide(title("Second") + box(long, '<a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr>')));
  add("ppt/slides/slide5.xml", slide(title("Hidden"), ' show="0"'));
  add("ppt/slides/slide2.xml", slide(title("Last") + box("Point", '<a:schemeClr val="accent2"/>')));
  for (const n of [1, 9, 5, 2]) add(`ppt/slides/_rels/slide${n}.xml.rels`, `<Relationships>${rel("r1", "slideLayout", "../slideLayouts/slideLayout1.xml")}</Relationships>`);
  return zip.toBuffer();
}

test("extractPptx follows the presentation order, skips hidden slides and keeps page numbers", () => {
  const slides = extractPptx(themedPptx());
  assert.deepEqual(slides.map((s: { title: string }) => s.title), ["Opening", "Second", "Last"]);
  assert.deepEqual(slides.map((s: { n: number }) => s.n), [1, 2, 4]);
});

test("imported slides carry the PowerPoint's colours as values and their full text", () => {
  const slides = extractPptx(themedPptx());
  assert.equal(slides[0].background, "#272936", "the slide's own background");
  assert.equal(slides[1].background, "#FFFFFF", "the master background through the colour map");
  const brief = pptxSlideBrief(slides[1]);
  assert.match(brief, /SLIDE BACKGROUND OF THE ORIGINAL: #FFFFFF/);
  assert.match(brief, /filled #005482 box/, "accent1 darkened by lumMod 75%");
  assert.match(brief, /and my proposal for the targets"/, "long texts are not cut");
  assert.match(pptxSlideBrief(slides[2]), /filled #12ABDB box/);
  assert.doesNotMatch(brief, /theme accent/);
  const look = deckLook(slides);
  assert.deepEqual(look.palette, { bg: "#FFFFFF", fg: "#000000", accent: "#0070AD", accent2: "#12ABDB" });
  assert.deepEqual(look.fonts, { display: "Ubuntu Medium", body: "Ubuntu" });
});

test("a PowerPoint slide prompt keeps the original words, colours, places and pictures; an HTML rebuild may reword and restyle", () => {
  const args = { deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "s", guide: "g", extra: "", fromPptx: true, figures: [] };
  const pptx = buildSlidePrompt({ ...args, keepLook: true });
  assert.match(pptx, /VERBATIM/);
  assert.match(pptx, /the original's look wins/);
  assert.match(pptx, /each text keeps the colour the LAYOUT section gives it/);
  assert.match(pptx, /left = x×16px, top = y×9px/);
  assert.match(pptx, /Add nothing the original does not have/);
  assert.doesNotMatch(pptx, /Do not copy the original colours|at most ~60 visible words|tighten wording/);
  const html = buildSlidePrompt(args);
  assert.match(html, /Do not copy the original colours/);
  assert.match(html, /at most ~60 visible words/);
});

test("the PowerPoint's look becomes the deck brand unless the user set their own", () => {
  const look = { palette: { bg: "#FFFFFF", fg: "#000000", accent: "#0070AD", accent2: "#12ABDB" }, fonts: { display: "Ubuntu Medium", body: "Ubuntu" } };
  assert.deepEqual(withSourceLook(undefined, look), { palette: look.palette, font: "Ubuntu" });
  const own = { palette: { bg: "#000000", fg: "#FFFFFF", accent: "#FF0000", accent2: "#00FF00" }, font: "Inter" };
  assert.deepEqual(withSourceLook(own, look), own);
  assert.equal(withSourceLook(undefined, { fonts: { body: "Wingdings" } }), undefined, "an unknown font and no palette change nothing");
  const deck = applyRichEvent(emptyRichDeck("x", "executive"), { type: "plan", title: "T", look, slides: [{ id: "s1", title: "A" }] });
  assert.equal(resolveBrand(deck).palette.accent, "#0070AD");
  assert.equal(resolveBrand(deck).light, true);
});

test("slide prompt carries figure rules only when figures are attached", () => {
  const base = { deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "s", guide: "g", extra: "", fromPptx: true };
  assert.doesNotMatch(buildSlidePrompt(base), /ATTACHED FIGURES/);
  const withFig = buildSlidePrompt({ ...base, figures: [{ name: "diagram.png", share: 0.79 }] });
  assert.match(withFig, /ATTACHED FIGURES[\s\S]*diagram\.png — covers 79%/);
  assert.match(withFig, /REBUILD it as an inline SVG/);
  assert.doesNotMatch(withFig, /KEEP THE ORIGINAL/);
  const keepable = buildSlidePrompt({ ...base, figures: [{ id: "k-image28", name: "image28.png", share: 0.7 }] });
  assert.match(keepable, /asset id "k-image28"/);
  assert.match(keepable, /KEEP THE ORIGINAL[\s\S]*<img data-ipx-asset="ASSET_ID"/);
});

test("edit prompt lists the slide's original figures only when it has some", () => {
  const base = { deckTitle: "D", slideTitle: "S", html: "<h2>x</h2>", instruction: "use the original screenshot", style: "s", guide: "g" };
  assert.doesNotMatch(buildSlideEditPrompt(base), /ORIGINAL FIGURES/);
  assert.match(buildSlideEditPrompt({ ...base, figures: [{ id: "k-image28", name: "image28.png" }] }), /ORIGINAL FIGURES[\s\S]*image28\.png \(asset id "k-image28"\)/);
});

test("streamJsonResult returns the final answer and surfaces errors", () => {
  const ok = ['{"type":"system","subtype":"init"}', '{"type":"assistant"}', '{"type":"result","subtype":"success","is_error":false,"result":"<h2>Hi</h2>"}'].join("\n");
  assert.equal(streamJsonResult(ok), "<h2>Hi</h2>");
  assert.throws(() => streamJsonResult('{"type":"result","is_error":true,"result":"Prompt is too long"}'), /Prompt is too long/);
  assert.throws(() => streamJsonResult("not json"), /no result/);
});

test("pasted chat screenshots: validated, capped, and explained to Claude as instructions (not content)", () => {
  const { normAttachments } = require("../../../server/rich-deck.cjs");
  const png = { mediaType: "image/png", data: "iVBORw0KGgo=" };
  assert.deepEqual(normAttachments([png, { mediaType: "image/svg+xml", data: "PHN2Zz4=" }, null, { mediaType: "image/png" }]), [png]);
  assert.equal(normAttachments(Array(6).fill(png)).length, 4);
  const base = { deckTitle: "D", slideTitle: "S", html: "<h2>x</h2>", instruction: "fix the arrow I crossed out", style: "s", guide: "g" };
  assert.doesNotMatch(buildSlideEditPrompt(base), /USER SCREENSHOTS/);
  const prompt = buildSlideEditPrompt({ ...base, attachments: 2, figures: [{ id: "k-image18", name: "image18.png" }] });
  assert.match(prompt, /ORIGINAL FIGURES of this slide are attached as the first images/);
  assert.match(prompt, /USER SCREENSHOTS: the last 2 attached images were pasted by the user[\s\S]*never put them on the slide/);
});

test("pasted chat pictures with asset ids: the AI may place them (a photo to add) or read them (a screenshot)", () => {
  const { normAttachments } = require("../../../server/rich-deck.cjs");
  const photo = { mediaType: "image/jpeg", data: "QUJD", id: "chat-abc123" };
  assert.deepEqual(normAttachments([photo, { ...photo, id: "../evil" }]), [photo, { mediaType: "image/jpeg", data: "QUJD" }]);
  const base = { deckTitle: "D", slideTitle: "S", html: "<h2>x</h2>", instruction: "add Manjunath and Elena photos attached", style: "s", guide: "g" };
  const prompt = buildSlideEditPrompt({ ...base, attachments: [photo, { ...photo, id: "chat-def456" }] });
  assert.match(prompt, /USER IMAGES: the last 2 attached images were pasted by the user with this instruction, in this order: 1\. asset id "chat-abc123"; 2\. asset id "chat-def456"/);
  assert.match(prompt, /<img data-ipx-asset="ASSET_ID"/);
  assert.match(prompt, /match them in the order the instruction names the people/);
  assert.doesNotMatch(prompt, /USER SCREENSHOTS/);
});

test("chat pictures an edit placed are kept as deck assets and slide pictures; unused screenshots are not", () => {
  const deck: RichDeck = {
    ...emptyRichDeck("D", "neutral"),
    slides: [{ id: "s4", title: "Team", status: "ready", html: "<h2>Team</h2>", figures: [{ id: "k-p4", name: "page-4.jpg", share: 1, page: true }] }],
  };
  const photo = { id: "chat-aa1", url: "data:image/jpeg;base64,QUJD", mediaType: "image/jpeg" };
  const shot = { id: "chat-bb2", url: "data:image/png;base64,REVG", mediaType: "image/png" };
  const next = adoptChatImages(deck, "s4", ['<h2>Team</h2><img data-ipx-asset="chat-aa1" alt="Manjunath">'], [photo, shot]);
  assert.deepEqual(next.assets, { "chat-aa1": photo.url });
  assert.deepEqual(next.slides[0].figures?.map((f) => f.name), ["page-4.jpg", "added-picture-1.jpg"]);
  assert.equal(adoptChatImages(deck, "s4", ["<h2>Team</h2>"], [shot]), deck);
  // The same picture again (e.g. a second edit) is not listed twice.
  const again = adoptChatImages(next, "s4", ['<img data-ipx-asset="chat-aa1">'], [photo]);
  assert.equal(again.slides[0].figures?.length, 2);
});

test("slide selection: ranges, lists, mixed and open ranges, in deck order", () => {
  const pick = (text: string) => parseSlideSelection(text, 10);
  assert.deepEqual(pick("2-5"), { indices: [1, 2, 3, 4] });
  assert.deepEqual(pick("2,3,6"), { indices: [1, 2, 5] });
  assert.deepEqual(pick(" 6, 2 ,3 "), { indices: [1, 2, 5] });
  assert.deepEqual(pick("1-3, 7 9"), { indices: [0, 1, 2, 6, 8] });
  assert.deepEqual(pick("2 – 4"), { indices: [1, 2, 3] }); // en dash, spaces around it
  assert.deepEqual(pick("8-"), { indices: [7, 8, 9] });
  assert.deepEqual(pick("-2"), { indices: [0, 1] });
  assert.deepEqual(pick("3,3,2-4"), { indices: [1, 2, 3] });
  assert.deepEqual(pick(""), { indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] });
});

test("slide selection: explains what is wrong", () => {
  const error = (text: string) => (parseSlideSelection(text, 10) as { error: string }).error;
  assert.match(error("12"), /no slide 12 \(the deck has 10 slides\)/);
  assert.match(error("0"), /no slide 0/);
  assert.match(error("5-2"), /runs backwards \(did you mean 2-5\?\)/);
  assert.match(error("2-x"), /not a slide number or range/);
  assert.match(error("-"), /not a slide number or range/);
});

test("slide selection is summarised compactly", () => {
  assert.equal(formatSlideSelection([1, 2, 3, 4, 7]), "2–5, 8");
  assert.equal(formatSlideSelection([1, 2, 5]), "2–3, 6");
  assert.equal(formatSlideSelection([0]), "1");
});

test("motionIssues: a static slide lacks entrances, a bespoke visual and an ambient loop", () => {
  const { motionIssues } = require("../../../server/rich-deck.cjs");
  assert.equal(motionIssues('<h2 class="h2">Title</h2><div class="cols-3"><div class="card">A</div></div>').length, 3);
  const animated = `<style>.ipx-IPXID .IPXID-line{stroke-dashoffset:300;transition:stroke-dashoffset 1.2s}
.ipx-IPXID.is-active .IPXID-line{stroke-dashoffset:0}
.ipx-IPXID .IPXID-dot{animation:IPXID-pulse 2s ease-in-out infinite}
@keyframes IPXID-pulse{50%{opacity:.4}}</style>
<h2 class="h2" data-reveal>Title</h2><div class="card" data-reveal>A</div>`;
  assert.deepEqual(motionIssues(animated), []);
});

test("slide prompts require futuristic motion, and edits keep it", () => {
  const args = { deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "x" }, style: "s", guide: "g", extra: "", fromPptx: false, figures: [] };
  assert.match(buildSlidePrompt(args), /MOTION IS REQUIRED/);
  assert.match(buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<p>x</p>", instruction: "shorter", style: "s", guide: "g" }), /MOTION IS REQUIRED/);
});

test("deck runtime: slides without entrances get an automatic one that is not saved back", () => {
  const deck = { ...emptyRichDeck("T", "executive"), slides: [{ id: "s1", title: "A", status: "ready" as const, html: "<p>x</p>" }] };
  const html = buildDeckHtml(deck as RichDeck, { live: false });
  assert.match(html, /data-ipx-auto/);
  assert.match(html, /nextFrame\(function\(\)\{/);
});

test("slideLayout: shapes, groups and connectors come out positioned in % of the slide", () => {
  const { slideLayout, layoutText } = require("../../../server/pptx-layout.cjs");
  const box = (id: number, x: number, y: number, text: string, fill = '<a:solidFill><a:srgbClr val="0058AB"/></a:solidFill>', ln = "") =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="b"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="200" cy="100"/></a:xfrm><a:prstGeom prst="roundRect"/>${fill}${ln}</p:spPr><p:txBody><a:p><a:r><a:rPr sz="1200" b="1"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const xml = `<p:sld><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>
    ${box(2, 100, 100, "Part")}
    <p:grpSp><p:grpSpPr><a:xfrm><a:off x="500" y="500"/><a:ext cx="400" cy="200"/><a:chOff x="0" y="0"/><a:chExt cx="200" cy="100"/></a:xfrm></p:grpSpPr>
      ${box(3, 0, 0, "Document", "<a:noFill/>", '<a:ln><a:solidFill><a:srgbClr val="1DB8F2"/></a:solidFill><a:prstDash val="dash"/></a:ln>')}
    </p:grpSp>
    <p:cxnSp><p:nvCxnSpPr><p:cNvCxnSpPr><a:stCxn id="2"/><a:endCxn id="3"/></p:cNvCxnSpPr></p:nvCxnSpPr><p:spPr><a:xfrm flipV="1"><a:off x="300" y="300"/><a:ext cx="200" cy="100"/></a:xfrm><a:prstGeom prst="line"/><a:ln><a:solidFill><a:srgbClr val="1DB8F2"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>
    <p:sp><p:nvSpPr><p:cNvPr id="4" name="empty"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr></p:sp>
  </p:spTree></p:cSld></p:sld>`;
  const items = slideLayout(xml, { cx: 1000, cy: 1000 });
  assert.equal(items.length, 3, "the invisible shape is dropped");
  const part = items.find((i: any) => i.text?.[0]?.text === "Part");
  assert.deepEqual([part.x, part.y, part.w, part.h], [10, 10, 20, 10]);
  const doc = items.find((i: any) => i.text?.[0]?.text === "Document");
  assert.deepEqual([doc.x, doc.y, doc.w, doc.h], [50, 50, 40, 20], "group transform applied (scaled 2x)");
  const line = items.find((i: any) => i.kind === "line");
  assert.deepEqual([line.x1, line.y1, line.x2, line.y2], [30, 40, 50, 30], "flipV swaps the y end points");
  assert.equal(line.from, "Part");
  assert.equal(line.to, "Document");
  const text = layoutText(items);
  assert.match(text, /\[x10 y10 w20 h10\] filled #0058AB rounded box: "Part" \(12pt bold\)/);
  assert.match(text, /dashed #1DB8F2 rounded box: "Document"/);
  assert.match(text, /line \(30,40\) → \(50,30\) #1DB8F2, arrow at the end; joins "Part" → "Document"/);
});

test("imported slides carry their layout in the brief, and the prompt says to keep it", () => {
  const slides = extractPptx(fakePptx());
  const brief = pptxSlideBrief(slides[0]);
  assert.match(brief, /LAYOUT OF THE ORIGINAL SLIDE/);
  assert.doesNotMatch(brief, /Company Confidential/, "repeated footers stay out of the layout");
  const prompt = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: brief }, style: "s", guide: "g", extra: "", fromPptx: true, figures: [] });
  assert.match(prompt, /KEEP THAT LAYOUT/);
});

test("AI edits can rename the slide or deck and show / hide top bar labels; the prompt explains the top bar", () => {
  const r = parseSlideEdit('NOTE: Hid both labels.\nTITLE: <only if>\nDECK TITLE: StoryMotion roadmap\nTOP BAR: hide deck title, hide slide label\n<!--SLIDE-->\n<h2 class="h2">Hi</h2>');
  assert.equal(r.title, undefined, "a placeholder line is ignored");
  assert.equal(r.deckTitle, "StoryMotion roadmap");
  assert.deepEqual(r.topBar, { showDeckTitle: false, showSlideLabel: false });
  assert.equal(parseSlideEdit('NOTE: x\n<!--SLIDE-->\n<p>TITLE: inside the slide</p>').title, undefined);
  const prompt = buildSlideEditPrompt({ deckTitle: "Slide 1", slideTitle: "Slide 2", html: "<p>x</p>", instruction: "remove the labels", style: "s", guide: "g", topBar: { showTitle: true, showLabel: false } });
  assert.match(prompt, /STAGE CHROME/);
  assert.match(prompt, /"Slide 2" \(its chapter if it has one, else its title\) \(currently hidden\)/);
  assert.match(prompt, /Brand panel → "Top bar"/);
});

test("AI edits can hide the slide navigation dots (they are deck chrome, not slide content)", () => {
  const r = parseSlideEdit('NOTE: Hid the slide dots.\nTOP BAR: hide slide dots\n<!--SLIDE-->\n<h2 class="h2">Hi</h2>');
  assert.deepEqual(r.topBar, { showSlideDots: false });
  const prompt = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<p>x</p>", instruction: "delete the bullets", style: "s", guide: "g", topBar: { showDots: false } });
  assert.match(prompt, /slide navigation dots, a column of small circles, one per slide \(currently hidden\)/);
  assert.match(prompt, /"hide slide dots"/);
  const deck = { ...emptyRichDeck("T", "executive"), brand: { showSlideDots: false } };
  assert.equal(brandPayload(deck as RichDeck).showDots, false);
  assert.equal(brandPayload(emptyRichDeck("T", "executive")).showDots, true);
});

test("top bar switches reach the deck runtime; untitled slides are named from their headline", () => {
  const deck = { ...emptyRichDeck("T", "executive"), brand: { showDeckTitle: false } };
  assert.equal(brandPayload(deck as RichDeck).showTitle, false);
  assert.equal(brandPayload(deck as RichDeck).showLabel, true);
  const { headlineOf } = require("../../../server/rich-deck.cjs");
  assert.equal(headlineOf('<style>h2{}</style><p class="kicker">02</p><h2 class="h2">From service to <span class="grad">software</span></h2>'), "From service to software");
  assert.equal(headlineOf("<p>no headline</p>"), "");
  const named = applyRichEvent({ ...emptyRichDeck("T", "executive"), slides: [{ id: "s1", title: "Slide 1", status: "pending" }] } as RichDeck, { type: "slide", id: "s1", html: "<h2>x</h2>", title: "Roadmap" });
  assert.equal(named.slides[0].title, "Roadmap");
});

test("the deck has a full-screen button next to the arrows, and the AI is told not to add its own", async () => {
  const { buildDeckHtml } = await import("../rich/shell.ts");
  const html = buildDeckHtml(emptyRichDeck("T", "executive"));
  assert.match(html, /<button class="ipx-next"[^>]*>→<\/button><button class="ipx-full"/);
  const prompt = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<p>x</p>", instruction: "add a full screen button", style: "s", guide: "g" });
  assert.match(prompt, /full-screen button next to them/);
  assert.match(prompt, /Never add a full-screen, previous \/ next or navigation button to a slide/);
});

test("All slides edits: the other slides get the first edited slide as the model for repeated changes", () => {
  const reference = { title: "Clients", html: '<img class="logos" data-ipx-asset="a1" alt="Capgemini">' };
  const prompt = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<p>x</p>", instruction: "switch the logos", style: "s", guide: "g", reference });
  assert.match(prompt, /THE SAME INSTRUCTION IS BEING APPLIED TO EVERY SLIDE/);
  assert.match(prompt, /MODEL SLIDE \("Clients"\) AFTER THE EDIT/);
  assert.ok(prompt.includes(reference.html));
  assert.ok(prompt.indexOf("MODEL SLIDE") < prompt.indexOf("INSTRUCTION:\n"));
  const single = buildSlideEditPrompt({ deckTitle: "D", slideTitle: "A", html: "<p>x</p>", instruction: "x", style: "s", guide: "g" });
  assert.doesNotMatch(single, /MODEL SLIDE/);
});

// A deck whose cover photo is a picture placeholder placed by its layout, and whose end
// slide is all layout (text, a panel) with nothing of its own.
function layoutPptx(): Buffer {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  const rel = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`;
  const xf = (x: number, y: number, cx: number, cy: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
  const sp = (text: string, ph = "", frame = "") => `<p:sp><p:nvSpPr><p:cNvPr id="9" name="x"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${frame}</p:spPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const tree = (inner: string) => `<p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${inner}</p:spTree></p:cSld>`;
  zip.addFile("ppt/media/photo.jpeg", Buffer.from("ffd8ffe000104a464946", "hex"));
  add("ppt/presentation.xml", '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="r1"/><p:sldId id="257" r:id="r2"/></p:sldIdLst><p:sldSz cx="1000" cy="1000"/></p:presentation>');
  add("ppt/_rels/presentation.xml.rels", `<Relationships>${rel("r1", "slide", "slides/slide1.xml")}${rel("r2", "slide", "slides/slide2.xml")}</Relationships>`);
  // Cover: the photo placeholder has no frame on the slide; the layout puts it over the whole slide.
  add("ppt/slides/slide1.xml", `<p:sld>${tree(`<p:pic><p:nvPicPr><p:cNvPr id="2" name="Picture Placeholder"/><p:cNvPicPr/><p:nvPr><p:ph type="pic" idx="16"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rP"/></p:blipFill><p:spPr/></p:pic>${sp("CI CD for Teamcenter", '<p:ph type="title"/>')}`)}</p:sld>`);
  add("ppt/slides/_rels/slide1.xml.rels", `<Relationships>${rel("rL", "slideLayout", "../slideLayouts/slideLayout1.xml")}${rel("rP", "image", "../media/photo.jpeg")}</Relationships>`);
  add("ppt/slideLayouts/slideLayout1.xml", `<p:sldLayout>${tree(sp("Click icon to add picture", '<p:ph type="pic" idx="16"/>', xf(0, 0, 1000, 1000)) + sp("Click to edit Master title style", '<p:ph type="title"/>', xf(100, 540, 580, 140)))}</p:sldLayout>`);
  // End slide: nothing of its own; the layout carries the text.
  add("ppt/slides/slide2.xml", `<p:sld>${tree("")}</p:sld>`);
  add("ppt/slides/_rels/slide2.xml.rels", `<Relationships>${rel("rL", "slideLayout", "../slideLayouts/slideLayout2.xml")}</Relationships>`);
  add("ppt/slideLayouts/slideLayout2.xml", `<p:sldLayout>${tree(sp("About Capgemini", "", xf(50, 200, 350, 60)) + sp("Make it real | www.capgemini.com", "", xf(50, 490, 360, 60)) + sp("Click to edit Master title style", '<p:ph type="title"/>', xf(50, 50, 500, 100)))}</p:sldLayout>`);
  return zip.toBuffer();
}

test("extractPptx: a placeholder photo takes its layout's frame; a slide made only of its layout is kept", () => {
  const slides = extractPptx(layoutPptx());
  assert.equal(slides.length, 2, "the layout-only end slide is not dropped");
  const cover = slides[0];
  assert.deepEqual(cover.figures.map((f: { name: string; share: number }) => [f.name, Math.round(f.share * 100)]), [["photo.jpeg", 100]]);
  assert.match(cover.layout, /\[x0 y0 w100 h100\] picture/);
  assert.match(cover.layout, /\[x10 y54 w58 h14\] title: "CI CD for Teamcenter"/, "the title is placed where the layout puts it");
  const end = slides[1];
  assert.equal(end.title, "About Capgemini");
  assert.ok(end.lines.includes("Make it real | www.capgemini.com"));
  assert.doesNotMatch(end.layout, /Click to edit/, "layout placeholders are not content");
});

test("a picture over the whole slide is kept as the slide's background photo", () => {
  const photo = { id: "k-photo", name: "photo.jpeg", share: 1, mediaType: "image/jpeg", data: "QUJD" };
  const prompt = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "", guide: "", extra: "", fromPptx: true, keepLook: true, figures: [photo] });
  assert.match(prompt, /BACKGROUND PHOTO: figure 1 \(asset id "k-photo"\) covers the whole original slide/);
  assert.match(prompt, /position:absolute; inset:0; width:100%; height:100%; object-fit:cover/);
  assert.match(prompt, /show every ATTACHED FIGURE the original shows/);
  const small = buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x" }, style: "", guide: "", extra: "", fromPptx: true, keepLook: true, figures: [{ ...photo, share: 0.3 }] });
  assert.doesNotMatch(small, /BACKGROUND PHOTO: figure/);
});

test("a rotated shape is placed where it shows: a bar turned 90° is a vertical strip", () => {
  const { slideLayout } = require("../../../server/pptx-layout.cjs");
  // 6858000 × 180000 bar centred at (8056580, 3429001), turned 270°: the strip at the panel's left edge.
  const xml = `<p:sld><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Rectangle 10"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm rot="16200000"><a:off x="4627581" y="3339001"/><a:ext cx="6857998" cy="180000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00D5D0"/></a:solidFill></p:spPr></p:sp></p:spTree></p:cSld></p:sld>`;
  const [bar] = slideLayout(xml, { cx: 12192000, cy: 6858000 });
  assert.deepEqual([Math.round(bar.x), Math.round(bar.y), Math.round(bar.w), Math.round(bar.h)], [65, 0, 2, 100]);
});

test("extractPptx keeps a lone small photo (a portrait) and sends EMF pictures to be drawn", () => {
  const zip = new AdmZip();
  const add = (name: string, text: string) => zip.addFile(name, Buffer.from(text, "utf8"));
  add("ppt/presentation.xml", '<p:presentation><p:sldSz cx="10000" cy="10000"/></p:presentation>');
  zip.addFile("ppt/media/face.jpeg", Buffer.from("ffd8ffe000104a464946", "hex"));
  zip.addFile("ppt/media/map.emf", Buffer.from("0100000064000000", "hex"));
  const pic = (rid: string, cx: number, cy: number) => `<p:pic><p:blipFill><a:blip r:embed="${rid}"/></p:blipFill><p:spPr><a:xfrm><a:off x="100" y="100"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr></p:pic>`;
  add("ppt/slides/slide1.xml", `<p:sld><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Quote</a:t></a:r></a:p></p:txBody></p:sp>${pic("rF", 800, 800)}${pic("rM", 5000, 3000)}</p:spTree></p:cSld></p:sld>`);
  add("ppt/slides/_rels/slide1.xml.rels", '<Relationships><Relationship Id="rF" Type="x/image" Target="../media/face.jpeg"/><Relationship Id="rM" Type="x/image" Target="../media/map.emf"/></Relationships>');
  const [slide] = extractPptx(zip.toBuffer());
  assert.deepEqual(slide.figures.map((f: { name: string; mediaType: string }) => [f.name, f.mediaType]).sort(), [["face.jpeg", "image/jpeg"], ["map.emf", "image/x-emf"]]);
});

test("the slide brief gives each run its own look and inherits a placeholder's colour from its layout", () => {
  const { slideLayout, layoutText, placeholderLook } = require("../../../server/pptx-layout.cjs");
  const xml = `<p:sld><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="6000" cy="2000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="6000" b="1"/><a:t>Global Practice </a:t></a:r><a:br/><a:r><a:rPr sz="6000" b="0"/><a:t>PLM </a:t></a:r><a:r><a:rPr sz="3500" b="0"/><a:t>[Product Lifecycle Management]</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const text = layoutText(slideLayout(xml, { cx: 10000, cy: 10000 }));
  assert.ok(text.includes('"Global Practice " (60pt bold) ↵ "PLM " (60pt regular) "[Product Lifecycle Management]" (35pt regular)'), text);
  const layout = `<p:sldLayout><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="7"/></p:nvPr></p:nvSpPr><p:txBody><a:lstStyle><a:lvl1pPr><a:defRPr sz="3600"><a:solidFill><a:schemeClr val="tx2"/></a:solidFill></a:defRPr></a:lvl1pPr><a:lvl2pPr><a:defRPr/></a:lvl2pPr></a:lstStyle></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="3"/></p:nvPr></p:nvSpPr><p:txBody><a:lstStyle><a:lvl1pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle></p:txBody></p:sp></p:spTree></p:cSld></p:sldLayout>`;
  assert.deepEqual(placeholderLook(layout, "", "body", "7", { tx2: "#1DB8F2" }), { size: 36, colour: "#1DB8F2" }, "the placeholder of that index, level 1");
});

test("a LibreOffice page SVG is narrowed to its drawing", () => {
  const { croppedSvg } = require("../../../server/slide-render/libreoffice.cjs");
  const page = '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "x" "y"><svg version="1.2" width="215.9mm" height="279.4mm" viewBox="0 0 21590 27940"><g><rect class="BoundingBox" stroke="none" fill="none" x="7278" y="12083" width="7033" height="3774"/><path d="M0 0"/></g></svg>';
  assert.match(croppedSvg(page), /<svg viewBox="7278 12083 7033 3774" version="1.2">/);
  assert.equal(croppedSvg("<svg viewBox='0 0 1 1'><g/></svg>"), null, "no drawing box: not cropped");
});

// 009-faithful-futuristic-import (T035): the motion rules reach the prompt, and the motion check
// (motionIssues + motionLint) drives the one motion fix call.
test("MOTION_RULES carries the 009 motion rules", () => {
  const { MOTION_RULES } = require("../../../server/rich-deck.cjs");
  assert.match(MOTION_RULES, /every selector starts with \.ipx-IPXID/);
  assert.match(MOTION_RULES, /@keyframes in this slide's <style>/);
  assert.match(MOTION_RULES, /ONLY transform and opacity/);
  assert.match(MOTION_RULES, /6 to 40 seconds/);
  assert.match(MOTION_RULES, /ONE picture/);
  assert.match(MOTION_RULES, /within 2 seconds/);
  assert.match(MOTION_RULES, /Reduced motion/);
});

test("generateSlide: the motion fix lists the motion check's problems, is kept only when better, and runs once", async () => {
  const { generateSlide } = require("../../../server/rich-deck.cjs");
  const args = { deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "x" }, style: "s", guide: "g", extra: "", fromPptx: false, figures: [] };
  // Animated enough, but its loop is fast and its keyframes are missing.
  const broken = `<style>.ipx-IPXID .IPXID-d{animation:IPXID-pulse 2s infinite}.ipx-IPXID.is-active .IPXID-c{animation:IPXID-in 1s both}@keyframes IPXID-in{from{opacity:0}}</style><h2 data-reveal>A</h2><i class="IPXID-c" data-reveal></i><i class="IPXID-d"></i>`;
  const fixed = broken.replace("IPXID-pulse 2s", "IPXID-pulse 9s").replace("</style>", "@keyframes IPXID-pulse{50%{opacity:.4}}</style>");
  const worse = broken.replace("<style>", "<style>.card{color:red}");
  const run = (second: string) => {
    const prompts: string[] = [];
    const runText = async (p: string) => { prompts.push(p); return prompts.length === 1 ? broken : second; };
    return { prompts, runText };
  };
  const good = run(fixed);
  const out = await generateSlide(args, new AbortController().signal, good.runText);
  assert.equal(good.prompts.length, 2);
  assert.match(good.prompts[1], /HAS MOTION PROBLEMS/);
  assert.match(good.prompts[1], /no @keyframes.*IPXID-pulse/);
  assert.match(good.prompts[1], /cycle too fast/);
  assert.equal(out.html, fixed);
  // A "fix" with more problems is thrown away; there is still only one fix call.
  const bad = run(worse);
  const kept = await generateSlide(args, new AbortController().signal, bad.runText);
  assert.equal(bad.prompts.length, 2);
  assert.equal(kept.html, broken);
});
