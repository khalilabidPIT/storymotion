import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { applyRichEvent, emptyRichDeck } from "../rich/deck.ts";
import { startApp } from "./helpers/auth-harness.ts";

// 012-template-layouts, US1: generation follows a template's layout library.
const require = createRequire(import.meta.url);
const rd = require("../../../server/rich-deck.cjs");

const LAYOUT = (id: string, name: string, kinds: string[], extra: Record<string, unknown> = {}) => ({
  id, name, purpose: `${name} purpose`, kinds, visible: true, areas: [{ kind: "title", x: 5, y: 8, w: 90, h: 15 }], arrangement: `Background: #0057AB\n- title at x5 y8 w90 h15 (${name})`, preview: { plain: "a".repeat(64) }, ...extra,
});
const LIB = [
  LAYOUT("Lcover", "Cover – plain", ["opening"]),
  LAYOUT("Ldivider", "Section divider", ["chapter"]),
  LAYOUT("Ltext", "Title and text", ["text"]),
  LAYOUT("Ltwo", "Two columns", ["text", "comparison"]),
  LAYOUT("Ltime", "Timeline – 4 phases", ["timeline"]),
  LAYOUT("Lend", "End slide", ["closing"]),
];

test("plan prompt: the library's layouts and the role rules replace the ten generic ones", () => {
  const p = rd.buildPlanPrompt("story", 6, "", LIB);
  for (const l of LIB) assert.ok(p.includes(l.id) && p.includes(l.name), l.id);
  assert.match(p, /opening/);
  assert.match(p, /chapter/);
  assert.match(p, /closing/);
  assert.doesNotMatch(p, /one of: title, statement, split/);
  assert.match(rd.buildPlanPrompt("story", 6, ""), /one of: title, statement, split/, "without a library: unchanged");
});

test("parsePlan with a library: unknown and hidden ids replaced by role, no repeat in a row, generic fallback", () => {
  const raw = JSON.stringify({
    title: "Deck",
    slides: [
      { title: "Start", chapter: "INTRO", layout: "Lnope", content: "a" },
      { title: "Why", chapter: "INTRO", layout: "Ltext", content: "b" },
      { title: "More why", chapter: "INTRO", layout: "Ltext", content: "c" },
      { title: "Plan", chapter: "PLAN", layout: "Lhidden", content: "d" },
      { title: "Steps", chapter: "PLAN", layout: "Ltime", content: "e" },
      { title: "Thanks", chapter: "PLAN", layout: "Ltext", content: "f" },
    ],
  });
  const lib = [...LIB, LAYOUT("Lhidden", "Hidden one", ["text"], { visible: false })].filter((l) => l.visible);
  const plan = rd.parsePlan(raw, 6, 4000, lib);
  const ids = plan.slides.map((s: any) => s.layoutId);
  assert.equal(ids[0], "Lcover", "slide 1: an opening layout");
  assert.equal(ids[1], "Ltext");
  assert.notEqual(ids[2], "Ltext", "never the same layout twice in a row");
  assert.equal(ids[2], "Ltwo", "the next layout fitting the slide's role");
  assert.equal(ids[3], "Ldivider", "a chapter start gets a divider when the pick is unknown");
  assert.equal(ids[4], "Ltime", "a valid pick is kept");
  assert.equal(ids[5], "Lend", "the last slide: a closing layout, even over a valid pick");
  assert.ok(plan.slides.every((s: any) => s.layoutBy === "ai"));
  assert.ok(!ids.includes("Lhidden"));
  // Nothing fits: the generic "list" layout.
  const bare = rd.parsePlan(JSON.stringify({ title: "D", slides: [{ title: "A", layout: "x", content: "a" }, { title: "B", layout: "y", content: "b" }] }), 2, 4000, [LAYOUT("Lonly", "Only", ["people"])]);
  assert.equal(bare.slides[0].layoutId, "Lonly", "something visible beats the generic list");
  const none = rd.parsePlan(JSON.stringify({ title: "D", slides: [{ title: "A", layout: "x", content: "a" }] }), 1, 4000, []);
  assert.equal(none.slides[0].layoutId, undefined);
});

