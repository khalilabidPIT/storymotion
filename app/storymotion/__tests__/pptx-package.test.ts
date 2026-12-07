import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { tinyPng } from "./helpers/template-fixtures.ts";

// 008-editable-pptx: zip post-processing (research R8, R12, R13, R16).
const require = createRequire(import.meta.url);
const pkg = require("../../../server/pptx/package.cjs");
const PptxGenJS = require("pptxgenjs");
const AdmZip = require("adm-zip");

const png = (c: string) => `image/png;base64,${tinyPng(c, 20, 10).toString("base64")}`;

/** A one-slide deck whose pictures carry ipx-z names, plus one video-like picture added last. */
async function slideXmlWithPictures(): Promise<string> {
  const pptx = new PptxGenJS();
  const s = pptx.addSlide();
  for (const [k, c] of [["ipx-z:art1", "#111111"], ["ipx-z:L0", "#222222"], ["ipx-z:L2", "#333333"], ["Video 1", "#444444"]]) {
    s.addImage({ data: png(c), x: 0, y: 0, w: 1, h: 1, objectName: k });
  }
  return new AdmZip(await pptx.write({ outputType: "nodebuffer" })).readAsText("ppt/slides/slide1.xml");
}

const sp = (id: number, text: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text: ${text}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

const order = (xml: string) => [...xml.matchAll(/<p:cNvPr id="(\d+)" name="([^"]*)"/g)].map((m) => m[2]);

// --- T012 [US1] insertNative ---

test("pictureIds: shape id per picture name", async () => {
  const xml = await slideXmlWithPictures();
  const ids = pkg.pictureIds(xml);
  assert.ok(ids.get("ipx-z:art1") && ids.get("ipx-z:L0") && ids.get("ipx-z:L2") && ids.get("Video 1"));
  assert.equal(new Set(ids.values()).size, 4);
});

test("insertNative: native shapes go in the given paint order, pictures are renamed, leftovers stay last", async () => {
  const xml = await slideXmlWithPictures();
  const out = pkg.insertNative(xml, [
    { pic: "ipx-z:art1", name: "Slide art 1" },
    { xml: sp(1000, "Static") },
    { pic: "ipx-z:L0", name: "Reveal 1" },
    { xml: sp(1001, "Card one") },
    { xml: sp(1002, "Text-only layer") }, // layer 1: no picture of its own
    { pic: "ipx-z:L2", name: "Reveal 3" },
    { xml: sp(1003, "Card three") },
  ]);
  assert.deepEqual(order(out).slice(1), [
    "Slide art 1", "Text: Static", "Reveal 1", "Text: Card one", "Text: Text-only layer", "Reveal 3", "Text: Card three", "Video 1",
  ]);
  assert.doesNotMatch(out, /ipx-z:/);
  // Everything outside the shape tree is unchanged.
  const outside = (s: string) => s.replace(/<p:spTree>[\s\S]*<\/p:spTree>/, "");
  assert.equal(outside(out), outside(xml));
});

test("insertNative: refuses duplicate shape ids and native ids below 1000", async () => {
  const xml = await slideXmlWithPictures();
  assert.throws(() => pkg.insertNative(xml, [{ xml: sp(1000, "a") }, { xml: sp(1000, "b") }]), /duplicate shape id/);
  assert.throws(() => pkg.insertNative(xml, [{ xml: sp(7, "a") }]), /native shape ids start at 1000/);
});

test("insertNative: an unknown picture key is an error (the export lost track of a picture)", async () => {
  const xml = await slideXmlWithPictures();
  assert.throws(() => pkg.insertNative(xml, [{ pic: "ipx-z:nope", name: "x" }]), /unknown picture/);
});

// --- T039 [US3] svgPictures ---

test("svgPictures: a named picture gains its SVG part, relationship and svgBlip; others are untouched", async () => {
  const pptx = new PptxGenJS();
  pptx.addSlide().addImage({ data: png("#111111"), x: 0, y: 0, w: 1, h: 1, objectName: "Illustration 1" });
  pptx.slides[0].addImage({ data: png("#222222"), x: 1, y: 0, w: 1, h: 1, objectName: "Reveal 1" });
  const zip = new AdmZip(await pptx.write({ outputType: "nodebuffer" }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="#f00"/></svg>`;
  pkg.svgPictures(zip, 1, [{ name: "Illustration 1", svg }]);
  const xml = zip.readAsText("ppt/slides/slide1.xml");
  const rels = zip.readAsText("ppt/slides/_rels/slide1.xml.rels");
  const pic = [...xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map((m) => m[0]);
  const ill = pic.find((p) => p.includes('name="Illustration 1"'))!;
  const rid = (ill.match(/<asvg:svgBlip xmlns:asvg="http:\/\/schemas\.microsoft\.com\/office\/drawing\/2016\/SVG\/main" r:embed="([^"]+)"\/>/) || [])[1];
  assert.ok(rid, "svgBlip inside the blip's extension list");
  assert.match(ill, /<a:extLst><a:ext uri="\{96DAC541-7B7A-43D3-8B79-37D633B846F1\}">/);
  const target = (rels.match(new RegExp(`Id="${rid}"[^>]*Target="\\.\\./media/([^"]+\\.svg)"`)) || [])[1];
  assert.ok(target, "a relationship to an .svg part");
  assert.equal(zip.readAsText(`ppt/media/${target}`), svg);
  assert.match(zip.readAsText("[Content_Types].xml"), /Extension="svg" ContentType="image\/svg\+xml"/);
  assert.doesNotMatch(pic.find((p) => p.includes('name="Reveal 1"'))!, /svgBlip/);
});

// --- T026 [US2] dedupeMedia ---

/** A deck where the same picture is added three times (two slides) and one other picture once. */
async function deckWithRepeats(): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.defineSlideMaster({ title: "M", background: { data: png("#123456") } });
  const s1 = pptx.addSlide({ masterName: "M" });
  s1.addImage({ data: png("#aa0000"), x: 0, y: 0, w: 1, h: 1, objectName: "a" });
  s1.addImage({ data: png("#aa0000"), x: 1, y: 0, w: 1, h: 1, objectName: "b" });
  const s2 = pptx.addSlide();
  s2.addImage({ data: png("#aa0000"), x: 0, y: 0, w: 1, h: 1, objectName: "c" });
  s2.addImage({ data: png("#00aa00"), x: 1, y: 0, w: 1, h: 1, objectName: "d" });
  s2.addImage({ data: png("#123456"), x: 2, y: 0, w: 1, h: 1, objectName: "e" }); // same bytes as the master background
  return pptx.write({ outputType: "nodebuffer" });
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const mediaOf = (zip: any) => zip.getEntries().filter((e: any) => /^ppt\/media\/./.test(e.entryName) && !e.isDirectory);

test("dedupeMedia: equal media bytes leave one part; every relationship points to it", async () => {
  const zip = new AdmZip(await deckWithRepeats());
  assert.ok(mediaOf(zip).length >= 5, "pptxgenjs wrote one part per picture");
  pkg.dedupeMedia(zip);
  const after = mediaOf(zip);
  assert.equal(after.length, 3, "three distinct pictures remain");
  assert.equal(new Set(after.map((e: any) => sha(e.getData()))).size, 3);
  const names = new Set(after.map((e: any) => e.entryName));
  for (const e of zip.getEntries().filter((x: any) => /^ppt\/.*_rels\/.*\.rels$/.test(x.entryName))) {
    for (const m of e.getData().toString("utf8").matchAll(/Target="\.\.\/media\/([^"]+)"/g)) {
      assert.ok(names.has(`ppt/media/${m[1]}`), `${e.entryName} → ${m[1]} exists`);
    }
  }
  const rels = zip.readAsText("ppt/slides/_rels/slide1.xml.rels");
  const xml = zip.readAsText("ppt/slides/slide1.xml");
  for (const m of xml.matchAll(/r:embed="([^"]+)"/g)) assert.match(rels, new RegExp(`Id="${m[1]}"[^>]*Target="\\.\\./media/`));
});

test("dedupeMedia: a package without duplicates is unchanged", async () => {
  const pptx = new PptxGenJS();
  pptx.addSlide().addImage({ data: png("#010203"), x: 0, y: 0, w: 1, h: 1 });
  const zip = new AdmZip(await pptx.write({ outputType: "nodebuffer" }));
  const names = mediaOf(zip).map((e: any) => e.entryName);
  pkg.dedupeMedia(zip);
  assert.deepEqual(mediaOf(zip).map((e: any) => e.entryName), names);
});

// --- T027 [US2] deck parts (embedDeck / readEmbeddedDeck) ---

/** ≥ 4 KB of picture bytes (a PNG header then noise), so it is moved out of the HTML. */
function bigPng(seed: number): Buffer {
  const b = Buffer.alloc(6000);
  tinyPng("#000000", 2, 2).copy(b);
  for (let i = 64; i < b.length; i++) b[i] = (i * 31 + seed * 7) & 0xff;
  return b;
}
const dataUrl = (b: Buffer, mime = "image/png") => `data:${mime};base64,${b.toString("base64")}`;
const deckHtml = (assets: Record<string, string>, slideHtml = "") =>
  `<!doctype html><script type="application/json" id="ipx-data">${JSON.stringify({ slides: [{ id: "s1", html: slideHtml }], assets })}</script>`;
function withDeckRel(zip: any) {
  const rootRels = zip.readAsText("_rels/.rels").replace("</Relationships>", `<Relationship Id="rIdStoryMotionDeck" Type="https://storymotion.app/relationships/deck" Target="storymotion/deck.html"/></Relationships>`);
  zip.updateFile("_rels/.rels", Buffer.from(rootRels));
}

test("embedDeck: big data URLs become ipx-part references; reading gives back the exact HTML", async () => {
  const shared = bigPng(1);
  const pptx = new PptxGenJS();
  pptx.addSlide().addImage({ data: `image/png;base64,${shared.toString("base64")}`, x: 0, y: 0, w: 1, h: 1 });
  const base: Buffer = await pptx.write({ outputType: "nodebuffer" });
  const small = dataUrl(tinyPng("#ff0000", 2, 2));
  const html = deckHtml({ a: dataUrl(shared), b: dataUrl(bigPng(2)), c: small, d: dataUrl(shared) }, `<video src="${dataUrl(bigPng(3), "video/mp4")}"></video>`);
  const file: Buffer = pkg.embedDeck(base, html);
  const zip = new AdmZip(file);
  const stored = zip.readAsText("storymotion/deck.html");
  assert.doesNotMatch(stored, /;base64,[A-Za-z0-9+/=]{5000,}/, "no big data URL left in the HTML");
  assert.ok(stored.includes(small), "small data URLs stay inline");
  const refs = [...stored.matchAll(/ipx-part:(rId\w+):([\w.+-]+\/[\w.+-]+)/g)];
  assert.equal(new Set(refs.map((m) => m[1])).size, 3, "three distinct parts: shared, b, video");
  const rels = zip.readAsText("storymotion/_rels/deck.html.rels");
  assert.match(rels, /Type="https:\/\/storymotion\.app\/relationships\/deck-media"/);
  // The picture already on a slide is shared, not copied.
  const aRef = (stored.match(/"a":"ipx-part:(rId\w+):/) || [])[1];
  const target = (rels.match(new RegExp(`Id="${aRef}"[^>]*Target="([^"]+)"`)) || [])[1];
  assert.match(target, /^\.\.\/ppt\/media\//);
  assert.ok(zip.getEntries().some((e: any) => /^storymotion\/media\/[0-9a-f]{16}\.mp4$/.test(e.entryName)), "the video has its own part");
  assert.match(zip.readAsText("[Content_Types].xml"), /Extension="mp4"/);
  assert.equal(pkg.readEmbeddedDeck(file), html);
});

