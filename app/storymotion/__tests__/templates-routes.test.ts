import assert from "node:assert/strict";
import test from "node:test";
import { startApp, type Harness } from "./helpers/auth-harness.ts";
import { makePptx, tinyPng, tinyJpeg, storyMotionExport, EXPORT_DECK } from "./helpers/template-fixtures.ts";

const GUIDE = "# Look\nDeep navy, thin accent bar on the left of every title slide. GUIDE-MARKER-77";

/** Start the app with a stubbed AI (guide + sample stream) and a stubbed slide capture. */
async function start(extra: Record<string, unknown> = {}) {
  const generated: any[] = [];
  const h = await startApp(
    {},
    {
      templatesImpl: {
        ai: { draftGuide: async () => ({ guide: GUIDE, context: "executive" }) },
        browser: { get: async () => ({}), release() {} },
        capture: async () => [tinyPng("#aa0000"), tinyPng("#00aa00")],
        ...(extra.templatesImpl as object),
      },
      aiImpl: {
        generateRichStream: async (payload: any, emit: (e: any) => void) => {
          generated.push(payload);
          emit({ type: "plan", title: "Sample", slides: [1, 2, 3].map((i) => ({ id: `s${i}`, title: `S${i}` })) });
          for (const i of [1, 2, 3]) emit({ type: "slide", id: `s${i}`, html: `<h2 class="h2">S${i}</h2>` });
          emit({ type: "done" });
        },
      },
    },
  );
  const admin = (await h.signInAs("dev-admin")).cookie!;
  const user = (await h.signInAs("dev-user")).cookie!;
  return { h, admin, user, generated };
}

const upload = (h: Harness, cookie: string, file: Buffer, name = "acme.pptx") =>
  h.request("POST", "/api/admin/templates", { cookie, rawBody: file, headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name) } });

const lookOf = (d: any) => ({ name: d.name, description: d.description, context: d.context, palette: d.palette, fonts: d.fonts, logo: d.logo, previews: d.previews });
const ACME = () => makePptx({ title: "Acme", majorFont: "Arial", minorFont: "Inter", masterPicture: tinyPng(), thumbnail: tinyJpeg() });

/** Upload + guide + publish; returns the published AdminTemplate. */
async function published(h: Harness, admin: string) {
  const up = await upload(h, admin, ACME());
  assert.equal(up.status, 201, up.text);
  const id = up.json.template.id;
  const g = await h.request("POST", `/api/admin/templates/${id}/draft/guide`, { cookie: admin, body: { baseRevision: 1 } });
  assert.equal(g.status, 200, g.text);
  const p = await h.request("POST", `/api/admin/templates/${id}/publish`, { cookie: admin, body: { baseRevision: g.json.template.draft.revision } });
  assert.equal(p.status, 200, p.text);
  return p.json.template;
}

// ---------------------------------------------------------------- part 1: US1 contract (T022)