test("slide prompt: a TEMPLATE LAYOUT block with the arrangement, no example text, picture placeholders", () => {
  const args = { deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x", layout: "Cover – plain" }, style: "STYLE", guide: "", extra: "", figures: [], layout: LIB[0] };
  const p = rd.buildSlidePrompt(args);
  assert.match(p, /TEMPLATE LAYOUT/);
  assert.ok(p.includes("Cover – plain"));
  assert.ok(p.includes("title at x5 y8 w90 h15"));
  assert.match(p, /no text of the example/i);
  assert.match(p, /placeholder in the template's colours/i);
  assert.doesNotMatch(p, /Suggested layout:/);
  assert.match(rd.buildSlidePrompt({ ...args, layout: undefined }), /Suggested layout: Cover – plain/, "without a library: unchanged");
});

test("generateOneSlide with a layout: the plain preview is the last image; the full one never", async () => {
  const seen: any[] = [];
  const runText = async (_p: string, opts: any = {}) => {
    seen.push(...(opts.images || []));
    return "<h1 data-reveal>One</h1><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID h1{animation:IPXID-g 9s infinite}</style>";
  };
  const payload: any = { deckTitle: "D", outline: ["One"], index: 0, slide: { title: "One", brief: "- x" }, figures: [], layoutId: "Lcover", style: { layouts: LIB } };
  Object.defineProperty(payload, "layoutPicture", { value: (sha: string) => ({ mediaType: "image/jpeg", data: Buffer.from(`plain:${sha.slice(0, 4)}`).toString("base64") }) });
  await rd.generateOneSlide(payload, new AbortController().signal, { runText });
  assert.equal(Buffer.from(seen.at(-1).data, "base64").toString(), "plain:aaaa", "the layout's text-free picture comes last (figures keep their numbering)");
  assert.equal(seen.filter((i) => Buffer.from(i.data, "base64").toString().startsWith("full")).length, 0);
});

test("generation through the app: the server attaches the version's layouts; the plan carries layoutId, layoutBy and the snapshot", async () => {
  const seen: any[] = [];
  const h = await startApp({}, {
    aiImpl: {
      generateRichStream: async (payload: any, emit: (e: any) => void) => {
        seen.push({ layouts: payload.style.layouts, picture: typeof payload.layoutPicture });
        emit({ type: "done" });
      },
    },
  });
  try {
    const store = h.store as any;
    // A published template with a library (built straight into the store).
    store.templates.create({ id: "t-lib", look: { name: "Lib", description: "", context: "mixed", palette: { bg: "#ffffff", fg: "#111111", accent: "#0058ab", accent2: "#1db8f2" }, fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" }, logo: null, previews: [] }, analysis: { sourceKind: "pptx", guessed: [], candidates: { previews: [], logos: [] }, notes: [], slideCount: 2 }, sourceSha: "s", by: "u", at: "2026-11-23T00:00:00Z" });
    store.templates.setLayouts("t-lib", { status: "ready", layouts: { source: null, built: null, entries: [...LIB, LAYOUT("Lhid", "Hidden", ["text"], { visible: false, hiddenReason: "x", from: { slide: 3 } })] }, by: "u", at: "2026-11-23T00:00:00Z" });
    store.templates.publish("t-lib", { baseRevision: 2, by: "u", at: "2026-11-23T00:00:01Z" });
    const user = (await h.signInAs("dev-user")).cookie!;
    const r = await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "A story", slideCount: 6, style: { templateId: "t-lib", templateVersion: 1, layouts: [LAYOUT("Linjected", "Injected", ["opening"])] } } });
    assert.equal(r.status, 200);
    assert.equal(seen.length, 1);
    const ids = seen[0].layouts.map((l: any) => l.id);
    assert.deepEqual(ids, LIB.map((l) => l.id), "visible layouts of the version, never the browser's");
    assert.ok(seen[0].layouts.every((l: any) => typeof l.arrangement === "string" && l.previewUrl), "arrangement and a public preview URL, server side");
    assert.equal(seen[0].picture, "function", "a loader for the layout pictures");
    // A built-in template: no library.
    seen.length = 0;
    await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "A story", slideCount: 6, style: { templateId: "executive" } } });
    assert.equal(seen[0].layouts, undefined);
  } finally {
    await h.close();
  }
});

