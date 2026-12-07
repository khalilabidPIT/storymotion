import assert from "node:assert/strict";
import test from "node:test";
import { TEMPLATES, getTemplate, DEFAULT_TEMPLATE_ID } from "../templates.ts";

test("TEMPLATES includes executive, technical, commercial, neutral", () => {
  const ids = TEMPLATES.map((t) => t.id);
  for (const id of ["executive", "technical", "commercial", "neutral"]) {
    assert.ok(ids.includes(id), `missing template ${id}`);
  }
});

test("every template has a valid theme (hex palette + font)", () => {
  const hex = /^#[0-9a-fA-F]{6}$/;
  for (const t of TEMPLATES) {
    assert.match(t.theme.palette.bg, hex, `${t.id} bg`);
    assert.match(t.theme.palette.fg, hex, `${t.id} fg`);
    assert.match(t.theme.palette.accent, hex, `${t.id} accent`);
    assert.match(t.theme.palette.accent2, hex, `${t.id} accent2`);
    assert.ok(t.theme.font.length > 0, `${t.id} font`);
    assert.ok(t.name.length > 0 && t.description.length > 0, `${t.id} labels`);
  }
});

test("getTemplate returns the match, falls back to the first for unknown ids", () => {
  assert.equal(getTemplate("technical").id, "technical");
  assert.equal(getTemplate("does-not-exist").id, TEMPLATES[0].id);
});

test("DEFAULT_TEMPLATE_ID resolves to a real template", () => {
  assert.ok(TEMPLATES.some((t) => t.id === DEFAULT_TEMPLATE_ID));
});

test("getTemplate maps the retired pidf-light id to Commercial", () => {
  assert.equal(getTemplate("pidf-light").id, "commercial");
});

test("palettes match the reference decks", () => {
  // Executive = CrossLync navy/blue; Technical = ink navy, blue/violet; Commercial = PiDF Light.
  assert.equal(getTemplate("executive").theme.palette.accent.toLowerCase(), "#28b7ff");
  assert.equal(getTemplate("technical").theme.palette.bg.toLowerCase(), "#070b17");
  assert.equal(getTemplate("technical").theme.palette.accent.toLowerCase(), "#2f8cff");
  assert.equal(getTemplate("technical").theme.palette.accent2.toLowerCase(), "#9a5cff");
  assert.equal(getTemplate("commercial").theme.palette.bg.toLowerCase(), "#f5f7fc");
});

test("Neutral is a light version of Executive (same fonts)", () => {
  const exec = getTemplate("executive"), neutral = getTemplate("neutral");
  assert.equal(neutral.rich?.fonts.display, exec.rich?.fonts.display);
  assert.equal(neutral.rich?.fonts.mono, exec.rich?.fonts.mono);
  assert.equal(neutral.theme.palette.bg.toLowerCase(), "#f6f8fb");
});

test("Capgemini Group template follows the official PowerPoint theme", async () => {
  const { existsSync } = await import("node:fs");
  const root = new URL("../../../", import.meta.url);
  const t = getTemplate("capgemini-group");
  assert.equal(t.id, "capgemini-group");
  assert.equal(t.name, "Capgemini Group template");
  assert.equal(t.theme.palette.accent.toLowerCase(), "#0058ab");
  assert.equal(t.theme.palette.accent2.toLowerCase(), "#1db8f2");
  assert.match(t.rich?.fonts.display ?? "", /Ubuntu/);
  assert.ok(existsSync(new URL("app/storymotion/references/capgemini-group-style.md", root)), "style reference");
  assert.ok(t.theme.logoUrl && existsSync(new URL(`public${t.theme.logoUrl}`, root)), "logo");
  for (const f of t.frames ?? []) assert.ok(existsSync(new URL(`public${f}`, root)), `frame ${f}`);
});

test("reference-based templates have a style reference, demo and frames", async () => {
  const { existsSync } = await import("node:fs");
  const root = new URL("../../../", import.meta.url);
  for (const id of ["executive", "technical", "commercial", "neutral"]) {
    const t = getTemplate(id);
    assert.ok(existsSync(new URL(`app/storymotion/references/${id}-style.md`, root)), `${id} style reference`);
    assert.ok(t.demoUrl && existsSync(new URL(`public${t.demoUrl}`, root)), `${id} demo`);
    for (const f of t.frames ?? []) assert.ok(existsSync(new URL(`public${f}`, root)), `${id} frame ${f}`);
  }
});

// ---------------------------------------------------------------- 005-admin-templates

import builtinData from "../builtin-templates.json" with { type: "json" };
import { buildDeckHtml, resolveBrand, type RichDeck } from "../rich/shell.ts";
import { setServerTemplates, visibleTemplates, registerTemplateVersion, lookSnapshot, resetServerTemplates, type ServerTemplate } from "../templates.ts";