test("upload → draft → guide → publish over HTTP; users see it only once published", async () => {
  const { h, admin, user } = await start();
  try {
    const up = await upload(h, admin, ACME());
    assert.equal(up.status, 201, up.text);
    const t = up.json.template;
    assert.equal(t.status, "draft");
    assert.equal(t.draft.name, "Acme");
    assert.equal(t.source.fileName, "acme.pptx");

    const listed = await h.request("GET", "/api/admin/templates", { cookie: admin });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.uploaded.map((x: any) => x.id), [t.id]);
    assert.equal(listed.json.builtin.length, 5);
    assert.equal((await h.request("GET", `/api/admin/templates/${t.id}`, { cookie: admin })).json.template.id, t.id);
    assert.equal((await h.request("GET", "/api/admin/templates/t-nope", { cookie: admin })).status, 404);

    // Admin-only pictures of a draft.
    const pic = await h.request("GET", t.draft.urls[t.draft.previews[0]], { cookie: admin });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers["content-type"], "image/jpeg");

    const before = await h.request("GET", "/api/templates", { cookie: user });
    assert.ok(!before.json.templates.some((x: any) => x.id === t.id), "a draft is invisible to users");
    assert.equal((await h.request("GET", `/api/templates/${t.id}/files/${t.draft.previews[0]}`, { cookie: user })).status, 404, "draft pictures are not public");

    const saved = await h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 1, look: { ...lookOf(t.draft), name: "Acme Bright" }, guide: "" } });
    assert.equal(saved.status, 200, saved.text);
    const stale = await h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 1, look: lookOf(t.draft), guide: "" } });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error, "conflict");
    assert.equal(stale.json.latest.draft.name, "Acme Bright", "the latest version comes with the refusal");
    const badName = await h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 2, look: { ...lookOf(t.draft), name: "Neutral" }, guide: "" } });
    assert.deepEqual([badName.status, badName.json.error], [409, "name_taken"]);
    const badPalette = await h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 2, look: { ...lookOf(t.draft), palette: { bg: "x" } }, guide: "" } });
    assert.deepEqual([badPalette.status, badPalette.json.error], [400, "invalid_palette"]);

    const g = await h.request("POST", `/api/admin/templates/${t.id}/draft/guide`, { cookie: admin, body: { baseRevision: 2 } });
    assert.equal(g.status, 200, g.text);
    assert.equal(g.json.template.draft.guideStatus, "ready");
    const pub = await h.request("POST", `/api/admin/templates/${t.id}/publish`, { cookie: admin, body: { baseRevision: 3 } });
    assert.equal(pub.status, 200, pub.text);

    const after = await h.request("GET", "/api/templates", { cookie: user });
    const mine = after.json.templates.at(-1);
    assert.deepEqual([mine.id, mine.name, mine.version, mine.builtin], [t.id, "Acme Bright", 1, false]);
    assert.equal(after.json.templates.slice(0, 5).every((x: any) => x.builtin), true, "after the built-ins");
    for (const key of ["guide", "draft", "source", "analysis"]) assert.ok(!after.text.includes(`"${key}"`), `no ${key} in the public list`);
    assert.ok(!after.text.includes("GUIDE-MARKER-77"));

    const logo = await h.request("GET", mine.logo.url, { cookie: user });
    assert.equal(logo.status, 200);
    assert.match(String(logo.headers["cache-control"]), /max-age=31536000/);
    assert.equal(logo.headers["x-content-type-options"], "nosniff");
    const sourceSha = h.store.templates.sourceFile(t.id).sha256;
    assert.equal((await h.request("GET", `/api/templates/${t.id}/files/${sourceSha}`, { cookie: user })).status, 404, "the source is never public");
    const version = await h.request("GET", `/api/templates/${t.id}/versions/1`, { cookie: user });
    assert.equal(version.json.template.name, "Acme Bright");
  } finally {
    await h.close();
  }
});

test("discard, pictures and sample previews over HTTP", async () => {
  const { h, admin } = await start();
  try {
    const t = await published(h, admin);
    const draft = await h.request("PUT", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 0, look: { ...lookOf(t.published), name: "Changed" }, guide: "" } });
    assert.equal(draft.status, 200, draft.text);
    const del = await h.request("DELETE", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 1 } });
    assert.equal(del.status, 200, del.text);
    assert.equal(del.json.template.draft, null);
    assert.equal((await h.request("DELETE", `/api/admin/templates/${t.id}/draft`, { cookie: admin, body: { baseRevision: 1 } })).json.error, "no_draft");

    const pic = (bytes: Buffer, role: string) =>
      h.request("POST", `/api/admin/templates/${t.id}/draft/pictures`, { cookie: admin, rawBody: bytes, headers: { "content-type": "image/png", "x-picture-role": role } });
    const ok = await pic(tinyPng("#010203"), "preview");
    assert.equal(ok.status, 201, ok.text);
    assert.match(ok.json.url, new RegExp(`/api/admin/templates/${t.id}/files/[0-9a-f]{64}$`));
    assert.deepEqual([(await pic(Buffer.from("<svg/>".padEnd(40, " ")), "preview")).json.error], ["invalid_picture"]);
    const big = await pic(Buffer.concat([tinyPng(), Buffer.alloc(6 * 1024 * 1024)]), "preview");
    assert.deepEqual([big.status, big.json.error], [413, "too_large"]);
    const bigLogo = await pic(Buffer.concat([tinyPng(), Buffer.alloc(600 * 1024)]), "logo");
    assert.deepEqual([bigLogo.status, bigLogo.json.error], [400 + 13, "too_large"]);

    const shots = await h.request("POST", `/api/admin/templates/${t.id}/draft/sample-previews`, { cookie: admin, body: { html: '<html><script id="ipx-data">{}</script></html>' } });
    assert.equal(shots.status, 201, shots.text);
    assert.equal(shots.json.previews.length, 2);
    const notDeck = await h.request("POST", `/api/admin/templates/${t.id}/draft/sample-previews`, { cookie: admin, body: { html: "<p>hi</p>" } });
    assert.deepEqual([notDeck.status, notDeck.json.error], [400, "invalid_html"]);
  } finally {
    await h.close();
  }
});