test("the deck keeps its layouts snapshot and each slide's layoutId and layoutBy", () => {
  const snapshot = LIB.map(({ id, name, purpose, kinds, areas }) => ({ id, name, purpose, kinds, areas, preview: `/api/templates/t-lib/files/${"a".repeat(64)}` }));
  const deck = applyRichEvent(emptyRichDeck("Draft", "t-lib"), {
    type: "plan",
    title: "Deck",
    layouts: snapshot,
    slides: [{ id: "s1", title: "Start", layout: "Cover – plain", layoutId: "Lcover", layoutBy: "ai" }, { id: "s2", title: "End", layoutId: "Lend", layoutBy: "person" }],
  } as any);
  assert.equal(deck.layouts!.length, 6);
  assert.equal(deck.slides[0].layoutId, "Lcover");
  assert.equal(deck.slides[0].layoutBy, "ai");
  assert.equal(deck.slides[1].layoutBy, "person");
  const old = applyRichEvent(emptyRichDeck("Draft", "executive"), { type: "plan", title: "Deck", slides: [{ id: "s1", title: "A", layout: "title" }] } as any);
  assert.equal(old.layouts, undefined);
  assert.equal(old.slides[0].layoutId, undefined);
});

// --- US3: outline review (T029) ---

/** A published template "t-lib" with LIB as its library; returns the harness pieces. */
async function libraryApp(aiImpl: Record<string, unknown>) {
  const h = await startApp({}, { aiImpl });
  const store = h.store as any;
  const look = { name: "Lib", description: "", context: "mixed", palette: { bg: "#ffffff", fg: "#111111", accent: "#0058ab", accent2: "#1db8f2" }, fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" }, logo: null, previews: [] };
  store.templates.create({ id: "t-lib", look, analysis: { sourceKind: "pptx", guessed: [], candidates: { previews: [], logos: [] }, notes: [], slideCount: 2 }, sourceSha: "s", by: "u", at: "2026-11-23T00:00:00Z" });
  store.templates.setLayouts("t-lib", { status: "ready", layouts: { source: null, built: null, entries: LIB }, by: "u", at: "2026-11-23T00:00:00Z" });
  store.templates.publish("t-lib", { baseRevision: 2, by: "u", at: "2026-11-23T00:00:01Z" });
  const user = (await h.signInAs("dev-user")).cookie!;
  return { h, store, user };
}

const PLAN_JSON = JSON.stringify({
  title: "Deck",
  slides: [
    { title: "Start", chapter: "INTRO", layout: "Lcover", content: "a" },
    { title: "Why", chapter: "INTRO", layout: "Ltext", content: "b" },
    { title: "Steps", chapter: "PLAN", layout: "Ldivider", content: "c" },
    { title: "Thanks", chapter: "PLAN", layout: "Lend", content: "d" },
  ],
});

test("POST /api/rich/outline: the plan with layout ids, the version and the snapshot; recorded as an outline call", async () => {
  const { h, user } = await libraryApp({
    planStory: (payload: any) => rd.planStory(payload, new AbortController().signal, { runText: async () => PLAN_JSON }),
  });
  try {
    const r = await h.request("POST", "/api/rich/outline", { cookie: user, body: { story: "A story long enough", slideCount: 4, style: { templateId: "t-lib" } } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.templateVersion, 1);
    assert.deepEqual(r.json.slides.map((s: any) => s.layout), ["Lcover", "Ltext", "Ldivider", "Lend"]);
    assert.equal(r.json.slides[1].brief, "b");
    assert.equal(r.json.layouts.length, LIB.length);
    assert.equal(r.json.layouts[0].arrangement, undefined, "the arrangement stays on the server");
    const calls = (h.store as any).db.prepare("SELECT kind, outcome FROM activity_calls").all().map((c: any) => ({ ...c }));
    assert.deepEqual(calls, [{ kind: "outline", outcome: "succeeded" }]);
    // Without a library: generic layout names.
    const g = await h.request("POST", "/api/rich/outline", { cookie: user, body: { story: "A story long enough", slideCount: 4, style: { templateId: "executive" } } });
    assert.equal(g.status, 200, g.text);
    assert.equal(g.json.layouts, undefined);
    assert.ok(g.json.slides.every((s: any) => typeof s.layout === "string" && !s.layout.startsWith("L")));
  } finally {
    await h.close();
  }
});

test("generateRichStream with a reviewed plan: no plan call; a person's pick is kept, the rest follows the role rules", async () => {
  const asked: string[] = [];
  const runText = async (p: string) => {
    asked.push(/Outline a/.test(p) ? "plan" : "slide");
    return "<h1 data-reveal>One</h1><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID h1{animation:IPXID-g 9s infinite}</style>";
  };
  const events: any[] = [];
  const plan = {
    title: "Reviewed",
    templateVersion: 1,
    slides: [
      { title: "Start", chapter: "INTRO", brief: "a", layout: "Ltext", layoutBy: "person" },
      { title: "Why", chapter: "INTRO", brief: "b", layout: null, layoutBy: "ai" },
      { title: "End", chapter: "INTRO", brief: "c", layout: "Lend", layoutBy: "ai" },
    ],
  };
  await rd.generateRichStream({ story: "x", plan, style: { layouts: LIB } }, (e: any) => events.push(e), new AbortController().signal, { runText });
  assert.ok(!asked.includes("plan"), "the plan call is skipped");
  assert.ok(asked.length >= 3 && asked.every((a) => a === "slide"), "only slide calls");
  const p = events.find((e) => e.type === "plan");
  assert.equal(p.title, "Reviewed");
  assert.deepEqual(p.slides.map((s: any) => [s.layoutId, s.layoutBy]), [["Ltext", "person"], ["Ltwo", "ai"], ["Lend", "ai"]]);
  assert.equal(p.layouts.length, LIB.length);
});

test("POST /api/rich/generate with a plan: checked (400 invalid_plan) and generated in the plan's template version", async () => {
  const seen: any[] = [];
  const { h, store, user } = await libraryApp({
    generateRichStream: async (payload: any, emit: (e: any) => void) => {
      seen.push({ version: payload.style.templateVersion, ids: (payload.style.layouts || []).map((l: any) => l.id) });
      emit({ type: "done" });
    },
  });
  try {
    const slide = (layout: string | null) => ({ title: "A", chapter: "", brief: "a", layout, layoutBy: "person" });
    const bad = async (plan: unknown) => (await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "s", plan, style: { templateId: "t-lib" } } })).json?.error;
    assert.equal(await bad({ title: "D", templateVersion: 1, slides: [] }), "invalid_plan");
    assert.equal(await bad({ title: "D", templateVersion: 1, slides: Array.from({ length: 31 }, () => slide("Ltext")) }), "invalid_plan");
    assert.equal(await bad({ title: "D", templateVersion: 1, slides: [slide("Lnope")] }), "invalid_plan");
    assert.equal(await bad({ title: "D", templateVersion: 1, slides: [slide("title")] }), "invalid_plan", "a generic name is not a library layout");
    assert.equal(seen.length, 0);
    // Version 2 is published with one layout less; the plan made with version 1 stays in version 1.
    const v1 = store.templates.version("t-lib", 1);
    store.templates.saveDraft("t-lib", { baseRevision: 0, look: v1.look, guide: "", analysis: { sourceKind: "pptx", guessed: [], candidates: { previews: [], logos: [] }, notes: [], slideCount: 2 }, sourceSha: "s", layouts: { source: null, built: null, entries: LIB.filter((l) => l.id !== "Ltime") }, layoutsStatus: "ready", by: "u", at: "2026-11-23T00:00:02Z" });
    store.templates.publish("t-lib", { baseRevision: 1, by: "u", at: "2026-11-23T00:00:03Z" });
    assert.equal(store.templates.latestVersion("t-lib").version, 2);
    const ok = await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "s", plan: { title: "D", templateVersion: 1, slides: [slide("Ltime")] }, style: { templateId: "t-lib" } } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(seen[0].version, 1);
    assert.ok(seen[0].ids.includes("Ltime"));
    // Without a library: generic names only.
    const generic = await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "s", plan: { title: "D", slides: [slide("timeline")] }, style: { templateId: "executive" } } });
    assert.equal(generic.status, 200, generic.text);
    assert.equal(await (async () => (await h.request("POST", "/api/rich/generate", { cookie: user, body: { story: "s", plan: { title: "D", slides: [slide("Ltext")] }, style: { templateId: "executive" } } })).json?.error)(), "invalid_plan");
  } finally {
    await h.close();
  }
});

