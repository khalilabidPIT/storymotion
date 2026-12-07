import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// 009-faithful-futuristic-import (T034): the static motion check (research R5, R4).
const require = createRequire(import.meta.url);
const { motionLint, SHELL_KEYFRAMES } = require("../../../server/motion-lint.cjs");

/** A clean slide: scoped, defined keyframes, one slow transform loop, a short entrance. */
const CLEAN = `<style>.ipx-IPXID .IPXID-line{stroke-dashoffset:300;transition:stroke-dashoffset 1.2s .3s}
.ipx-IPXID.is-active .IPXID-line{stroke-dashoffset:0}
.ipx-IPXID .IPXID-dot{animation:IPXID-pulse 8s cubic-bezier(.16,1,.3,1) infinite}
.ipx-IPXID .IPXID-card{opacity:0}
.ipx-IPXID.is-active .IPXID-card{animation:IPXID-in .9s .4s both}
@keyframes IPXID-pulse{50%{opacity:.4;transform:scale(1.04)}}
@keyframes IPXID-in{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}</style>
<h2 class="h2" data-reveal>Title</h2><div class="card IPXID-card" data-reveal>A</div>
<svg><path class="IPXID-line" d="M0 0L9 9"/><circle class="IPXID-dot" r="3"/></svg>`;

const has = (problems: string[], re: RegExp) => problems.some((p) => re.test(p));

test("a clean slide has no motion problems, in both tiers", () => {
  assert.deepEqual(motionLint(CLEAN), []);
  assert.deepEqual(motionLint(CLEAN, "A"), []);
  assert.deepEqual(motionLint(CLEAN, "B"), []);
  assert.deepEqual(motionLint("<h2 data-reveal>Static</h2>"), []);
});

test("an animation with no @keyframes is reported; the deck frame's ipx-* keyframes are allowed", () => {
  const missing = `<style>.ipx-IPXID .IPXID-a{animation:IPXID-float 9s ease-in-out infinite}</style><i class="IPXID-a"></i>`;
  assert.ok(has(motionLint(missing), /no @keyframes.*IPXID-float/));
  const shell = `<style>.ipx-IPXID .IPXID-a{animation:ipx-rot 28s linear infinite}.ipx-IPXID .IPXID-b{animation-name:ipx-breathe;animation-duration:8s;animation-iteration-count:infinite}</style><i class="IPXID-a"></i><i class="IPXID-b"></i>`;
  assert.deepEqual(motionLint(shell), []);
  assert.deepEqual(SHELL_KEYFRAMES, ["ipx-drift", "ipx-pulse", "ipx-rot", "ipx-shimmer", "ipx-breathe"]);
  // Inline styles count too.
  assert.ok(has(motionLint(`<i style="animation:IPXID-gone 1s both"></i>`), /IPXID-gone/));
});

test("a selector or keyframes name without the slide's scope is reported", () => {
  const loose = `<style>.card{color:red} .ipx-IPXID .ok{color:blue} @media (min-width:1px){h2{margin:0}}</style>`;
  const p = motionLint(loose);
  assert.ok(has(p, /not scoped.*\.card.*h2/));
  assert.ok(!has(p, /\.ok/));
  assert.ok(has(motionLint(`<style>.ipx-IPXID i{animation:spin 9s linear infinite}@keyframes spin{to{transform:rotate(1turn)}}</style>`), /not unique.*spin/));
});

test("endless loops animating layout, filters or shadows are reported; cheap properties are fine", () => {
  for (const prop of ["width:40px", "left:20px", "filter:blur(4px)", "box-shadow:0 0 40px red"]) {
    const html = `<style>.ipx-IPXID .IPXID-g{animation:IPXID-glow 10s infinite}@keyframes IPXID-glow{50%{${prop}}}</style><i class="IPXID-g"></i>`;
    assert.ok(has(motionLint(html), /slow to draw/), prop);
  }
  for (const prop of ["transform:rotate(10deg)", "opacity:.5", "stroke-dashoffset:40", "offset-distance:100%", "background-position:100% 0"]) {
    const html = `<style>.ipx-IPXID .IPXID-g{animation:IPXID-glow 10s infinite}@keyframes IPXID-glow{50%{${prop}}}</style><i class="IPXID-g"></i>`;
    assert.deepEqual(motionLint(html), [], prop);
  }
  // A one-off entrance may use a filter.
  assert.deepEqual(motionLint(`<style>.ipx-IPXID.is-active .IPXID-g{animation:IPXID-in 1s both}@keyframes IPXID-in{from{opacity:0;filter:blur(6px)}}</style><i class="IPXID-g"></i>`), []);
});

