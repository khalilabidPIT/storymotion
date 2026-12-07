import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";
import { layoutFixture, storyMotionExport } from "./helpers/template-fixtures.ts";

// 012-template-layouts, US2: building and curating a library through the routes (fake renderer,
// fake pdf.js drawing and fake AI; nothing real is rendered or asked).

/** The AI's proposal for the fixture's candidates. */
const PROPOSAL = JSON.stringify([
  { ref: "slide:1", name: "Cover – bright", purpose: "Opens the deck", kinds: ["opening"] },
  { ref: "slide:2", name: "Chart page", purpose: "One chart with a heading", kinds: ["figures"] },
  { ref: "slide:3", name: "Guidance", purpose: "", kinds: ["other"], hide: true, reason: "instructions for the template's users" },
  { ref: "slide:4", name: "Cover – dark", purpose: "Opens a dark deck", kinds: ["opening"] },
  { ref: "layout:Divider Photo (Bright theme)", name: "Divider with photo", purpose: "Starts a chapter", kinds: ["chapter"] },
]);

async function start(extra: Record<string, unknown> = {}) {
  const renderer = { available: () => true, toPdfs: async () => [Buffer.from("%PDF full"), Buffer.from("%PDF plain")] };
  // One JPEG-like page per slide of each PDF (the full ones differ from the plain ones).
  const draw = async () => [Array.from({ length: 8 }, (_, i) => Buffer.from(`full-page-${i + 1}`)), Array.from({ length: 8 }, (_, i) => Buffer.from(`plain-page-${i + 1}`))];
  const h = await startApp({}, { templatesImpl: { layouts: { auto: false, renderer, draw, runText: async () => PROPOSAL }, ...extra } });
  const admin = (await h.signInAs("dev-admin")).cookie!;
  const user = (await h.signInAs("dev-user")).cookie!;
  return { h, admin, user };
}

async function uploadPptx(s: Awaited<ReturnType<typeof start>>) {
  const up = await s.h.request("POST", "/api/admin/templates", { cookie: s.admin, rawBody: layoutFixture(), headers: { "content-type": "application/octet-stream", "x-file-name": "acme.pptx" } });
  assert.equal(up.status, 201, up.text);
  return up.json.template;
}

async function buildLibrary(s: Awaited<ReturnType<typeof start>>, t: any) {
  const b = await s.h.request("POST", `/api/admin/templates/${t.id}/draft/layouts`, { cookie: s.admin, body: { baseRevision: t.draft.revision } });
  assert.equal(b.status, 202, b.text);
  assert.equal(b.json.template.draft.layoutsStatus, "building");
  await (s.h.app as any).templates.layoutsBuild(t.id);
  const g = await s.h.request("GET", `/api/admin/templates/${t.id}`, { cookie: s.admin });
  return g.json.template;
}

test("012 build: the draft gets a library with proposals and both previews; the trail records it", async () => {
  const s = await start();
  try {
    const t = await buildLibrary(s, await uploadPptx(s));
    assert.equal(t.draft.layoutsStatus, "ready");
    const lib = t.draft.layouts;
    assert.equal(lib.entries.length, 5, "slides 1–4 (5 merged into 1) and the unused divider");
    assert.deepEqual(lib.built, { at: lib.built.at, renderer: true, ai: true, leftOut: 0 });
    const guidance = lib.entries.find((e: any) => e.name === "Guidance");
    assert.equal(guidance.visible, false);
    assert.equal(guidance.hiddenReason, "instructions for the template's users");
    for (const e of lib.entries) {
      assert.match(e.preview.fullUrl, /^\/api\/admin\/templates\/t-[^/]+\/files\/[0-9a-f]{64}$/);
      assert.match(e.preview.plainUrl, /^\/api\/admin\/templates\/t-[^/]+\/files\/[0-9a-f]{64}$/);
      assert.equal(e.ref, undefined, "internal reference not shown");
    }
    const full = await s.h.request("GET", lib.entries[0].preview.fullUrl, { cookie: s.admin });
    assert.equal(full.status, 200);
    const events = (s.h.store as any).db.prepare("SELECT action, outcome, detail FROM template_events WHERE template_id = ? ORDER BY id").all(t.id).map((r: any) => ({ ...r }));
    const builds = events.filter((e: any) => e.action === "layouts_build");
    assert.equal(builds.length, 2, "started, then built");
    assert.match(builds[1].detail, /"entries":5/);
    assert.doesNotMatch(JSON.stringify(events), /Please note|SAMPLE-SECRET/, "no example text in the trail");
  } finally {
    await s.h.close();
  }
});