// --- US4: Change layout (T033) ---

const SLIDE_HTML = `<h1 data-reveal>Pilot to rollout</h1><ul><li>Q1 pilot with two teams</li><li>Q3 all 12 teams</li></ul>`;
const RELAID = `<h1 data-reveal>Pilot to rollout</h1><div>Q1 pilot · Q3 all teams</div><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID h1{animation:IPXID-g 9s infinite}</style><!-- CHANGED: "Q1 pilot with two teams" shortened to "Q1 pilot"; "Q3 all 12 teams" shortened to "Q3 all teams" -->`;

test("generateOneSlide with relayout: the current slide as content, the target layout and its picture; what was shortened becomes review notes", async () => {
  const prompts: string[] = [];
  const images: any[] = [];
  const runText = async (p: string, opts: any = {}) => {
    prompts.push(p);
    images.push(...(opts.images || []));
    return RELAID;
  };
  const payload: any = { deckTitle: "D", outline: ["Pilot to rollout"], index: 0, slide: { title: "Pilot to rollout", brief: "" }, figures: [], relayout: { layoutId: "Ltime", html: SLIDE_HTML }, style: { layouts: LIB } };
  Object.defineProperty(payload, "layoutPicture", { value: (sha: string) => ({ mediaType: "image/jpeg", data: Buffer.from(`plain:${sha.slice(0, 4)}`).toString("base64") }) });
  const r = await rd.generateOneSlide(payload, new AbortController().signal, { runText });
  const p = prompts[0];
  assert.ok(p.includes("Q1 pilot with two teams"), "the current slide is the content");
  assert.match(p, /TEMPLATE LAYOUT/);
  assert.ok(p.includes("Timeline – 4 phases"));
  assert.match(p, /keep every text/i);
  assert.match(p, /CHANGED:/);
  assert.equal(Buffer.from(images.at(-1).data, "base64").toString(), "plain:aaaa");
  assert.doesNotMatch(r.html, /CHANGED:/, "the note is not left in the slide");
  assert.ok(r.review.some((n: string) => /shortened to "Q1 pilot"/.test(n)), JSON.stringify(r.review));
  // A generic layout (no library).
  prompts.length = 0;
  await rd.generateOneSlide({ ...payload, style: {}, relayout: { layoutId: "timeline", html: SLIDE_HTML } }, new AbortController().signal, { runText });
  assert.match(prompts[0], /Suggested layout: timeline/);
});