test("Try it with AI streams 3 slides in the draft's look and guide, records the call, saves no deck", async () => {
  const { h, admin, generated } = await start();
  try {
    const up = await upload(h, admin, ACME());
    const id = up.json.template.id;
    await h.request("POST", `/api/admin/templates/${id}/draft/guide`, { cookie: admin, body: { baseRevision: 1 } });
    const r = await h.request("POST", `/api/admin/templates/${id}/draft/sample`, { cookie: admin, body: { guide: "COMPONENTS" } });
    assert.equal(r.status, 200);
    const events = r.text.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(events.filter((e) => e.type === "slide").length, 3);
    assert.equal(generated[0].slideCount, 3);
    assert.equal(generated[0].style.guide, GUIDE, "the draft guide, from the server");
    assert.equal(generated[0].style.palette.bg, up.json.template.draft.palette.bg);
    assert.equal(generated[0].guide, "COMPONENTS");
    assert.equal(h.store.db.prepare("SELECT count(*) AS n FROM decks").get().n, 0, "nothing saved");
    const calls = h.store.db.prepare("SELECT kind, outcome FROM activity_calls WHERE kind = 'template_sample'").all();
    assert.deepEqual(calls.map((c: any) => c.outcome), ["succeeded"]);
    assert.equal((await h.request("POST", "/api/admin/templates/t-none/draft/sample", { cookie: admin, body: {} })).status, 404);
  } finally {
    await h.close();
  }
});

test("upload limits and bad files: 413 above 50 MB, unsupported type, nothing created", async () => {
  const { h, admin } = await start();
  try {
    const huge = await upload(h, admin, Buffer.alloc(50 * 1024 * 1024 + 10, 1));
    assert.deepEqual([huge.status, huge.json.error], [413, "too_large"]);
    const docx = await upload(h, admin, Buffer.from("PK\u0003\u0004word"), "notes.docx");
    assert.deepEqual([docx.status, docx.json.error], [400, "unsupported_type"]);
    assert.ok(docx.json.message);
    assert.equal(h.store.templates.listUploaded().length, 0);
  } finally {
    await h.close();
  }
});

