import assert from "node:assert/strict";
import test, { before } from "node:test";
import { createRequire } from "node:module";
import { fixtureHtml, fixtureTemplateLook, figurePng, keptPng } from "./helpers/export-fixture.ts";

// 008-editable-pptx (T023): the Editable export of the fixture deck, in a real browser.
const require = createRequire(import.meta.url);
const exporter = require("../../../server/pptx-export.cjs");
const { EDITABLE_CSS, collectText } = require("../../../server/pptx/capture.cjs");
const AdmZip = require("adm-zip");
require("../../../server/log.cjs").setSilent(true);

let browserPath: string | null = null;
try {
  browserPath = exporter.findBrowser();
} catch {
  browserPath = null;
}
const skip = browserPath ? false : "no Chromium-based browser installed";

const templateLook = (id: string) => (id === "t-fixture" ? fixtureTemplateLook : null);
let editable: any = null;
let editableNotes: any[] = [];
let pixel: any = null;

before(async () => {
  if (!browserPath) return;
  const html = fixtureHtml();
  const out = await exporter.exportPptx({ html, title: "fx", mode: "editable", templateLook, details: true });
  editable = new AdmZip(out.file);
  editableNotes = out.details.notes;
  pixel = new AdmZip((await exporter.exportPptx({ html, title: "fx", mode: "pixel", templateLook })).file);
});

const slide = (zip: any, n: number): string => zip.readAsText(`ppt/slides/slide${n}.xml`);
const texts = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join("");
const shapes = (xml: string) => [...xml.matchAll(/<p:cNvPr id="(\d+)" name="([^"]*)"/g)].slice(1).map((m) => ({ id: m[1], name: m[2] }));
const bodies = (xml: string) => [...xml.matchAll(/<p:txBody>[\s\S]*?<\/p:txBody>/g)].map((m) => m[0]);
/** delay of the first timing step that targets each shape id */
function delays(xml: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of xml.matchAll(/<p:par><p:cTn id="\d+" presetID="[^"]*" presetClass="entr"[^>]*>\s*<p:stCondLst><p:cond delay="(\d+)"\/><\/p:stCondLst><p:childTnLst>([\s\S]*?)<\/p:childTnLst><\/p:cTn><\/p:par>/g)) {
    const spid = (m[2].match(/<p:spTgt spid="(\d+)"\/>/) || [])[1];
    if (spid && !out.has(spid)) out.set(spid, Number(m[1]));
  }
  return out;
}