test("POST /api/rich/slide with relayout: checked (400) and recorded as layout_changed with ids only", async () => {
  const { h, store, user } = await libraryApp({
    generateOneSlide: async (payload: any) => ({ html: "<h1>x</h1>", review: [], specs: [], seen: payload.relayout.layoutId }),
  });
  try {
    const body = (relayout: unknown, templateId = "t-lib") => ({ deckTitle: "Secret deck", outline: ["A"], index: 0, slide: { title: "A", brief: "" }, figures: [], relayout, style: { templateId, ...(templateId === "t-lib" ? { templateVersion: 1 } : {}) } });
    const call = (relayout: unknown, templateId?: string) => h.request("POST", "/api/rich/slide", { cookie: user, body: body(relayout, templateId) });
    assert.equal((await call({ layoutId: "Lnope", html: SLIDE_HTML })).status, 400);
    assert.equal((await call({ layoutId: "Ltime", html: "x".repeat(200001) })).status, 400);
    assert.equal((await call({ layoutId: "Ltime", html: "" })).status, 400);
    assert.equal((await call({ layoutId: "Ltime", html: SLIDE_HTML, from: "Ltext" })).status, 200);
    const rows = store.db.prepare("SELECT type, deck_id, detail FROM usage_events WHERE type = 'layout_changed'").all().map((r: any) => ({ ...r }));
    assert.equal(rows.length, 1);
    assert.deepEqual(JSON.parse(rows[0].detail), { templateId: "t-lib", from: "Ltext", to: "Ltime" });
    assert.doesNotMatch(JSON.stringify(rows), /Secret|Pilot/);
    // A template without a library: a generic name is accepted, a library id is not.
    assert.equal((await call({ layoutId: "timeline", html: SLIDE_HTML }, "executive")).status, 200);
    assert.equal((await call({ layoutId: "Ltime", html: SLIDE_HTML }, "executive")).status, 400);
  } finally {
    await h.close();
  }
});