test("a regular user is refused every template change, and each attempt is recorded (SC-003)", async () => {
  const { h, admin, user } = await start();
  try {
    const t = await published(h, admin);
    const attempts: Array<[string, string, any?]> = [
      ["GET", "/api/admin/templates"],
      ["POST", "/api/admin/templates", { raw: ACME() }],
      ["GET", `/api/admin/templates/${t.id}`],
      ["PUT", `/api/admin/templates/${t.id}/draft`, { baseRevision: 0, look: lookOf(t.published), guide: "" }],
      ["POST", `/api/admin/templates/${t.id}/draft/guide`, { baseRevision: 1 }],
      ["POST", `/api/admin/templates/${t.id}/draft/sample`, {}],
      ["POST", `/api/admin/templates/${t.id}/draft/pictures`, { raw: tinyPng() }],
      ["POST", `/api/admin/templates/${t.id}/draft/sample-previews`, { html: "x" }],
      ["POST", `/api/admin/templates/${t.id}/draft/source`, { raw: ACME() }],
      ["POST", `/api/admin/templates/${t.id}/publish`, { baseRevision: 1 }],
      ["DELETE", `/api/admin/templates/${t.id}/draft`, { baseRevision: 1 }],
      ["POST", `/api/admin/templates/${t.id}/unpublish`, {}],
      ["POST", `/api/admin/templates/${t.id}/republish`, {}],
      ["GET", `/api/admin/templates/${t.id}/source`],
      ["POST", "/api/admin/templates/builtin/executive/visibility", { hidden: true }],
    ];
    for (const [method, path, body] of attempts) {
      const opts: any = { cookie: user };
      if (body && body.raw) Object.assign(opts, { rawBody: body.raw, headers: { "content-type": "application/octet-stream" } });
      else if (body) opts.body = body;
      const r = await h.request(method, path, opts);
      assert.deepEqual([r.status, r.json.error], [403, "forbidden"], `${method} ${path}`);
      const e = h.store.events.listRecent(1)[0];
      assert.deepEqual([e.type, e.reason], ["access_denied", "forbidden"], `${method} ${path} recorded`);
    }
    assert.equal(h.store.templates.get(t.id).publishedVersion, 1, "nothing changed");
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- part 2: HTML uploads (T045)

test("an HTML upload: a StoryMotion export takes the deck's exact palette; a non-presentation is refused", async () => {
  const { h, admin } = await start({ templatesImpl: { browser: null } });
  try {
    const sm = await upload(h, admin, storyMotionExport(), "roadmap.html");
    assert.equal(sm.status, 201, sm.text);
    assert.deepEqual(sm.json.template.draft.palette, EXPORT_DECK.brand!.palette);
    assert.equal(sm.json.template.draft.analysis.sourceKind, "storymotion_html");
    const page = await upload(h, admin, Buffer.from("<!doctype html><html><body><p>Our blog</p></body></html>"), "blog.html");
    assert.deepEqual([page.status, page.json.error], [400, "unreadable"], "no browser: a generic page can't be read, never a 500");
    const text = await upload(h, admin, Buffer.from("hello, not html"), "notes.html");
    assert.deepEqual([text.status, text.json.error], [400, "not_a_presentation"]);
    assert.equal(h.store.templates.listUploaded().length, 1);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- part 3: managing templates (T052)

test("unpublish / republish / built-in visibility / replace and download the source over HTTP", async () => {
  const { h, admin, user } = await start();
  try {
    const t = await published(h, admin);
    const visible = async () => (await h.request("GET", "/api/templates", { cookie: user })).json.templates.map((x: any) => x.id);
    assert.ok((await visible()).includes(t.id));
    const un = await h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: admin, body: {} });
    assert.deepEqual([un.status, un.json.template.status], [200, "unpublished"]);
    assert.ok(!(await visible()).includes(t.id), "gone from the picker");
    assert.deepEqual((await h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: admin, body: {} })).json.error, "not_published");
    const re = await h.request("POST", `/api/admin/templates/${t.id}/republish`, { cookie: admin, body: {} });
    assert.deepEqual([re.status, re.json.template.status], [200, "published"]);
    assert.ok((await visible()).includes(t.id));
    assert.equal((await h.request("POST", `/api/admin/templates/${t.id}/republish`, { cookie: admin, body: {} })).json.error, "not_unpublished");

    for (const id of ["executive", "technical", "commercial", "neutral", "capgemini-group"]) {
      const r = await h.request("POST", `/api/admin/templates/builtin/${id}/visibility`, { cookie: admin, body: { hidden: true } });
      assert.equal(r.status, 200, r.text);
    }
    assert.deepEqual(await visible(), [t.id]);
    const last = await h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: admin, body: {} });
    assert.deepEqual([last.status, last.json.error], [409, "last_template"]);
    assert.equal(last.json.message, "At least one template must always be available.");
    assert.equal((await h.request("POST", "/api/admin/templates/builtin/nope/visibility", { cookie: admin, body: { hidden: true } })).status, 404);
    const shown = await h.request("POST", "/api/admin/templates/builtin/neutral/visibility", { cookie: admin, body: { hidden: false } });
    assert.equal(shown.json.builtin.find((b: any) => b.id === "neutral").hidden, false);

    const replaced = await h.request("POST", `/api/admin/templates/${t.id}/draft/source`, {
      cookie: admin,
      rawBody: makePptx({ title: "Other", themeColors: { accent1: "E63946" } }),
      headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent("Brand 2026 — final.pptx"), "x-base-revision": "0" },
    });
    assert.equal(replaced.status, 200, replaced.text);
    assert.equal(replaced.json.template.draft.name, "Acme", "the name is kept");
    assert.equal(replaced.json.template.draft.palette.accent, "#e63946");
    const stale = await h.request("POST", `/api/admin/templates/${t.id}/draft/source`, { cookie: admin, rawBody: makePptx(), headers: { "content-type": "application/octet-stream", "x-base-revision": "0" } });
    assert.deepEqual([stale.status, stale.json.error], [409, "conflict"]);

    const src = await h.request("GET", `/api/admin/templates/${t.id}/source`, { cookie: admin });
    assert.equal(src.status, 200);
    assert.match(String(src.headers["content-disposition"]), /^attachment; filename="Brand 2026 _ final.pptx"; filename\*=UTF-8''Brand%202026%20%E2%80%94%20final\.pptx$/);
    assert.equal((await h.request("GET", `/api/admin/templates/${t.id}/source`, { cookie: user })).status, 403);
  } finally {
    await h.close();
  }
});