test("012 curate: rename, hide and reorder through the draft; invalid edits and stale revisions are refused", async () => {
  const s = await start();
  try {
    const t = await buildLibrary(s, await uploadPptx(s));
    const entries = t.draft.layouts.entries;
    const edits = [...entries].reverse().map((e: any) => ({ id: e.id, name: e.name === "Chart page" ? "Chart – one" : e.name, purpose: e.purpose, kinds: e.kinds, visible: e.name === "Cover – dark" ? false : e.visible }));
    const ok = await s.h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: s.admin, body: { baseRevision: t.draft.revision, look: t.draft, layouts: edits } });
    assert.equal(ok.status, 200, ok.text);
    const lib = ok.json.template.draft.layouts;
    assert.deepEqual(lib.entries.map((e: any) => e.id), edits.map((e: any) => e.id), "the admin's order");
    assert.ok(lib.entries.some((e: any) => e.name === "Chart – one"));
    assert.equal(lib.entries.find((e: any) => e.name === "Cover – dark").visible, false);
    const dup = edits.map((e: any, i: number) => (i === 1 ? { ...e, name: edits[0].name } : e));
    const bad = await s.h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: s.admin, body: { baseRevision: ok.json.template.draft.revision, look: ok.json.template.draft, layouts: dup } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, "invalid_layouts");
    assert.equal(bad.json.field, "name");
    const stale = await s.h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: s.admin, body: { baseRevision: t.draft.revision, look: t.draft, layouts: edits } });
    assert.equal(stale.status, 409);
    const events = (s.h.store as any).db.prepare("SELECT action FROM template_events WHERE template_id = ? AND action = 'layouts_edit'").all(t.id);
    assert.equal(events.length, 1);
  } finally {
    await s.h.close();
  }
});

test("012 publish: warned without an opening; then users see visible layouts only, reduced; plain previews only", async () => {
  const s = await start();
  try {
    const t = await buildLibrary(s, await uploadPptx(s));
    // Hide both covers: no opening left.
    const edits = t.draft.layouts.entries.map((e: any) => ({ id: e.id, name: e.name, purpose: e.purpose, kinds: e.kinds, visible: e.kinds.includes("opening") ? false : e.visible }));
    const saved = await s.h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: s.admin, body: { baseRevision: t.draft.revision, look: t.draft, layouts: edits } });
    const rev = saved.json.template.draft.revision;
    const warned = await s.h.request("POST", `/api/admin/templates/${t.id}/publish`, { cookie: s.admin, body: { baseRevision: rev } });
    assert.equal(warned.status, 409);
    assert.equal(warned.json.error, "layouts_incomplete");
    assert.deepEqual(warned.json.missing, ["opening"]);
    const published = await s.h.request("POST", `/api/admin/templates/${t.id}/publish`, { cookie: s.admin, body: { baseRevision: rev, confirmLayouts: true } });
    assert.equal(published.status, 200, published.text);
    const v = published.json.template.publishedVersion;
    const pub = await s.h.request("GET", `/api/templates/${t.id}/versions/${v}`, { cookie: s.user });
    assert.equal(pub.status, 200);
    const layouts = pub.json.template ? pub.json.template.layouts : pub.json.layouts;
    assert.deepEqual(layouts.map((l: any) => l.name), ["Chart page", "Divider with photo"], "visible entries only, in order");
    for (const l of layouts) {
      assert.deepEqual(Object.keys(l).sort(), ["areas", "id", "kinds", "name", "preview", "purpose", ...(l.theme ? ["theme"] : [])].sort());
      assert.match(l.preview, /^\/api\/templates\/t-[^/]+\/files\/[0-9a-f]{64}$/);
    }
    const plainPic = await s.h.request("GET", layouts[0].preview, { cookie: s.user });
    assert.equal(plainPic.status, 200);
    const fullSha = t.draft.layouts.entries.find((e: any) => e.name === "Chart page").preview.fullUrl.split("/").pop();
    const fullPic = await s.h.request("GET", `/api/templates/${t.id}/files/${fullSha}`, { cookie: s.user });
    assert.equal(fullPic.status, 404, "full previews are for admins only");
    assert.doesNotMatch(JSON.stringify(pub.json), /arrangement|hiddenReason|"from"|Please note|SAMPLE/, "nothing of the example reaches users");
  } finally {
    await s.h.close();
  }
});