test("slide prompt: timelines keep each milestone's date and text together, every date on one side", () => {
  const p = rd.buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- Q1 pilot\n- Q3 rollout", layout: "timeline" }, style: "STYLE", guide: "", extra: "", figures: [] });
  assert.match(p, /its date and its text TOGETHER/);
  assert.match(p, /Every date on the same side of the line/);
  assert.match(p, /never alternate dates and texts/);
});

// --- Blind review fix A: layouts built around a photo are not picked by the AI for story slides ---

test("photo layouts: never the AI's pick for a slide without pictures; still a person's choice", () => {
  const PHOTO = LAYOUT("Lphoto", "Section divider with photo", ["chapter"], { areas: [{ kind: "picture", x: 0, y: 0, w: 100, h: 100 }, { kind: "text", x: 42, y: 68, w: 53, h: 24 }] });
  const HALF = LAYOUT("Lhalf", "Content with photo", ["text"], { areas: [{ kind: "title", x: 5, y: 8, w: 42, h: 16 }, { kind: "picture", x: 50, y: 0, w: 50, h: 100 }] });
  const lib = [LIB[0], PHOTO, HALF, ...LIB.slice(1)];
  assert.equal(rd.photoLed(PHOTO), true);
  assert.equal(rd.photoLed(HALF), true, "half the slide is a photo");
  assert.equal(rd.photoLed(LIB[2]), false);
  // The plan prompt does not offer them.
  const prompt = rd.buildPlanPrompt("story", 4, "", rd.storyLayouts(lib));
  assert.ok(!prompt.includes("Lphoto") && !prompt.includes("Lhalf"));
  // The model picks one anyway: replaced by a layout of the same role.
  const raw = JSON.stringify({ title: "D", slides: [
    { title: "Start", chapter: "A", layout: "Lcover", content: "a" },
    { title: "Part two", chapter: "B", layout: "Lphoto", content: "b" },
    { title: "Details", chapter: "B", layout: "Lhalf", content: "c" },
    { title: "End", chapter: "B", layout: "Lend", content: "d" },
  ] });
  const plan = rd.parsePlan(raw, 4, 4000, rd.storyLayouts(lib));
  assert.deepEqual(plan.slides.map((s: any) => s.layoutId), ["Lcover", "Ldivider", "Ltext", "Lend"]);
  // A person may still choose one in the outline review (the whole library is checked).
  const reviewed = rd.checkPlan({ title: "D", slides: [{ title: "A", brief: "a", layout: "Lcover", layoutBy: "ai" }, { title: "B", chapter: "B", brief: "b", layout: "Lphoto", layoutBy: "person" }, { title: "C", brief: "c", layout: null, layoutBy: "ai" }] }, lib);
  assert.equal(reviewed.slides[1].layoutId, "Lphoto");
  assert.notEqual(reviewed.slides[2].layoutId, "Lphoto");
  assert.notEqual(reviewed.slides[2].layoutId, "Lhalf");
});

// --- Layout fix: dividers and text-less back covers only take slides that say little ---