test("the admin trail merges person and template changes, filters by subject, pages with an opaque cursor", async () => {
  const { h, admin, user } = await start();
  try {
    const me = (await h.request("GET", "/api/auth/me", { cookie: admin })).json.user;
    const dana = (await h.request("GET", "/api/auth/me", { cookie: user })).json.user;
    await h.request("POST", `/api/admin/people/${dana.id}/status`, { cookie: admin, body: { status: "disabled", reason: "left" } });
    const t = await published(h, admin);
    await h.request("POST", `/api/admin/people/${dana.id}/status`, { cookie: admin, body: { status: "active" } });
    for (const id of ["executive", "technical", "commercial", "neutral", "capgemini-group"]) {
      await h.request("POST", `/api/admin/templates/builtin/${id}/visibility`, { cookie: admin, body: { hidden: true } });
    }
    await h.request("POST", `/api/admin/templates/${t.id}/unpublish`, { cookie: admin, body: {} }); // refused: last template

    const get = (q = "") => h.request("GET", `/api/admin/actions${q}`, { cookie: admin });
    const all = (await get()).json.actions;
    const templates = (await get("?subject=template")).json.actions;
    assert.ok(templates.length >= 9 && templates.every((a: any) => a.subject === "template"));
    assert.ok((await get("?subject=person")).json.actions.every((a: any) => a.subject === "person"));
    assert.equal(all.length, templates.length + 2);
    const refused = templates[0];
    assert.deepEqual([refused.action, refused.outcome, refused.refusal, refused.target], ["template_unpublish", "refused", "last_template", { id: t.id, name: "Acme" }]);
    assert.equal(refused.admin.id, me.id);
    assert.equal(refused.admin.displayName, "Alex Admin");
    const publish = templates.find((a: any) => a.action === "template_publish");
    assert.equal(publish.version, 1);
    assert.deepEqual((await get("?action=template_publish")).json.actions.map((a: any) => a.action), ["template_publish"]);
    assert.ok((await get(`?target=${t.id}`)).json.actions.every((a: any) => a.target.id === t.id));
    assert.ok((await get("?action=builtin_hide&target=neutral")).json.actions.length === 1);
    assert.equal((await get("?subject=nobody")).json.error, "invalid_subject");
    assert.equal((await get("?before=12")).json.error, "invalid_cursor");
    for (const a of all) assert.ok(!JSON.stringify(a).includes("GUIDE-MARKER-77"), "never the guide");

    // Paging over a mix: every entry once, newest first; ties on `at` by source then id.
    const seen: string[] = [];
    let before: string | null = null;
    for (let i = 0; i < 50; i++) {
      const page: any = (await get(`?limit=3${before ? `&before=${encodeURIComponent(before)}` : ""}`)).json;
      seen.push(...page.actions.map((a: any) => `${a.subject}-${a.id}`));
      before = page.next;
      if (!before) break;
    }
    assert.deepEqual(seen, all.map((a: any) => `${a.subject}-${a.id}`));
    assert.equal(new Set(seen).size, seen.length);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- privacy (T062)

test("the guide and the uploaded slides' text never reach the server log or the trail", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const log = require("../../../server/log.cjs");
  const lines: string[] = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  const capture = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  const { h, admin, user } = await start();
  try {
    log.setSilent(false);
    console.log = capture;
    console.warn = capture;
    console.error = capture;
    const file = makePptx({ title: "Acme", slides: [["SLIDE-SECRET-91 title", "SLIDE-SECRET-91 body"], ["Second", "More"]] });
    const up = await upload(h, admin, file);
    const id = up.json.template.id;
    const g = await h.request("POST", `/api/admin/templates/${id}/draft/guide`, { cookie: admin, body: { baseRevision: 1 } });
    await h.request("POST", `/api/admin/templates/${id}/publish`, { cookie: admin, body: { baseRevision: g.json.template.draft.revision } });
    await h.request("POST", `/api/admin/templates/${id}/unpublish`, { cookie: user, body: {} }); // refused, logged as an access event
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    log.setSilent(true);
  }
  try {
    assert.ok(lines.length > 0, "the server logged something");
    const text = lines.join("\n");
    assert.ok(!text.includes("GUIDE-MARKER-77"), "the guide is never logged");
    assert.ok(!text.includes("SLIDE-SECRET-91"), "slide text is never logged");
    const details = h.store.db.prepare("SELECT detail FROM template_events").all().map((r: any) => String(r.detail));
    assert.ok(details.length >= 3);
    for (const d of details) assert.ok(!d.includes("GUIDE-MARKER-77") && !d.includes("SLIDE-SECRET-91"), d);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- 009: built-in guides (T042)

test("GET / PUT /api/admin/templates/:id/builtin-guide: admin only, CSRF, 404s, never logged", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const log = require("../../../server/log.cjs");
  const lines: string[] = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  const { h, admin, user } = await start();
  try {
    const path = "/api/admin/templates/capgemini-group/builtin-guide";
    const first = await h.request("GET", path, { cookie: admin });
    assert.equal(first.status, 200, first.text);
    assert.equal(first.json.id, "capgemini-group");
    assert.equal(first.json.custom, false);
    assert.ok(first.json.guide.length > 100, "the file's guide");

    log.setSilent(false);
    console.log = console.warn = console.error = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
    const put = await h.request("PUT", path, { cookie: admin, body: { guide: GUIDE } });
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    log.setSilent(true);
    assert.equal(put.status, 200, put.text);
    assert.deepEqual(put.json, { id: "capgemini-group", guide: GUIDE, custom: true });
    assert.deepEqual((await h.request("GET", path, { cookie: admin })).json, put.json);
    assert.ok(!lines.join("\n").includes("GUIDE-MARKER-77"), "the guide is never logged");

    assert.deepEqual([(await h.request("GET", path, { cookie: user })).status, (await h.request("PUT", path, { cookie: user, body: { guide: "x" } })).status], [403, 403]);
    const noCsrf = await h.request("PUT", path, { cookie: admin, body: { guide: "Changed" }, csrf: false });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error, "csrf");
    assert.equal((await h.request("PUT", path, { cookie: admin, body: { guide: "x".repeat(14001) } })).json.error, "invalid_guide");
    assert.equal((await h.request("PUT", path, { cookie: admin, body: {} })).json.error, "invalid_guide");
    assert.equal((await h.request("GET", "/api/admin/templates/t-abc/builtin-guide", { cookie: admin })).status, 404);
    assert.equal((await h.request("PUT", "/api/admin/templates/nope/builtin-guide", { cookie: admin, body: { guide: "x" } })).status, 404);
    assert.equal((await h.request("GET", path, { cookie: admin })).json.guide, GUIDE, "refused writes changed nothing");

    const reset = await h.request("PUT", path, { cookie: admin, body: { guide: null } });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.custom, false);
    assert.equal(reset.json.guide, first.json.guide);
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    log.setSilent(true);
    await h.close();
  }
});