test("012 an HTML template has no library", async () => {
  const s = await start();
  try {
    const up = await s.h.request("POST", "/api/admin/templates", { cookie: s.admin, rawBody: Buffer.from(storyMotionExport()), headers: { "content-type": "application/octet-stream", "x-file-name": "deck.html" } });
    assert.equal(up.status, 201, up.text);
    const b = await s.h.request("POST", `/api/admin/templates/${up.json.template.id}/draft/layouts`, { cookie: s.admin, body: { baseRevision: up.json.template.draft.revision } });
    assert.equal(b.status, 400);
    assert.equal(b.json.error, "not_pptx");
  } finally {
    await s.h.close();
  }
});

test("012 SC-006: every library-changing call as a regular user is refused, recorded, and changes nothing", async () => {
  const s = await start();
  try {
    const t = await buildLibrary(s, await uploadPptx(s));
    const before = JSON.stringify((await s.h.request("GET", `/api/admin/templates/${t.id}`, { cookie: s.admin })).json.template.draft.layouts);
    const edits = t.draft.layouts.entries.map((e: any) => ({ id: e.id, name: `${e.name} x`, kinds: e.kinds, visible: true }));
    const calls = [
      ["POST", `/api/admin/templates/${t.id}/draft/layouts`, { baseRevision: t.draft.revision }],
      ["PUT", `/api/admin/templates/${t.id}/draft`, { baseRevision: t.draft.revision, look: t.draft, layouts: edits }],
      ["POST", `/api/admin/templates/${t.id}/publish`, { baseRevision: t.draft.revision, confirmLayouts: true }],
      ["POST", `/api/admin/templates/${t.id}/draft/sample`, { layoutId: t.draft.layouts.entries[0].id }],
    ] as const;
    const deniedBefore = (s.h.store as any).db.prepare("SELECT count(*) AS n FROM access_events WHERE type = 'access_denied'").get().n;
    for (const [method, path, body] of calls) {
      const r = await s.h.request(method, path, { cookie: s.user, body });
      assert.equal(r.status, 403, `${method} ${path}`);
    }
    const deniedAfter = (s.h.store as any).db.prepare("SELECT count(*) AS n FROM access_events WHERE type = 'access_denied'").get().n;
    assert.equal(deniedAfter - deniedBefore, calls.length, "each refusal recorded");
    const after = JSON.stringify((await s.h.request("GET", `/api/admin/templates/${t.id}`, { cookie: s.admin })).json.template.draft.layouts);
    assert.equal(after, before, "the library is unchanged");
  } finally {
    await s.h.close();
  }
});

test("012 admin sample 'Try this layout with AI': one slide in that layout (hidden ones too); unknown id refused", async () => {
  const seen: any[] = [];
  const renderer = { available: () => true, toPdfs: async () => [Buffer.from("%PDF full"), Buffer.from("%PDF plain")] };
  const draw = async () => [Array.from({ length: 8 }, (_, i) => Buffer.from(`full-page-${i + 1}`)), Array.from({ length: 8 }, (_, i) => Buffer.from(`plain-page-${i + 1}`))];
  const h = await startApp({}, {
    templatesImpl: { layouts: { auto: false, renderer, draw, runText: async () => PROPOSAL } },
    aiImpl: {
      generateRichStream: async (payload: any, emit: (e: any) => void) => {
        seen.push({ layouts: payload.style.layouts, count: payload.slideCount, picture: typeof payload.layoutPicture === "function" ? payload.layoutPicture(payload.style.layouts?.[0]?.preview?.plain) : null });
        emit({ type: "done" });
      },
    },
  });
  try {
    const s = { h, admin: (await h.signInAs("dev-admin")).cookie!, user: "" };
    const t = await buildLibrary(s as any, await uploadPptx(s as any));
    const hidden = t.draft.layouts.entries.find((e: any) => !e.visible);
    const r = await h.request("POST", `/api/admin/templates/${t.id}/draft/sample`, { cookie: s.admin, body: { guide: "", layoutId: hidden.id } });
    assert.equal(r.status, 200, r.text);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].count, 1, "one sample slide");
    assert.deepEqual(seen[0].layouts.map((l: any) => l.id), [hidden.id]);
    assert.equal(typeof seen[0].layouts[0].arrangement, "string");
    assert.ok(seen[0].picture && seen[0].picture.data, "the plain preview of the draft is readable");
    const bad = await h.request("POST", `/api/admin/templates/${t.id}/draft/sample`, { cookie: s.admin, body: { guide: "", layoutId: "nope" } });
    assert.equal(bad.status, 404);
    // Without a layoutId: the 3-slide sample, unchanged.
    await h.request("POST", `/api/admin/templates/${t.id}/draft/sample`, { cookie: s.admin, body: { guide: "" } });
    assert.equal(seen.at(-1).count, 3);
    assert.equal(seen.at(-1).layouts, undefined);
  } finally {
    await h.close();
  }
});