const RICH = "Headline: Our slides work, but they do not *move*. Sub-line: Hours lost rebuilding static, text-heavy PowerPoints by hand, and slides that still look a decade old. Supporting points: They do not move. They do not stand out.";
const CTA = "Headline: Send your first request today. Big: storymotion@piterion.com. Sub-line: Attach your deck, name your template, add a short brief. Back within 24 hours, at no cost to you.";
const TITLE_AND_TEXT = [{ kind: "title", x: 5, y: 8, w: 90, h: 15 }, { kind: "text", x: 5, y: 28, w: 90, h: 60 }];
const REAL = [
  LAYOUT("Rcover", "Cover – text only", ["opening"], { areas: TITLE_AND_TEXT }),
  LAYOUT("Rdivider", "Section divider – numbered", ["chapter"], { areas: [{ kind: "text", x: 6, y: 30, w: 22, h: 43 }, { kind: "title", x: 32, y: 30, w: 61, h: 42 }] }),
  LAYOUT("Rtext", "Heading with intro and body text", ["text"], { areas: TITLE_AND_TEXT }),
  LAYOUT("Rboxes", "Three boxes with headings", ["text", "comparison"], { areas: TITLE_AND_TEXT }),
  LAYOUT("Rstatement", "Statement with text", ["statement"], { areas: TITLE_AND_TEXT }),
  LAYOUT("Rback", "Back cover – Blue", ["closing"], { areas: [{ kind: "title", x: 8, y: 40, w: 50, h: 20 }, { kind: "decoration", x: 66, y: 0, w: 34, h: 100, fill: "#0070AD" }] }),
];
const ids = (plan: any) => plan.slides.map((s: any) => s.layoutId);

test("layout fix: a slide is light when it says little more than a headline", () => {
  assert.equal(rd.lightSlide({ content: "Headline: How to *request* a deck. Sub-line: One email, five steps." }), true);
  assert.equal(rd.lightSlide({ content: "a" }), true);
  assert.equal(rd.lightSlide({ title: "Thank you" }), true, "no content: the title");
  assert.equal(rd.lightSlide({ content: RICH }), false);
  assert.equal(rd.lightSlide({ content: CTA }), false);
  assert.equal(rd.bodyRoom(REAL[1]), true, "the divider's number box is a text area");
  assert.equal(rd.bodyRoom(REAL[5]), false, "a back cover: a title and decorations");
  assert.equal(rd.bodyRoom({ id: "x", kinds: ["closing"] }), true, "no arrangement known: assume room");
});

test("layout fix: a new chapter with content of its own stays on a content layout; a bare one gets the divider", () => {
  const raw = JSON.stringify({ title: "D", slides: [
    { title: "Title", chapter: "INTRO", layout: "Rcover", content: "Headline: StoryMotion. Sub-line: Phase 1." },
    { title: "The problem", chapter: "PROBLEM", layout: "Rdivider", content: RICH },
    { title: "Offer", chapter: "OFFER", layout: "Rtext", content: RICH },
    { title: "How it works", chapter: "HOW", layout: "Rtext", content: "Headline: How it works" },
    { title: "Steps", chapter: "HOW", layout: "Rboxes", content: RICH },
    { title: "Thanks", chapter: "END", layout: "Rback", content: "Thank you" },
  ] });
  const plan = rd.parsePlan(raw, 6, 4000, REAL);
  assert.deepEqual(ids(plan), ["Rcover", "Rtext", "Rboxes", "Rdivider", "Rboxes", "Rback"]);
});

test("layout fix: a call to action with details does not go on a back cover without a text area", () => {
  const slides = (last: any) => JSON.stringify({ title: "D", slides: [
    { title: "Title", chapter: "INTRO", layout: "Rcover", content: "a" },
    { title: "Body", chapter: "INTRO", layout: "Rtext", content: RICH },
    { title: "Ask", chapter: "ASK", ...last },
  ] });
  assert.deepEqual(ids(rd.parsePlan(slides({ layout: "Rback", content: CTA }), 3, 4000, REAL)), ["Rcover", "Rtext", "Rstatement"], "the planner's back cover is replaced: a statement layout");
  assert.deepEqual(ids(rd.parsePlan(slides({ layout: "Rboxes", content: CTA }), 3, 4000, REAL)), ["Rcover", "Rtext", "Rboxes"], "a content pick stands");
  assert.deepEqual(ids(rd.parsePlan(slides({ layout: "Rtext", content: "Thank you" }), 3, 4000, REAL)), ["Rcover", "Rtext", "Rback"], "a bare closing: the back cover");
  // A closing layout with a text area takes the call to action.
  const withRoom = [...REAL, LAYOUT("Rcontact", "Contact closing", ["closing"], { areas: TITLE_AND_TEXT })];
  assert.deepEqual(ids(rd.parsePlan(slides({ layout: "Rback", content: CTA }), 3, 4000, withRoom)), ["Rcover", "Rtext", "Rcontact"]);
  // The reviewed outline follows the same rules; a person's back cover is kept.
  const reviewed = rd.checkPlan({ title: "D", slides: [{ title: "A", brief: "a", layout: "Rcover" }, { title: "B", brief: RICH, layout: "Rtext" }, { title: "C", brief: CTA, layout: "Rback", layoutBy: "ai" }] }, REAL);
  assert.equal(reviewed.slides[2].layoutId, "Rstatement");
  const kept = rd.checkPlan({ title: "D", slides: [{ title: "A", brief: "a", layout: "Rcover" }, { title: "B", brief: RICH, layout: "Rtext" }, { title: "C", brief: CTA, layout: "Rback", layoutBy: "person" }] }, REAL);
  assert.equal(kept.slides[2].layoutId, "Rback");
});

