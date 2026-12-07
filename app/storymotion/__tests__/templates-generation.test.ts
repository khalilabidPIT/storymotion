import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { startApp } from "./helpers/auth-harness.ts";
import { makePptx, tinyPng } from "./helpers/template-fixtures.ts";

const require = createRequire(import.meta.url);
const { styleBrief } = require("../../../server/rich-deck.cjs");

const GUIDE_V1 = "# Look\nEvery title slide has a thin accent bar on the left. RULE-V1";
const GUIDE_V2 = "# Look\nEvery title slide is centred. RULE-V2";

/** An app whose AI functions record the payload they get. */
async function start() {
  const seen: Record<string, any[]> = { deck: [], slide: [], edit: [] };
  let guide = GUIDE_V1;
  const h = await startApp(
    {},
    {
      templatesImpl: { ai: { draftGuide: async () => ({ guide, context: "executive" }) }, browser: null },
      aiImpl: {
        generateRichStream: async (payload: any, emit: (e: any) => void) => {
          seen.deck.push(payload);
          emit({ type: "plan", title: "T", slides: [{ id: "s1", title: "A" }] });
          emit({ type: "slide", id: "s1", html: "<h2>A</h2>" });
          emit({ type: "done" });
        },
        generateOneSlide: async (payload: any) => (seen.slide.push(payload), { html: "<h2>B</h2>" }),
        editRichSlide: async (payload: any) => (seen.edit.push(payload), { slides: ["<h2>C</h2>"] }),
      },
    },
  );
  const admin = (await h.signInAs("dev-admin")).cookie!;
  const user = (await h.signInAs("dev-user")).cookie!;
  return { h, admin, user, seen, setGuide: (g: string) => (guide = g) };
}

async function publishTemplate(s: Awaited<ReturnType<typeof start>>) {
  const up = await s.h.request("POST", "/api/admin/templates", {
    cookie: s.admin,
    rawBody: makePptx({ title: "Brandco", themeColors: { accent1: "E63946", accent2: "2A9D8F" }, masterPicture: tinyPng() }),
    headers: { "content-type": "application/octet-stream", "x-file-name": "brandco.pptx" },
  });
  const id = up.json.template.id;
  const g = await s.h.request("POST", `/api/admin/templates/${id}/draft/guide`, { cookie: s.admin, body: { baseRevision: 1 } });
  const p = await s.h.request("POST", `/api/admin/templates/${id}/publish`, { cookie: s.admin, body: { baseRevision: g.json.template.draft.revision } });
  assert.equal(p.status, 200, p.text);
  return p.json.template;
}

const style = (templateId: string, extra: Record<string, unknown> = {}) => ({
  templateId,
  name: "Brandco",
  description: "",
  palette: { bg: "#ffffff", fg: "#111111", accent: "#e63946", accent2: "#2a9d8f" },
  fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
  ...extra,
});