const UPLOADED = (version = 1, accent = "#e63946"): ServerTemplate => ({
  id: "t-11111111-1111-1111-1111-111111111111",
  builtin: false,
  version,
  name: `Brandco v${version}`,
  description: "Ours",
  context: "commercial",
  palette: { bg: "#ffffff", fg: "#111111", accent, accent2: "#2a9d8f" },
  fonts: { display: "Poppins", body: "Inter", mono: "JetBrains Mono", href: "https://fonts.googleapis.com/css2?family=Poppins&family=Inter&display=swap" },
  logo: { url: "/api/templates/t-1/files/abc", placement: "title_closing" },
  previews: ["/api/templates/t-1/files/p1"],
});

test("TEMPLATES come from builtin-templates.json (shared with the server), in the same order", () => {
  assert.deepEqual(TEMPLATES.map((t) => t.id), builtinData.templates.map((t) => t.id));
  for (const b of builtinData.templates) {
    const t = getTemplate(b.id);
    assert.deepEqual([t.name, t.description, t.context, t.theme.palette, t.frames], [b.name, b.description, b.context, b.palette, b.previews], b.id);
    assert.equal(t.builtin, true);
  }
});

test("the registry: server order, uploaded ids and versions resolve, unknown ids fall back", () => {
  resetServerTemplates();
  try {
    assert.deepEqual(visibleTemplates().map((t) => t.id), TEMPLATES.map((t) => t.id), "built-ins until the list loads");
    const list = setServerTemplates([{ ...UPLOADED(), builtin: true, id: "neutral", version: null } as ServerTemplate, UPLOADED(1)]);
    assert.deepEqual(list.map((t) => t.id), ["neutral", UPLOADED().id]);
    assert.deepEqual(visibleTemplates().map((t) => t.id), ["neutral", UPLOADED().id], "hidden built-ins are gone");
    const t = getTemplate(UPLOADED().id);
    assert.deepEqual([t.name, t.builtin, t.version, t.context], ["Brandco v1", false, 1, "commercial"]);
    assert.match(t.rich!.fonts.display, /^"Poppins"/);
    registerTemplateVersion(UPLOADED(2, "#000000"));
    assert.equal(getTemplate(UPLOADED().id).version, 2, "newest by default");
    assert.equal(getTemplate(UPLOADED().id, 1).theme.palette.accent, "#e63946", "a known version");
    assert.equal(getTemplate("t-unknown").id, TEMPLATES[0].id);
  } finally {
    resetServerTemplates();
  }
});

test("lookSnapshot and resolveBrand: a deck keeps its look; Brand panel overrides still win (SC-004)", () => {
  resetServerTemplates();
  try {
    setServerTemplates([UPLOADED(1)]);
    const look = lookSnapshot(getTemplate(UPLOADED().id), "data:image/png;base64,AAAA")!;
    assert.deepEqual([look.version, look.name, look.palette.accent, look.logo], [1, "Brandco v1", "#e63946", { url: "data:image/png;base64,AAAA", placement: "title_closing" }]);
    assert.equal(lookSnapshot(getTemplate("executive")), undefined, "built-ins need no snapshot");

    const deck: RichDeck = { title: "Q4", templateId: UPLOADED().id, templateVersion: 1, look, slides: [{ id: "s1", title: "A", status: "ready", html: "<h2>A</h2>" }] };
    const before = buildDeckHtml(deck);
    // The admin publishes a new version: the registry changes, the deck does not.
    setServerTemplates([UPLOADED(2, "#000000")]);
    assert.equal(buildDeckHtml(deck), before, "same deck HTML after the template changed");
    assert.equal(resolveBrand(deck).palette.accent, "#e63946");
    assert.equal(resolveBrand({ ...deck, brand: { palette: { bg: "#000000", fg: "#ffffff", accent: "#ffcc00", accent2: "#00ccff" } } }).palette.accent, "#ffcc00", "Brand panel wins");
    assert.equal(resolveBrand(deck).logoPlacement, "title_closing");
    assert.equal(resolveBrand({ ...deck, brand: { logoUrl: "data:image/png;base64,BB" } }).logoPlacement, "corner", "a Brand-panel logo is on every slide");
    assert.equal(resolveBrand({ ...deck, look: { ...look, logo: { url: "x", placement: "none" } } }).logoUrl, null);
  } finally {
    resetServerTemplates();
  }
});

test("logo placement reaches the deck runtime; the export embeds the look for re-import", () => {
  const look = { version: 3, name: "B", palette: { bg: "#ffffff", fg: "#111111", accent: "#e63946", accent2: "#2a9d8f" }, fonts: { display: "x", body: "x", mono: "x", href: "https://fonts.googleapis.com/css2?family=Inter" }, logo: { url: "data:image/png;base64,AA", placement: "title_closing" as const } };
  const html = buildDeckHtml({ title: "T", templateId: "t-1", templateVersion: 3, look, slides: [] });
  const data = JSON.parse(html.match(/<script type="application\/json" id="ipx-data">([\s\S]*?)<\/script>/)![1]);
  assert.equal(data.brand.logoPlacement, "title_closing");
  assert.deepEqual(data.doc.look, look);
  assert.equal(data.doc.templateVersion, 3);
  assert.match(html, /logoMode === "title_closing" && \(cur === 0 \|\| cur === order.length - 1\)/, "first and last slide only");
});