test("layout fix: the planner's divider for a content slide is replaced; a bare slide may keep it", () => {
  const raw = JSON.stringify({ title: "D", slides: [
    { title: "Title", chapter: "A", layout: "Rcover", content: "a" },
    { title: "Body", chapter: "A", layout: "Rdivider", content: RICH },
    { title: "Pause", chapter: "A", layout: "Rdivider", content: "Headline: Questions so far?" },
    { title: "End", chapter: "A", layout: "Rback", content: "Thank you" },
  ] });
  assert.deepEqual(ids(rd.parsePlan(raw, 4, 4000, REAL)), ["Rcover", "Rtext", "Rdivider", "Rback"]);
  const p = rd.buildPlanPrompt("story", 6, "", REAL);
  assert.match(p, /section divider: it shows a section title and nothing else/);
  assert.match(p, /never for a slide with content of its own/);
});

// --- Blind review fix C: full-bleed shapes stay full-bleed; the template's small pictures are laid over ---

const END = LAYOUT("Lend2", "End slide", ["closing"], {
  areas: [
    { kind: "picture", x: 96.1, y: 8.1, w: 3, h: 5.2 },
    { kind: "decoration", x: 66.8, y: 0, w: 33.2, h: 100, fill: "#0057AB" },
    { kind: "decoration", x: 73, y: 81.2, w: 2.8, h: 4.9, picture: true },
    { kind: "decoration", x: 76.4, y: 81.2, w: 2.8, h: 4.9, picture: true },
  ],
  arrangement: "Background: #FFFFFF\n- picture at x96 y8 w3 h5\nDecorations (3):\n- shape at x67 y0 w33 h100 #0057AB\n- picture at x73 y81 w3 h5\n- picture at x76 y81 w3 h5",
});

test("layout prompt: positions on the full 1600×900 slide, edge shapes full-bleed, the template's small pictures left empty", () => {
  const p = rd.buildSlidePrompt({ deckTitle: "D", outline: ["Ask"], index: 0, slide: { title: "Ask", content: "- approve" }, style: "STYLE", guide: "", extra: "", figures: [], layout: END });
  assert.match(p, /full 1600×900 slide/);
  assert.match(p, /left = x×16px, top = y×9px/);
  assert.match(p, /full bleed/i);
  assert.match(p, /small pictures[^\n]*laid over/i);
  assert.match(p, /no circles/i);
});

test("the deck's layout snapshot keeps which decorations are pictures", () => {
  const events: any[] = [];
  return rd.generateRichStream({ story: "x", plan: { title: "D", slides: [{ title: "A", brief: "a", layout: "Lend2", layoutBy: "person" }] }, style: { layouts: [END] } }, (e: any) => events.push(e), new AbortController().signal, { runText: async () => "<h1 data-reveal>A</h1><style>.ipx-IPXID.is-active h1{transition:transform 2s}@keyframes IPXID-g{to{opacity:.5}}.ipx-IPXID h1{animation:IPXID-g 9s infinite}</style>" }).then(() => {
    const snap = events.find((e) => e.type === "plan").layouts[0];
    assert.deepEqual(snap.areas.filter((a: any) => a.picture).length, 2);
    assert.equal(snap.arrangement, undefined);
  });
});