test("012 FR-017 privacy: the example text never reaches users, logs or generated slide prompts", async () => {
  const { createRequire } = await import("node:module");
  const rd = createRequire(import.meta.url)("../../../server/rich-deck.cjs");
  const log = createRequire(import.meta.url)("../../../server/log.cjs");
  const MARKER = /SAMPLE-SECRET|Please note|How to use this template|Market review/;
  const lines: string[] = [];
  const keep = { log: console.log, warn: console.warn, error: console.error };
  const seen: any[] = [];
  const renderer = { available: () => true, toPdfs: async () => [Buffer.from("%PDF full"), Buffer.from("%PDF plain")] };
  const draw = async () => [Array.from({ length: 8 }, (_, i) => Buffer.from(`full-page-${i + 1}`)), Array.from({ length: 8 }, (_, i) => Buffer.from(`plain-page-${i + 1}`))];
  const h = await startApp({}, {
    templatesImpl: { layouts: { auto: false, renderer, draw, runText: async () => PROPOSAL } },
    aiImpl: {
      generateRichStream: async (payload: any, emit: (e: any) => void) => {
        seen.push(payload);
        emit({ type: "done" });
      },
    },
  });
  log.setSilent(false);
  console.log = console.warn = console.error = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    const s = { h, admin: (await h.signInAs("dev-admin")).cookie!, user: (await h.signInAs("dev-user")).cookie! };
    const t = await buildLibrary(s as any, await uploadPptx(s as any));
    const pub = await h.request("POST", `/api/admin/templates/${t.id}/publish`, { cookie: s.admin, body: { baseRevision: t.draft.revision, confirmLayouts: true } });
    assert.equal(pub.status, 200, pub.text);
    // What a user can read.
    const list = await h.request("GET", "/api/templates", { cookie: s.user });
    const version = await h.request("GET", `/api/templates/${t.id}/versions/1`, { cookie: s.user });
    assert.equal(version.status, 200);
    assert.ok(version.json.template?.layouts?.length || version.json.layouts?.length, "the version carries its layouts");
    for (const r of [list, version]) assert.doesNotMatch(r.text, MARKER);
    // The full previews (the example slides as drawn) are the admin's only.
    const full = t.draft.layouts.entries[0].preview.fullUrl;
    assert.equal((await h.request("GET", full, { cookie: s.user })).status, 403);
    assert.equal((await h.request("GET", full.replace("/api/admin/templates/", "/api/templates/"), { cookie: s.user })).status, 404);
    // What generation sends to the AI for a user's slides.
    const gen = await h.request("POST", "/api/rich/generate", { cookie: s.user, body: { story: "A story about a market", slideCount: 4, style: { templateId: t.id } } });
    assert.equal(gen.status, 200);
    const library = seen[0].style.layouts;
    assert.ok(library.length >= 3);
    assert.doesNotMatch(rd.buildPlanPrompt("A story about a market", 4, "", library), MARKER);
    for (const layout of library) {
      const p = rd.buildSlidePrompt({ deckTitle: "D", outline: ["A"], index: 0, slide: { title: "A", content: "- x", layout: layout.name }, style: "STYLE", guide: "", extra: "", figures: [], layout });
      assert.doesNotMatch(p, MARKER, layout.name);
    }
  } finally {
    console.log = keep.log;
    console.warn = keep.warn;
    console.error = keep.error;
    log.setSilent(true);
    await h.close();
  }
  assert.ok(lines.length > 0, "the server logged");
  assert.doesNotMatch(lines.join("\n"), MARKER, "no log line holds the example text");
});
