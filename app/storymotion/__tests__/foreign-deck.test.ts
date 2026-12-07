import assert from "node:assert/strict";
import test from "node:test";
import { parseForeignDeck, scopeCss, scopeSelector, slideSections, cssBlocks, deckFont } from "../rich/foreignDeck.ts";
import { ForeignHtmlError, parseDeckHtml } from "../rich/importHtml.ts";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";

/** A small outside deck: a page frame, two slides, one script, Google Fonts, a picture used twice. */
const DECK = `<!doctype html><html><head><title>Our &amp; deck</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Ubuntu&display=swap">
<link rel="stylesheet" href="https://evil.example/x.css">
<style>
:root{--bg:#0057AB}
html,body{margin:0;background:#031a3d}
body.still .slide{transition:none}
#stage{position:absolute;width:1600px}
.dots{position:fixed}
.slide{position:absolute;inset:0;opacity:0}
.slide.is-active{opacity:1}
.slide.is-active .card{animation:rise 1s both}
.card,.unused{color:red}
.card.lit{color:green}
.chip[data-x=".nope"]{color:blue}
@media (max-width:900px){.card{padding:0}.unused{padding:1px}}
@keyframes rise{from{opacity:0}to{opacity:1}}
@keyframes spin{to{transform:rotate(1turn)}}
/* a { comment } */
</style></head><body><div id="stage">
<section class="slide is-active hero" data-title="Cover" data-chapter="Intro"><h1>Hello</h1><img src="${PNG}" alt=""></section>
<section class="slide" data-chapter="Part 2"><h2>Second <em>slide</em></h2><div class="card chip" style="animation:spin 9s">x<img src="${PNG}"></div><script>alert(1)</script></section>
<nav class="dots"></nav></div><script>document.querySelector(".x").classList.add("lit"); window.ipx = { go: function(){} };</script>
<script src="https://cdn.example/lib.js"></script><script type="application/json">{"a":1}</script></body></html>`;