test("readEmbeddedDeck: a missing part drops that picture, the deck still opens; old files read unchanged", async () => {
  const pptx = new PptxGenJS();
  pptx.addSlide();
  const base: Buffer = await pptx.write({ outputType: "nodebuffer" });
  const html = deckHtml({ a: dataUrl(bigPng(5)), b: dataUrl(bigPng(6)) });
  const zip = new AdmZip(pkg.embedDeck(base, html));
  const gone = zip.getEntries().find((e: any) => /^storymotion\/media\//.test(e.entryName));
  zip.deleteFile(gone.entryName);
  const read: string = pkg.readEmbeddedDeck(zip.toBuffer());
  const data = JSON.parse(read.match(/id="ipx-data">([\s\S]*?)<\/script>/)![1]);
  const values = Object.values(data.assets) as string[];
  assert.equal(values.filter((v) => v === "").length, 1, "the missing picture is empty");
  assert.equal(values.filter((v) => v.startsWith("data:image/png;base64,")).length, 1);
  // A file in the old format: the HTML stored whole, no .rels.
  const old = new AdmZip(base);
  old.addFile("storymotion/deck.html", Buffer.from(html));
  withDeckRel(old);
  assert.equal(pkg.readEmbeddedDeck(old.toBuffer()), html);
  assert.equal(pkg.readEmbeddedDeck(base), null, "a .pptx made elsewhere carries no deck");
});

test("readEmbeddedDeck: more than 2000 references are refused", async () => {
  const pptx = new PptxGenJS();
  pptx.addSlide();
  const zip = new AdmZip(await pptx.write({ outputType: "nodebuffer" }));
  const html = "<html>" + Array.from({ length: 2001 }, (_, i) => `ipx-part:rIdM${i}:image/png`).join(" ") + "</html>";
  zip.addFile("storymotion/deck.html", Buffer.from(html));
  zip.addFile("storymotion/_rels/deck.html.rels", Buffer.from(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`));
  withDeckRel(zip);
  assert.throws(() => pkg.readEmbeddedDeck(zip.toBuffer()), /too many/);
});