test("generation gets an uploaded template's guide from the server, by version (FR-008, research R7)", async () => {
  const s = await start();
  try {
    const t = await publishTemplate(s);
    const gen = await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { story: "x", style: style(t.id, { templateVersion: 1, guide: "INJECTED BY THE BROWSER" }) } });
    assert.equal(gen.status, 200, gen.text);
    assert.equal(s.seen.deck[0].style.guide, GUIDE_V1, "the server's guide, never the browser's");
    assert.match(styleBrief(s.seen.deck[0].style), /RULE-V1/, "the slide prompts read it like a built-in guide");
    assert.doesNotMatch(styleBrief(s.seen.deck[0].style), /INJECTED/);

    // Publish changes → version 2; a deck made with version 1 keeps version 1's guide.
    s.setGuide(GUIDE_V2);
    const look = { name: t.published.name, description: "", context: t.published.context, palette: t.published.palette, fonts: t.published.fonts, logo: t.published.logo, previews: t.published.previews };
    const d = await s.h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: s.admin, body: { baseRevision: 0, look, guide: GUIDE_V2 } });
    assert.equal(d.status, 200, d.text);
    assert.equal((await s.h.request("POST", `/api/admin/templates/${t.id}/publish`, { cookie: s.admin, body: { baseRevision: 1 } })).status, 200);

    await s.h.request("POST", "/api/rich/slide", { cookie: s.user, body: { style: style(t.id, { templateVersion: 1 }), slide: { title: "A" } } });
    assert.equal(s.seen.slide[0].style.guide, GUIDE_V1, "version 1 keeps its guide (FR-009)");
    await s.h.request("POST", "/api/rich/edit-slide", { cookie: s.user, body: { style: style(t.id), note: "x", slides: [] } });
    assert.equal(s.seen.edit[0].style.guide, GUIDE_V2, "no version: the latest published one");
    assert.equal(s.seen.edit[0].style.templateVersion, 2);

    // An unpublished template still works for decks and open wizards (R13).
    assert.equal((await s.h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: s.admin, body: {} })).status, 200);
    const late = await s.h.request("POST", "/api/rich/slide", { cookie: s.user, body: { style: style(t.id, { templateVersion: 2 }), slide: {} } });
    assert.equal(late.status, 200);
    assert.equal(s.seen.slide[1].style.guide, GUIDE_V2);

    const unknownVersion = await s.h.request("POST", "/api/rich/slide", { cookie: s.user, body: { style: style(t.id, { templateVersion: 9 }) } });
    assert.deepEqual([unknownVersion.status, unknownVersion.json.error], [400, "unknown_template"]);
    const unknownId = await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { style: style("t-00000000-0000-0000-0000-000000000000") } });
    assert.deepEqual([unknownId.status, unknownId.json.error], [400, "unknown_template"]);
    assert.equal(s.seen.deck.length, 1, "no AI call for an unknown template");

    // Built-ins are unchanged: no guide is added, any sent is dropped.
    await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { style: { templateId: "executive", guide: "nope" } } });
    assert.equal(s.seen.deck[1].style.guide, undefined);
    assert.match(styleBrief(s.seen.deck[1].style), /Reference notes for this template/, "the built-in reference file");
  } finally {
    await s.h.close();
  }
});

test("GET /api/templates/:id/versions/:version: any published version, also when unpublished; never a draft", async () => {
  const s = await start();
  try {
    const t = await publishTemplate(s);
    const v1 = await s.h.request("GET", `/api/templates/${t.id}/versions/1`, { cookie: s.user });
    assert.equal(v1.status, 200);
    assert.deepEqual([v1.json.template.id, v1.json.template.version, v1.json.template.name], [t.id, 1, "Brandco"]);
    assert.ok(!v1.text.includes("RULE-V1"), "never the guide");
    await s.h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: s.admin, body: {} });
    assert.equal((await s.h.request("GET", `/api/templates/${t.id}/versions/1`, { cookie: s.user })).status, 200);
    assert.equal((await s.h.request("GET", `/api/templates/${t.id}/versions/2`, { cookie: s.user })).status, 404);
    const draftOnly = await s.h.request("POST", "/api/admin/templates", { cookie: s.admin, rawBody: makePptx({ title: "Drafty" }), headers: { "content-type": "application/octet-stream", "x-file-name": "d.pptx" } });
    assert.equal((await s.h.request("GET", `/api/templates/${draftOnly.json.template.id}/versions/1`, { cookie: s.user })).status, 404);
    assert.equal((await s.h.request("GET", `/api/templates/${t.id}/versions/abc`, { cookie: s.user })).status, 404);
  } finally {
    await s.h.close();
  }
});