test("an outside HTML deck opens as it is: one slide per section, titles, chapters, pictures stored once", () => {
  assert.throws(() => parseDeckHtml(DECK), ForeignHtmlError, "not a StoryMotion export");
  const deck = parseForeignDeck(DECK, "our-deck.html")!;
  assert.equal(deck.title, "Our & deck");
  assert.deepEqual(deck.source, { kind: "html", fileName: "our-deck.html" });
  assert.equal(deck.brand, undefined, "no known font in the page: the template's fonts stay");
  assert.deepEqual(deck.slides.map((s) => [s.id, s.title, s.chapter, s.status]), [
    ["h1", "Cover", "Intro", "ready"],
    ["h2", "Second slide", "Part 2", "ready"],
  ]);
  assert.deepEqual(deck.assets, { h1: PNG }, "the same picture is stored once");
  const [first, second] = deck.slides.map((s) => s.html!);
  assert.match(first, /<img data-ipx-asset="h1" alt="">/);
  assert.doesNotMatch(first + second, /data:image/, "no inline copies left");
  assert.doesNotMatch(first, /class="[^"]*is-active/, "the file's active slide is not kept active");
  assert.equal((second.match(/<script>/g) || []).length, 1, "one script per slide: the deck's, not the slide's own inline one");
  assert.doesNotMatch(second, /alert\(1\)|cdn\.example|"a":1/, "no inline slide script, no external or JSON script");
  assert.match(second, /\(slide, ipx, function \(document, window, history, location\) \{\ndocument\.querySelector\("\.x"\)/, "the deck's script runs in the slide's sandbox");
  assert.doesNotMatch(first + second, /<nav|\.dots/, "the deck's own frame is left out");
  assert.match(first, /class="slide hero"/, "classes keep their names (the deck's script uses them)");
  assert.match(first, /^<style data-ipx-foreign>/, "marked, so the shell's component styles leave it alone");
});

test("the stylesheet is scoped to each slide and trimmed to what can match there", () => {
  const deck = parseForeignDeck(DECK, "d.html")!;
  const css = (i: number) => /<style[^>]*>([\s\S]*?)<\/style>/.exec(deck.slides[i].html!)![1];
  const second = css(1);
  assert.match(second, /^@import url\("https:\/\/fonts\.googleapis\.com\/css2\?family=Ubuntu&display=swap"\);/m, "Google Fonts kept");
  assert.doesNotMatch(second, /evil\.example/, "other stylesheets are not loaded");
  assert.match(second, /\.ipx-IPXID\{--bg:#0057AB\}/, ":root becomes the slide");
  assert.match(second, /\.ipx-IPXID\{margin:0;background:#031a3d\}/, "html, body become the slide (once)");
  assert.match(second, /\.ipx-IPXID\{position:absolute;width:1600px\}/, "#stage becomes the slide");
  assert.match(second, /\.ipx-IPXID\.is-active \.slide\{opacity:1\}/, ".is-active follows the shell's active slide");
  assert.match(second, /\.ipx-IPXID\.is-active \.slide \.card\{animation:rise 1s both\}/);
  assert.match(second, /\.ipx-IPXID \.card\{color:red\}/, "the unused selector of the list is dropped");
  assert.match(second, /\.ipx-IPXID \.chip\[data-x="\.nope"\]/);
  assert.match(second, /\.ipx-IPXID \.card\.lit\{color:green\}/, "a class only the script adds keeps its rule");
  assert.match(second, /@media \(max-width:900px\)\{\.ipx-IPXID \.card\{padding:0\}\}/);
  assert.match(second, /@keyframes rise/);
  assert.match(second, /@keyframes spin/, "named in an inline style");
  assert.doesNotMatch(second, /still|dots|unused/, "page states, the frame and unused classes are gone");
  assert.doesNotMatch(css(0), /\.card|@keyframes/, "the cover has no card, so no card rules or animations");
});

test("selectors, sections and CSS blocks: edge cases", () => {
  const has = new Set(["a", "b"]);
  assert.equal(scopeSelector(".is-active", has), ".ipx-IPXID.is-active");
  assert.equal(scopeSelector("body > .a", has), ".ipx-IPXID > .a");
  assert.equal(scopeSelector("html[lang] .a", has), null);
  assert.equal(scopeSelector(".a .c", has), null);
  assert.equal(scopeSelector("*", has), ".ipx-IPXID *");
  assert.equal(scopeSelector(".a:not(.b)::before", has), ".ipx-IPXID .a:not(.b)::before");
  assert.equal(scopeCss("@page{size:A4}.a{}", has), "", "empty and @page rules are dropped");

  const nested = `<section class="slide x"><section class="inner"></section></section><section class="other"></section><section class='slide'>2</section>`;
  assert.deepEqual(slideSections(nested), [`<section class="slide x"><section class="inner"></section></section>`, `<section class='slide'>2</section>`]);
  assert.deepEqual(slideSections(`<section class="slideshow"></section>`), []);

  assert.deepEqual(cssBlocks(`a{content:"}"} @charset "x"; b{c:d}`), [
    { kind: "rule", prelude: "a", body: 'content:"}"' },
    { kind: "statement", text: '@charset "x";' },
    { kind: "rule", prelude: "b", body: "c:d" },
  ]);
  assert.equal(parseForeignDeck("<html><body><p>Just a page</p></body></html>", "p.html"), null, "no slides: rebuilt by the AI instead");
});

test("the deck's own font becomes its Brand panel font, so the PowerPoint text boxes use it", () => {
  assert.equal(deckFont(`:root{--font:"Ubuntu","Segoe UI",sans-serif} body{margin:0;font-family:var(--font)}`), "Ubuntu");
  assert.equal(deckFont(`html{font:300 18px/1.4 'Inter', system-ui}`), "Inter");
  assert.equal(deckFont(`body{font-family:"Some Unknown Face",Arial}`), null, "a font the app does not know: none");
  const deck = parseForeignDeck(`<style>:root{--font:"Ubuntu",sans-serif} body{font-family:var(--font)}</style><section class="slide"><h1>A</h1></section>`, "d.html")!;
  assert.deepEqual(deck.brand, { font: "Ubuntu" });
});
