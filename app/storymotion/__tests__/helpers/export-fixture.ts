/**
 * Synthetic deck for the PowerPoint export tests (008-editable-pptx, T002).
 * Each slide exercises one part of the Editable export; see tasks.md T002.
 */
import { buildDeckHtml, type RichDeck } from "../../rich/shell.ts";
import { tinyPng } from "./template-fixtures.ts";

export const FIXTURE_ASSET = "fx-asset-1";
export const KEPT_ASSET = "orig-fx-7";

/** PNG bytes of the shared figure (slides 1 and 8). */
export const figurePng = tinyPng("#2a9d8f", 64, 40);
export const keptPng = tinyPng("#c0392b", 32, 18);

const slides: RichDeck["slides"] = [
  {
    id: "s1", title: "Intro", status: "ready",
    html: `<span class="kicker"><b>01</b> Overview</span>
<h1 class="title">Brakes that <span class="grad">last longer</span></h1>
<p class="lead">A lead line under the headline.</p>
<img data-ipx-asset="${FIXTURE_ASSET}" alt="logo" style="width:120px;height:75px">`,
  },
  {
    id: "s2", title: "Lists and cards", status: "ready",
    html: `<h2 class="h2">Lists and cards</h2>
<div class="split">
  <ul class="list"><li>First point</li><li>Second point</li></ul>
  <ul class="checks"><li>Checked one</li><li>Checked two</li></ul>
</div>
<div class="cols-3">
  <div class="card" data-reveal style="--i:0"><h3 class="h3">Card one</h3><p>Text of card one.</p></div>
  <div class="card" data-reveal style="--i:1"><h3 class="h3">Card two</h3><p>Text of card two.</p></div>
  <div class="card" data-reveal style="--i:2"><h3 class="h3">Card three</h3><p>Text of card three.</p></div>
</div>`,
  },
  {
    id: "s3", title: "Table and metric", status: "ready",
    html: `<h2 class="h2">Table and metric</h2>
<div class="split">
  <table><tr><th>Part</th><th>Life</th></tr><tr><td>Disc</td><td>80k km</td></tr></table>
  <div class="metric"><span class="metric-value" data-count="42" data-suffix="%">42%</span><span class="metric-label">Less wear</span></div>
</div>
<div class="fx-opaque" style="background:radial-gradient(circle at 30% 30%, #2a4d7a, #123456) #123456;color:#fff;padding:16px;border-radius:0;width:320px">Opaque square box</div>`,
  },
  {
    id: "s4", title: "Exclusions", status: "ready",
    html: `<h2 class="h2">Exclusions</h2>
<div style="position:relative">
  <p class="fx-covered">This paragraph is covered by a box.</p>
  <div style="position:absolute;inset:0;background:#888"></div>
</div>
<div class="icon">🚀</div>
<p class="fx-blur" style="filter:blur(2px)">Blurred text stays a picture.</p>
<div class="card fx-glass" style="backdrop-filter:blur(12px)"><p>Glass card</p></div>`,
  },
  {
    id: "s5", title: "Diagram", status: "ready",
    html: `<style>.ipx-IPXID .fx-line{stroke-dasharray:400;stroke-dashoffset:400}
.ipx-IPXID.is-active .fx-line{animation:IPXID-draw .8s ease-out forwards}
.ipx-IPXID.is-active .fx-line2{animation-delay:.4s}
@keyframes IPXID-draw{to{stroke-dashoffset:0}}</style>
<h2 class="h2">Diagram</h2>
<div class="visual"><svg viewBox="0 0 600 200" width="600" height="200">
  <path class="fx-line" d="M20 100 L300 100" stroke="#0af" stroke-width="6" fill="none"/>
  <path class="fx-line fx-line2" d="M300 100 L580 100" stroke="#fa0" stroke-width="6" fill="none"/>
  <text x="300" y="60" text-anchor="middle" font-size="28" fill="#fff">Label</text>
</svg></div>`,
  },
  {
    id: "s6", title: "Demo", status: "ready",
    html: `<h2 class="h2">Demo slide</h2>
<p class="lead">A static caption.</p>
<div class="panel fx-panel" style="padding:24px;min-height:80px"><span class="fx-typed"></span></div>
<script>ipx.onEnter(function(){
  var t = slide.querySelector(".fx-typed"); t.textContent = "";
  var word = "Typing a demo", i = 0, timer = null;
  var start = setTimeout(function(){ timer = setInterval(function(){ t.textContent = word.slice(0, ++i); if (i >= word.length) clearInterval(timer); }, 80); }, 300);
  return function(){ clearTimeout(start); clearInterval(timer); };
});</script>`,
  },
  {
    id: "o-fx-7", title: "Slide 7", status: "ready", original: { fileName: "deck.pdf", n: 7, label: 7 },
    html: `<img class="ipx-original-img" data-ipx-asset="${KEPT_ASSET}" alt="Original slide 7 of deck.pdf">`,
  },
  {
    id: "s8", title: "Figure", status: "ready",
    html: `<h2 class="h2">Figure</h2><figure class="shot"><img data-ipx-asset="${FIXTURE_ASSET}" alt="Brake disc"></figure>`,
  },
  {
    id: "s9", title: "Text only", status: "ready",
    html: `<h2 class="h2">Only text here</h2><p class="lead">No backgrounds, borders or SVG on this slide.</p>`,
  },
] as RichDeck["slides"];

/** The fixture deck. Its look says Arimo is a substitute for Arial (an uploaded template). */
export function fixtureDeck(over: Partial<RichDeck> = {}): RichDeck {
  return {
    title: "Export fixture",
    templateId: "t-fixture",
    templateVersion: 1,
    look: {
      version: 1,
      name: "Fixture",
      palette: { bg: "#0b1020", fg: "#f5f7fb", accent: "#3aa0ff", accent2: "#9b5cff" },
      fonts: { display: '"Arimo", Arial, sans-serif', body: '"Arimo", Arial, sans-serif', mono: '"Cousine", monospace', href: "" },
      logo: null,
    },
    slides,
    assets: {
      [FIXTURE_ASSET]: `data:image/png;base64,${figurePng.toString("base64")}`,
      [KEPT_ASSET]: `data:image/png;base64,${keptPng.toString("base64")}`,
    },
    ...over,
  } as RichDeck;
}

/** The template version look the export's lookup returns for the fixture. */
export const fixtureTemplateLook = {
  palette: { bg: "#0b1020", fg: "#f5f7fb", accent: "#3aa0ff", accent2: "#9b5cff" },
  fonts: { display: "Arimo", body: "Arimo", mono: "Cousine" },
  substitutes: { display: "Arial", body: "Arial", mono: "Courier New" },
};

export function fixtureHtml(over: Partial<RichDeck> = {}): string {
  return buildDeckHtml(fixtureDeck(over));
}