test("a deck saved with a look snapshot keeps it (content check)", async () => {
  const s = await start();
  try {
    const look = {
      version: 1,
      name: "Brandco",
      palette: { bg: "#ffffff", fg: "#111111", accent: "#e63946", accent2: "#2a9d8f" },
      fonts: { display: '"Inter", system-ui', body: '"Inter", system-ui', mono: '"JetBrains Mono", monospace', href: "https://fonts.googleapis.com/css2?family=Inter&display=swap" },
      logo: { url: `data:image/png;base64,${tinyPng().toString("base64")}`, placement: "title_closing" },
    };
    const content = { title: "Q4", templateId: "t-abc", templateVersion: 1, look, slides: [{ id: "s1", title: "A", status: "ready", html: "<h2>A</h2>" }] };
    const r = await s.h.request("POST", "/api/decks", { cookie: s.user, body: { clientRef: "look-deck-0001", title: "Q4", content, cause: "created" } });
    assert.ok(r.status === 200 || r.status === 201, r.text);
    const id = r.json.deck?.id ?? r.json.id;
    const back = await s.h.request("GET", `/api/decks/${id}`, { cookie: s.user });
    assert.deepEqual(back.json.deck?.content?.look ?? back.json.content?.look, look);
  } finally {
    await s.h.close();
  }
});

// ---------------------------------------------------------------- 009: built-in guides (T043)

test("a built-in's admin-edited guide reaches generation; without one, the file is used (009 research R6)", async () => {
  const s = await start();
  try {
    const capgemini = { templateId: "capgemini-group", name: "Capgemini", palette: {}, fonts: {} };
    await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { style: { ...capgemini, guide: "BROWSER-GUIDE" } } });
    assert.equal(s.seen.deck[0].style.guide, undefined, "no stored guide: the browser's is dropped");
    assert.match(styleBrief(s.seen.deck[0].style), /## Signature animations/, "the Capgemini file");

    const put = await s.h.request("PUT", "/api/admin/templates/capgemini-group/builtin-guide", { cookie: s.admin, body: { guide: "# Look\nADMIN-EDIT-55" } });
    assert.equal(put.status, 200, put.text);
    await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { style: { ...capgemini, guide: "BROWSER-GUIDE" } } });
    await s.h.request("POST", "/api/rich/slide", { cookie: s.user, body: { style: capgemini, slide: {} } });
    assert.equal(s.seen.deck[1].style.guide, "# Look\nADMIN-EDIT-55");
    assert.equal(s.seen.slide[0].style.guide, "# Look\nADMIN-EDIT-55");
    const brief = styleBrief(s.seen.deck[1].style);
    assert.match(brief, /ADMIN-EDIT-55/);
    assert.doesNotMatch(brief, /Signature animations|BROWSER-GUIDE/, "the edit replaces the file");

    await s.h.request("POST", "/api/rich/generate", { cookie: s.user, body: { style: { templateId: "executive" } } });
    assert.equal(s.seen.deck[2].style.guide, undefined, "other built-ins keep their file");
  } finally {
    await s.h.close();
  }
});

test("styleBrief caps a guide at 14,000 characters; only the Capgemini file carries the Capgemini language", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const brief = styleBrief({ templateId: "capgemini-group", guide: "A".repeat(14000) + "CUT-HERE" });
  assert.ok(brief.includes("A".repeat(14000)));
  assert.doesNotMatch(brief, /CUT-HERE/);

  const dir = path.join(import.meta.dirname, "..", "references");
  const capgemini = fs.readFileSync(path.join(dir, "capgemini-group-style.md"), "utf8");
  assert.match(capgemini, /^## Signature animations/m);
  assert.ok(capgemini.length <= 14000, `the Capgemini guide is ${capgemini.length} characters`);
  assert.doesNotMatch(capgemini, /fix (the )?typos/i, "nothing that contradicts the tier rules");
  for (const file of ["executive-style.md", "technical-style.md", "commercial-style.md", "neutral-style.md"]) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(text, /## Signature animations|corner brackets/i, `${file} has no Capgemini language`);
  }
});