test("an endless cycle under 6 s is reported", () => {
  const html = (d: string) => `<style>.ipx-IPXID .IPXID-g{animation:IPXID-p ${d} ease-in-out infinite alternate}@keyframes IPXID-p{50%{opacity:.4}}</style><i class="IPXID-g"></i>`;
  assert.ok(has(motionLint(html("2s")), /too fast.*IPXID-p \(2s\)/));
  assert.ok(has(motionLint(html("1500ms")), /too fast/));
  assert.deepEqual(motionLint(html("6s")), []);
  assert.deepEqual(motionLint(html("40s")), []);
});

test("more than 120 animated elements are reported", () => {
  const dots = (n: number) => `<style>.ipx-IPXID .IPXID-field circle{animation:IPXID-tw 9s infinite}@keyframes IPXID-tw{50%{opacity:.2}}</style><svg class="IPXID-field">${'<circle r="1"/>'.repeat(n)}</svg>`;
  assert.deepEqual(motionLint(dots(120)), []);
  assert.ok(has(motionLint(dots(121)), /animates 121 separate elements/));
  const classed = `<style>.ipx-IPXID .IPXID-d{animation:IPXID-tw 9s infinite}@keyframes IPXID-tw{50%{opacity:.2}}</style>${'<i class="IPXID-d"></i>'.repeat(200)}`;
  assert.ok(has(motionLint(classed), /animates 200/));
});

test("an entrance ending after 2.5 s is reported", () => {
  const anim = (t: string) => `<style>.ipx-IPXID.is-active .IPXID-c{animation:IPXID-in ${t} both}@keyframes IPXID-in{from{opacity:0}}</style><i class="IPXID-c"></i>`;
  assert.deepEqual(motionLint(anim("1s 1.5s")), []);
  assert.ok(has(motionLint(anim("1s 1.8s")), /entrance lasts too long.*2\.8s/));
  assert.ok(has(motionLint(`<style>.ipx-IPXID .IPXID-c{transition:opacity 1.2s 1.6s}</style>`), /entrance lasts too long/));
  assert.ok(has(motionLint(`<style>.ipx-IPXID .IPXID-c{animation:IPXID-in 1s both}@keyframes IPXID-in{from{opacity:0}}</style><i class="IPXID-c" style="animation-delay:3s"></i>`), /entrance lasts too long/));
});

test("with tier A, more than one signature is reported (FR-007)", () => {
  const two = `<style>.ipx-IPXID .IPXID-a{animation:IPXID-orbit 20s linear infinite}
.ipx-IPXID .IPXID-b{animation:IPXID-glow 9s ease-in-out infinite}
@keyframes IPXID-orbit{to{transform:rotate(1turn)}}@keyframes IPXID-glow{50%{opacity:.5}}</style><i class="IPXID-a"></i><i class="IPXID-b"></i>`;
  assert.ok(has(motionLint(two, "A"), /2 signature animations/));
  assert.deepEqual(motionLint(two, "B"), []);
  assert.deepEqual(motionLint(two), []);
  // One bespoke effect plus one loop is two signatures too; entrances do not count.
  const effectAndLoop = `<style>.ipx-IPXID.is-active .IPXID-a{animation:IPXID-sweep 1.4s both}
.ipx-IPXID .IPXID-b{animation:IPXID-glow 9s infinite}
@keyframes IPXID-sweep{to{transform:translateX(100%)}}@keyframes IPXID-glow{50%{opacity:.5}}</style><i class="IPXID-a"></i><i class="IPXID-b"></i>`;
  assert.ok(has(motionLint(effectAndLoop, "A"), /2 signature/));
  // The same effect on several elements (IPXID-draw1, IPXID-draw2) is one signature.
  const oneGroup = `<style>.ipx-IPXID.is-active .IPXID-a{animation:IPXID-draw1 1.2s both}.ipx-IPXID.is-active .IPXID-b{animation:IPXID-draw2 1.2s .2s both}
@keyframes IPXID-draw1{to{stroke-dashoffset:0}}@keyframes IPXID-draw2{to{stroke-dashoffset:0}}</style><i class="IPXID-a"></i><i class="IPXID-b"></i>`;
  assert.deepEqual(motionLint(oneGroup, "A"), []);
});