test("editable: slides 1–3 carry every visible text as text, in the template's original fonts", { skip }, () => {
  const s1 = slide(editable, 1), s2 = slide(editable, 2), s3 = slide(editable, 3);
  for (const t of ["01", "Overview", "Brakes that", "last longer", "A lead line under the headline."]) assert.ok(texts(s1).includes(t), `slide 1 has "${t}"`);
  for (const t of ["Lists and cards", "First point", "Second point", "Checked one", "Checked two", "Card one", "Text of card one.", "Card three"]) assert.ok(texts(s2).includes(t), `slide 2 has "${t}"`);
  for (const t of ["Table and metric", "Part", "Life", "Disc", "80k km", "42%", "Less wear", "Opaque square box"]) assert.ok(texts(s3).includes(t), `slide 3 has "${t}"`);
  assert.match(s1, /cap="all"[^>]*>(?:(?!<\/a:rPr>).)*<\/a:rPr><a:t>Overview<\/a:t>/s, "the uppercase kicker keeps its case with cap=all");
  assert.match(s1, /<a:gradFill rotWithShape="1">(?:(?!<a:t>).)*<a:t>last longer<\/a:t>/s, "the .grad phrase has a gradient fill");
  for (const xml of [s1, s2, s3]) for (const b of bodies(xml)) assert.match(b, /<a:noAutofit\/>/);
  const faces = new Set([s1, s2, s3].flatMap((x) => [...x.matchAll(/<a:latin typeface="([^"]*)"/g)].map((m) => m[1])));
  assert.ok(faces.has("Arial"), "Arial (the original behind Arimo)");
  assert.ok(!faces.has("Arimo"), "never the web substitute");
});

test("editable: covered, emoji and blurred texts stay in the pictures", { skip }, () => {
  const all = texts(slide(editable, 4));
  assert.ok(all.includes("Exclusions"));
  assert.ok(!all.includes("covered by a box"));
  assert.ok(!all.includes("🚀"));
  assert.ok(!all.includes("Blurred text"));
});

test("editable: card texts enter with their card, at the card's delay", { skip }, () => {
  const xml = slide(editable, 2);
  const list = shapes(xml);
  const d = delays(xml);
  for (const card of ["one", "two", "three"]) {
    const idx = list.findIndex((s) => s.name === `Text: Card ${card}`);
    assert.ok(idx > 0, `card ${card} is a text box`);
    const pic = [...list.slice(0, idx)].reverse().find((s) => /^(Reveal|Shape)/.test(s.name)); // a picture, or a native shape (US3)
    assert.ok(pic, "its card (picture or shape) comes right before it");
    assert.equal(d.get(list[idx].id), d.get(pic!.id), `card ${card} text and picture share the delay`);
    const body = list.find((s) => s.name === `Text: Text of card ${card}.`)!;
    assert.equal(d.get(body.id), d.get(pic!.id));
  }
  // every timing target exists on the slide
  const ids = new Set(list.map((s) => s.id));
  for (const m of xml.matchAll(/<p:spTgt spid="(\d+)"\/>/g)) assert.ok(ids.has(m[1]), `spid ${m[1]} exists`);
});

test("editable: a demo slide keeps its demo pictures; its static text is editable above a partial finished picture", { skip }, () => {
  const xml = slide(editable, 6);
  const list = shapes(xml);
  assert.ok(texts(xml).includes("Demo slide") && texts(xml).includes("A static caption."));
  assert.ok(!texts(xml).includes("Typing a demo"), "the typed text stays in the demo pictures");
  assert.ok(list.some((s) => /^Demo \d/.test(s.name)));
  const fin = list.findIndex((s) => s.name === "Finished demo");
  assert.ok(fin > 0);
  const title = list.findIndex((s) => s.name === "Text: Demo slide");
  assert.ok(title > fin, "static text is above the finished picture");
  const ext = xml.match(/name="Finished demo"[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/)!;
  assert.ok(Number(ext[1]) < 9144000 && Number(ext[2]) < 5143500, "the finished picture covers only the demo area");
});

test("editable: the kept original slide is one picture", { skip }, () => {
  const xml = slide(editable, 7);
  assert.equal((xml.match(/<p:pic>/g) || []).length, 1);
  assert.equal(bodies(xml).length, 0);
});

// --- T036 [US2]: size budget and package checks ---

/** The media part a named picture on slide n shows. */
function mediaOf(zip: any, n: number, name: string): string | null {
  const xml = slide(zip, n);
  const pic = [...xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map((m) => m[0]).find((p) => p.includes(`name="${name}"`));
  const rid = pic && (pic.match(/<a:blip r:embed="([^"]+)"/) || [])[1];
  if (!rid) return null;
  const rels = zip.readAsText(`ppt/slides/_rels/slide${n}.xml.rels`);
  const target = (rels.match(new RegExp(`Id="${rid}"[^>]*Target="\\.\\./media/([^"]+)"`)) || [])[1];
  return target ? `ppt/media/${target}` : null;
}
const { createHash } = await import("node:crypto");
const hashes = (zip: any) => zip.getEntries().filter((e: any) => /^ppt\/media\/./.test(e.entryName)).map((e: any) => createHash("sha256").update(e.getData()).digest("hex"));

test("budget: the Editable file is at most a third of the Pixel-exact file", { skip }, () => {
  const e = editable.toBuffer().length, p = pixel.toBuffer().length;
  assert.ok(e * 3 <= p, `editable ${e} B vs pixel-exact ${p} B`);
});

test("both modes: each media part once; the embedded deck has no big data: URL and reads back whole", { skip }, () => {
  for (const zip of [editable, pixel]) {
    const h = hashes(zip);
    assert.equal(new Set(h).size, h.length, "no two media parts are equal");
    assert.doesNotMatch(zip.readAsText("storymotion/deck.html"), /;base64,[A-Za-z0-9+/=]{5462,}/);
    const html: string = exporter.readEmbeddedDeck(zip.toBuffer());
    const data = JSON.parse(html.match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
    const expected = JSON.parse(fixtureHtml().match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
    assert.deepEqual(data.assets, expected.assets, "Continue editing gets every picture back");
  }
});

test("editable: the frame is in the slide master once; no slide has a full Background picture", { skip }, () => {
  const layouts = editable.getEntries().filter((e: any) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(e.entryName)).map((e: any) => e.getData().toString("utf8"));
  assert.ok(layouts.some((x: string) => /<p:bg><p:bgPr><a:blipFill/.test(x)), "a layout with a picture background");
  for (let n = 1; n <= 9; n++) assert.ok(!shapes(slide(editable, n)).some((s) => s.name === "Background"), `slide ${n}`);
});

test("010 editable: a WebP picture (transparent picture of a lighter import) is placed natively as PNG", { skip }, async () => {
  const { FIXTURE_ASSET } = await import("./helpers/export-fixture.ts");
  const puppeteer = require("puppeteer-core");
  const b = await puppeteer.launch({ executablePath: browserPath, headless: true });
  let webp: string;
  try {
    const page = await b.newPage();
    webp = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 64; c.height = 40;
      const g = c.getContext("2d")!;
      g.fillStyle = "rgba(42,157,143,0.8)";
      g.beginPath(); g.arc(32, 20, 18, 0, Math.PI * 2); g.fill();
      return c.toDataURL("image/webp", 0.9);
    });
  } finally {
    await b.close();
  }
  assert.match(webp, /^data:image\/webp;base64,/);
  const out = await exporter.exportPptx({ html: fixtureHtml({ assets: { [FIXTURE_ASSET]: webp } } as any), title: "fx", mode: "editable", templateLook });
  const zip = new AdmZip(out.file);
  const part = mediaOf(zip, 8, "Picture: Brake disc");
  assert.ok(part, "slide 8 still has a native picture (not baked into the slide art)");
  assert.match(part!, /\.png$/);
  const bytes = zip.getEntry(part).getData();
  assert.equal(bytes.readUInt32BE(0), 0x89504e47, "a PNG PowerPoint can read");
  assert.equal(bytes.readUInt32BE(16), 64, "at the picture's own width");
});

test("editable: the original picture is its own bytes; the kept slide too, on a black master", { skip }, () => {
  const part = mediaOf(editable, 8, "Picture: Brake disc");
  assert.ok(part, "slide 8 has a native picture");
  assert.ok(editable.getEntry(part).getData().equals(figurePng), "same bytes as the asset");
  const kept = mediaOf(editable, 7, "Picture: original slide");
  assert.ok(kept && editable.getEntry(kept).getData().equals(keptPng));
});

test("editable: a text-only slide has no art picture in its content area", { skip }, () => {
  const xml = slide(editable, 9);
  for (const pic of [...xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map((m) => m[0])) {
    const off = pic.match(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/)!;
    const top = Number(off[2]) / 5715, bottom = (Number(off[2]) + Number(off[4])) / 5715;
    assert.ok(bottom <= 100 || top >= 800, `only top bar / rail pictures (with their glow) (got ${top.toFixed(0)}–${bottom.toFixed(0)} px)`);
  }
});

test("editable: an opaque square box that stays a picture is a JPEG; a rounded glass card is a PNG", { skip }, () => {
  const s3 = slide(editable, 3);
  const jpeg = shapes(s3).map((s) => mediaOf(editable, 3, s.name)).filter((m) => m && /\.jpe?g$/.test(m));
  assert.ok(jpeg.length >= 1, "the opaque box (a radial gradient, so not a native shape) is stored as JPEG");
  const glass = shapes(slide(editable, 4)).filter((s) => /^(Reveal|Slide art)/.test(s.name)).map((s) => mediaOf(editable, 4, s.name));
  assert.ok(glass.length >= 1 && glass.every((m) => m && /\.png$/.test(m)), "rounded, semi-transparent pictures stay PNG");
});

// --- T044 [US3]: native shapes and SVG illustrations ---

test("editable: plain cards are native rounded shapes under their text, with their layer's entrance", { skip }, () => {
  const xml = slide(editable, 2);
  const list = shapes(xml);
  const cardShapes = [...xml.matchAll(/<p:sp><p:nvSpPr><p:cNvPr id="(\d+)" name="Shape \d+"\/>[\s\S]*?<\/p:sp>/g)].filter((m) => /prst="roundRect"/.test(m[0]));
  assert.ok(cardShapes.length >= 3, "three rounded card shapes");
  for (const m of cardShapes.slice(-3)) assert.match(m[0], /<a:solidFill>|<a:gradFill/, "with a fill");
  const d = delays(xml);
  for (const card of ["one", "two", "three"]) {
    const t = list.findIndex((s) => s.name === `Text: Card ${card}`);
    const sh = [...list.slice(0, t)].reverse().find((s) => /^Shape/.test(s.name))!;
    assert.ok(sh, `a shape under card ${card}'s text`);
    assert.equal(d.get(sh.id), d.get(list[t].id), "the shape enters with its text");
  }
});

test("editable: the diagram is SVG pictures; its strokes still wipe in", { skip }, () => {
  const xml = slide(editable, 5);
  const ills = shapes(xml).filter((s) => /^Illustration/.test(s.name));
  assert.equal(ills.length, 3, "the static rest and one piece per stroke");
  for (const s of ills) {
    const pic = xml.match(new RegExp(`<p:pic>(?:(?!</p:pic>)[\\s\\S])*name="${s.name}"[\\s\\S]*?</p:pic>`))![0];
    assert.match(pic, /<asvg:svgBlip /, `${s.name} carries its SVG`);
  }
  const wipes = [...xml.matchAll(/presetID="22" presetClass="entr"[^>]*>[\s\S]*?<p:spTgt spid="(\d+)"\/>/g)].map((m) => m[1]);
  const pieceIds = ills.slice(1).map((s) => s.id);
  for (const id of pieceIds) assert.ok(wipes.includes(id), `stroke piece ${id} wipes in`);
  const svgParts = editable.getEntries().filter((e: any) => /^ppt\/media\/.*\.svg$/.test(e.entryName));
  assert.ok(svgParts.length >= 3);
  assert.ok(svgParts.every((e: any) => /^<svg[\s>]/.test(e.getData().toString("utf8"))));
});

test("editable: a glass card (backdrop blur) stays a picture and is reported", { skip }, () => {
  assert.ok(editableNotes.some((n: any) => n.kind === "effect" && n.reason === "blur" && n.slide === 4));
});

test("pixel-exact: no text boxes, today's picture names", { skip }, () => {
  for (let n = 1; n <= 9; n++) {
    const xml = slide(pixel, n);
    assert.doesNotMatch(xml, /txBox="1"/);
    for (const s of shapes(xml)) assert.match(s.name, /^(Background|Reveal \d+|Demo \d+|Finished slide|Video.*)$/);
  }
});

test("FR-009: hiding the exported text leaves the same pixels as removing it", { skip }, async () => {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, args: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
    await page.setContent(fixtureHtml(), { waitUntil: "load" });
    await page.addStyleTag({ content: exporter.CAPTURE_CSS + EDITABLE_CSS + "*,*::before,*::after{animation:none!important;transition:none!important}" });
    await page.evaluate(exporter.enterSlide, 8);
    await page.evaluate(exporter.settleSlide, 300);
    const { blocks } = await page.evaluate(collectText);
    assert.equal(blocks.length, 2, "both texts of slide 9 are exported");
    await page.evaluate(() => document.documentElement.classList.add("ipx-notext"));
    const hidden: Buffer = Buffer.from(await page.screenshot({ type: "png" }));
    await page.evaluate(() => {
      document.documentElement.classList.remove("ipx-notext");
      const active = document.querySelector(".ipx-slide.is-active")!;
      const walker = document.createTreeWalker(active, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      for (let t = walker.nextNode(); t; t = walker.nextNode()) nodes.push(t as Text);
      for (const t of nodes) t.data = "";
    });
    const removed: Buffer = Buffer.from(await page.screenshot({ type: "png" }));
    // Chrome composites the transparent glyph layer a hair differently (≤ 2/255 measured);
    // any visible trace of text would differ by far more.
    const maxDiff = await page.evaluate(async (x: string, y: string) => {
      const load = (src: string) => new Promise<HTMLImageElement>((r) => { const i = new Image(); i.onload = () => r(i); i.src = "data:image/png;base64," + src; });
      const pixels = (i: HTMLImageElement) => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d")!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
      const [a, b] = [pixels(await load(x)), pixels(await load(y))];
      let max = 0;
      for (let k = 0; k < a.length; k++) if ((k & 3) !== 3) max = Math.max(max, Math.abs(a[k] - b[k]));
      return max;
    }, hidden.toString("base64"), removed.toString("base64"));
    assert.ok(maxDiff <= 4, `pictures without the text match pictures with no text at all (max channel difference ${maxDiff})`);
  } finally {
    await browser.close();
  }
});

test("editable: a photo inside a panel that fades in sits above the panel's shape, not under it", { skip }, async () => {
  const { fixtureDeck, FIXTURE_ASSET } = await import("./helpers/export-fixture.ts");
  const { buildDeckHtml } = await import("../rich/shell.ts");
  const deck = fixtureDeck({
    slides: [{
      id: "p1", title: "Banner", status: "ready",
      html: `<header data-reveal><h2 class="h2">A headline that fades in first</h2></header>
<figure data-reveal="fade" style="margin:0;width:100%;height:250px;border-radius:8px;overflow:hidden;background:#e9eef4">
  <img data-ipx-asset="${FIXTURE_ASSET}" alt="Banner photo" style="display:block;width:100%;height:100%;object-fit:cover">
</figure>`,
    }],
  } as any);
  const out = await exporter.exportPptx({ html: buildDeckHtml(deck), title: "fx", mode: "editable", templateLook });
  const xml = new AdmZip(out.file).readAsText("ppt/slides/slide1.xml");
  const pic = xml.indexOf('name="Picture: Banner photo"');
  const panel = xml.indexOf('val="E9EEF4"');
  assert.ok(pic > 0, "the photo is a native picture");
  if (panel > 0) assert.ok(panel < pic, "the panel's shape comes before (beneath) the photo");
});

test("editable: a full-slide photo under a see-through veil stays beneath the veil (no native photo over it)", { skip }, async () => {
  const { fixtureDeck, FIXTURE_ASSET } = await import("./helpers/export-fixture.ts");
  const { buildDeckHtml } = await import("../rich/shell.ts");
  const deck = fixtureDeck({
    slides: [{
      id: "v1", title: "Cover", status: "ready",
      html: `<img data-ipx-asset="${FIXTURE_ASSET}" alt="Cover photo" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0">
<div style="position:absolute;inset:0;z-index:1;background:rgba(0,29,45,.72)"></div>
<h1 class="title" style="position:relative;z-index:2;color:#fff">A cover title</h1>`,
    }],
  } as any);
  const out = await exporter.exportPptx({ html: buildDeckHtml(deck), title: "fx", mode: "editable", templateLook });
  const xml = new AdmZip(out.file).readAsText("ppt/slides/slide1.xml");
  // The photo and its veil are one picture (the veil over the photo), never the photo placed above it.
  assert.ok(!xml.includes('name="Picture: Cover photo"'), "the photo is not a native picture laid over the veil");
});

test("editable: rises keep their travel, a z-index line sits above the card it crosses, a growing bar only wipes", { skip }, async () => {
  const { fixtureDeck } = await import("./helpers/export-fixture.ts");
  const { buildDeckHtml } = await import("../rich/shell.ts");
  const deck = fixtureDeck({
    slides: [{
      id: "r1", title: "Rail", status: "ready",
      html: `<style>
.ipx-IPXID .IPXID-bar{height:9px;background:#0070AD;transform-origin:left center}
.ipx-IPXID.is-active .IPXID-bar{animation:IPXID-grow .9s both}
.ipx-IPXID .IPXID-rail{position:relative;padding-top:26px}
.ipx-IPXID .IPXID-line{position:absolute;left:0;right:0;top:26px;height:4px;background:#2E8B57;z-index:2;transform-origin:left center}
.ipx-IPXID.is-active .IPXID-line{animation:IPXID-grow 1s .5s both}
.ipx-IPXID .IPXID-card{position:relative;z-index:1;background:#FFFFFF;border:1px solid #D9E2EA;border-radius:12px;padding:40px;color:#101828}
@keyframes IPXID-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
</style>
<div class="IPXID-bar"></div>
<header data-reveal><h2 class="h2">A headline that rises</h2></header>
<div class="IPXID-rail"><div class="IPXID-line"></div><div class="IPXID-card" data-reveal><h3 class="h3">Card under the line</h3></div></div>`,
    }],
  } as any);
  const out = await exporter.exportPptx({ html: buildDeckHtml(deck), title: "fx", mode: "editable", templateLook });
  const xml = new AdmZip(out.file).readAsText("ppt/slides/slide1.xml");
  const idOf = (pred: (sp: string) => boolean) => {
    const sp = [...xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)].map((m) => m[0]).find(pred);
    return sp ? (sp.match(/<p:cNvPr id="(\d+)"/) || [])[1] : undefined;
  };
  const entrance = (id?: string) => [...xml.matchAll(/<p:par><p:cTn id="\d+" presetID="\d+" presetClass="entr"[\s\S]*?<\/p:cTn><\/p:par>/g)].map((m) => m[0]).find((p) => p.includes(`spid="${id}"`)) || "";
  // The headline rises (a ppt_y travel), not only fades.
  const head = idOf((sp) => sp.includes("A headline that rises"));
  assert.match(entrance(head), /ppt_y/, "the headline's entrance keeps its rise");
  // The line (z-index 2) is written after (above) the card (z-index 1) it runs across.
  const line = xml.indexOf('val="2E8B57"'), card = xml.indexOf("Card under the line");
  assert.ok(line > 0 && card > 0 && line > card, "the raised line is above the card");
  // The growing bar wipes in from its edge without shrinking to a dot.
  const bar = idOf((sp) => sp.includes('val="0070AD"') && !sp.includes("<a:t>"));
  const barFx = entrance(bar);
  assert.match(barFx, /wipe\(left\)/);
  assert.doesNotMatch(barFx, /ppt_h/, "no height scaling on a bar that grows in width");
});
