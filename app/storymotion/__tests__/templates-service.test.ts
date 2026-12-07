import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { T0 } from "./helpers/workspace-fixtures.ts";
import { makePptx, tinyPng, tinyJpeg } from "./helpers/template-fixtures.ts";
import builtinData from "../builtin-templates.json" with { type: "json" };

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const { createTemplatesService } = require("../../../server/templates/service.cjs");
const { TemplateRefused, TemplateInvalid, TemplateNotFound, TemplateUnavailable } = require("../../../server/templates/errors.cjs");
const { AuditUnavailable } = require("../../../server/auth/errors.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

const GUIDE = "# Look\nTitles top-left in the display font. SECRET-GUIDE-TEXT";

function person(store: any, name: string, role: "admin" | "user") {
  return store.users.createFromIdentity({ provider: "local", identity: { subject: `local:${name}`, displayName: name, email: `${name}@t` }, role, at: T0 });
}

function setup(opts: { ai?: any; capture?: any; browser?: any } = {}) {
  const store = openStore({ memory: true });
  const alex = person(store, "Alex", "admin");
  const sam = person(store, "Sam", "admin");
  const dana = person(store, "Dana", "user");
  const clock = { now: Date.parse(T0) };
  const calls: any[] = [];
  const ai = opts.ai ?? {
    draftGuide: async (input: any) => {
      calls.push(input);
      return { guide: GUIDE, context: "technical" };
    },
  };
  const svc = createTemplatesService({ store, now: () => clock.now, ai, browser: opts.browser ?? null, capture: opts.capture });
  const events = () => store.db.prepare("SELECT * FROM template_events ORDER BY id").all() as any[];
  return { store, svc, alex: { id: alex.id }, sam: { id: sam.id }, dana: { id: dana.id }, clock, calls, events };
}

const refusal = (code: string) => (e: any) => e instanceof TemplateRefused && e.code === code;
const invalid = (code: string) => (e: any) => e instanceof TemplateInvalid && e.code === code;

async function uploaded(s: ReturnType<typeof setup>, opts: Parameters<typeof makePptx>[0] = {}, fileName = "acme.pptx") {
  return s.svc.upload({ actor: s.alex, file: makePptx({ title: "Acme", majorFont: "Arial", minorFont: "Inter", masterPicture: tinyPng(), thumbnail: tinyJpeg(), ...opts }), fileName });
}

const lookOf = (d: any) => ({ name: d.name, description: d.description, context: d.context, palette: d.palette, fonts: d.fonts, logo: d.logo, previews: d.previews });

// ---------------------------------------------------------------- part 1: skeleton (T008)

test("publicList on an empty database: exactly the built-ins, in order, without guides", () => {
  const s = setup();
  try {
    const list = s.svc.publicList();
    assert.deepEqual(list.map((t: any) => t.id), builtinData.templates.map((t) => t.id));
    for (const t of list) {
      assert.equal(t.builtin, true);
      assert.equal(t.version, null);
      assert.ok(t.previews.every((p: string) => p.startsWith("/demos/")));
      assert.match(t.fonts.href, /^https:\/\/fonts\.googleapis\.com\//);
      assert.equal("guide" in t, false);
    }
  } finally {
    s.store.close();
  }
});

test("record-or-refuse: when the trail can't be written nothing changes", async () => {
  const s = setup();
  try {
    s.store.templates.appendEvent = () => {
      throw new Error("disk full");
    };
    await assert.rejects(uploaded(s), AuditUnavailable);
    assert.equal(s.store.templates.listUploaded().length, 0, "no template created");
    assert.throws(() => s.svc.setBuiltinHidden({ actor: s.alex, id: "executive", hidden: true }), AuditUnavailable);
    assert.equal(s.store.templates.builtinSettings().size, 0);
  } finally {
    s.store.close();
  }
});

test("an admin demoted after signing in is refused (forbidden) and the attempt is recorded", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    s.store.users.setRole(s.alex.id, "user");
    assert.throws(() => s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 1, look: lookOf(t.draft), guide: "" }), refusal("forbidden"));
    const last = s.events().at(-1);
    assert.deepEqual([last.action, last.outcome, last.reason, last.actor], ["template_save", "refused", "forbidden", `user:${s.alex.id}`]);
    await assert.rejects(s.svc.draftGuide({ actor: s.alex, id: t.id, baseRevision: 1 }), refusal("forbidden"));
    assert.equal(s.calls.length, 0, "no AI call for someone who is no longer an admin");
    await assert.rejects(s.svc.upload({ actor: s.dana, file: makePptx(), fileName: "x.pptx" }), refusal("forbidden"));
  } finally {
    s.store.close();
  }
});

// ---------------------------------------------------------------- part 2: draft and publish (T021)

test("upload: a draft-only template with the look read from the file, its files linked", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    assert.match(t.id, /^t-[0-9a-f-]{36}$/);
    assert.equal(t.status, "draft");
    assert.equal(t.publishedVersion, null);
    assert.equal(t.draft.revision, 1);
    assert.equal(t.draft.guideStatus, "none");
    assert.equal(t.draft.name, "Acme");
    assert.deepEqual(t.draft.substitutes, { display: "Arial" });
    assert.equal(t.draft.logo.placement, "title_closing");
    assert.equal(t.draft.analysis.candidates.previews.length, 1, "the cover image");
    assert.equal(t.draft.analysis.candidates.logos.length, 1);
    assert.deepEqual(t.draft.previews, t.draft.analysis.candidates.previews);
    assert.equal(t.source.fileName, "acme.pptx");
    assert.equal("guideInput" in t.draft.analysis, false, "the AI input stays on the server");
    for (const sha of [t.draft.logo.sha256, ...t.draft.previews]) assert.equal(t.draft.urls[sha], `/api/admin/templates/${t.id}/files/${sha}`);
    const ev = s.events();
    assert.deepEqual(ev.map((e) => [e.action, e.outcome]), [["template_create", "ok"]]);
    assert.deepEqual(JSON.parse(ev[0].detail), { name: "Acme", revision: 1 });
    // A second upload with the same title gets a free name.
    const again = await uploaded(s);
    assert.equal(again.draft.name, "Acme (2)");
    assert.equal(s.svc.publicList().length, builtinData.templates.length, "drafts are not visible");
  } finally {
    s.store.close();
  }
});

test("upload refuses unsupported and unreadable files without creating anything", async () => {
  const s = setup();
  try {
    await assert.rejects(s.svc.upload({ actor: s.alex, file: Buffer.from("PK\u0003\u0004 a word file"), fileName: "notes.docx" }), invalid("unsupported_type"));
    await assert.rejects(s.svc.upload({ actor: s.alex, file: Buffer.from("plain text"), fileName: "notes.txt" }), invalid("unsupported_type"));
    await assert.rejects(s.svc.upload({ actor: s.alex, file: Buffer.alloc(0), fileName: "x.pptx" }), invalid("unreadable"));
    await assert.rejects(s.svc.upload({ actor: s.alex, file: makePptx({ slides: [] }), fileName: "x.pptx" }), invalid("no_slides"));
    assert.equal(s.store.templates.listUploaded().length, 0);
    assert.equal(s.events().length, 0, "validation errors are not recorded");
  } finally {
    s.store.close();
  }
});

test("draftGuide: stores the guide, proposes the audience, records one AI call", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    const after = await s.svc.draftGuide({ actor: s.alex, id: t.id, baseRevision: 1 });
    assert.equal(after.draft.guide, GUIDE);
    assert.equal(after.draft.guideStatus, "ready");
    assert.equal(after.draft.context, "technical", "the AI's audience fills a guessed one");
    assert.ok(after.draft.analysis.guessed.includes("context"), "still marked for review");
    assert.equal(after.draft.revision, 2);
    assert.equal(s.calls.length, 1);
    assert.match(s.calls[0].prompt, /Layout "Title and Content"/, "the layout digest reaches the prompt");
    assert.equal(s.calls[0].images.length, 1, "the cover image is sent");
    const call = s.store.db.prepare("SELECT kind, outcome FROM activity_calls").all() as any[];
    assert.deepEqual(call.map((c) => [c.kind, c.outcome]), [["template_guide", "succeeded"]]);
    const ev = s.events().at(-1);
    assert.equal(ev.action, "template_guide");
    assert.ok(!ev.detail.includes("SECRET-GUIDE-TEXT"), "the guide never goes into the trail");
  } finally {
    s.store.close();
  }
});

test("draftGuide: an audience the admin already chose is kept; an AI failure keeps the draft and says so", async () => {
  let fail = false;
  const s = setup({
    ai: {
      draftGuide: async () => {
        if (fail) throw new TemplateUnavailable("ai_unavailable");
        return { guide: GUIDE, context: "commercial" };
      },
    },
  });
  try {
    let t = await uploaded(s);
    t = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 1, look: { ...lookOf(t.draft), context: "executive" }, guide: "" });
    assert.equal(t.draft.analysis.guessed.includes("context"), false, "chosen by the admin");
    t = await s.svc.draftGuide({ actor: s.alex, id: t.id, baseRevision: t.draft.revision });
    assert.equal(t.draft.context, "executive", "the AI does not override the admin");
    fail = true;
    await assert.rejects(s.svc.draftGuide({ actor: s.alex, id: t.id, baseRevision: t.draft.revision }), (e: any) => e instanceof TemplateUnavailable && e.code === "ai_unavailable");
    const now = s.svc.adminGet(t.id);
    assert.equal(now.draft.guideStatus, "failed");
    assert.equal(now.draft.guide, GUIDE, "the earlier guide is kept");
    assert.equal(now.draft.name, t.draft.name);
    const outcomes = (s.store.db.prepare("SELECT outcome FROM activity_calls ORDER BY id").all() as any[]).map((r) => r.outcome);
    assert.deepEqual(outcomes, ["succeeded", "failed"]);
  } finally {
    s.store.close();
  }
});

test("saveDraft validates every field (400s are not recorded)", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    const ok = lookOf(t.draft);
    const save = (look: any, guide = "") => s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 1, look, guide });
    assert.throws(() => save({ ...ok, name: "  " }), invalid("invalid_name"));
    assert.throws(() => save({ ...ok, name: "x".repeat(61) }), invalid("invalid_name"));
    assert.throws(() => save({ ...ok, description: "x".repeat(401) }), invalid("invalid_description"));
    assert.throws(() => save({ ...ok, context: "board" }), invalid("invalid_context"));
    assert.throws(() => save({ ...ok, palette: { ...ok.palette, bg: "red" } }), invalid("invalid_palette"));
    assert.throws(() => save({ ...ok, fonts: { ...ok.fonts, body: "Comic Sans MS" } }), invalid("invalid_font"));
    assert.throws(() => save({ ...ok, fonts: { ...ok.fonts, body: "Arial" } }), invalid("invalid_font"), "system fonts are not template fonts");
    assert.throws(() => save({ ...ok, previews: ["a".repeat(64)] }), invalid("invalid_previews"));
    assert.throws(() => save({ ...ok, previews: [ok.logo.sha256] }), invalid("invalid_previews"), "a logo is not a preview");
    assert.throws(() => save({ ...ok, logo: { ...ok.logo, placement: "footer" } }), invalid("invalid_logo"));
    assert.throws(() => save(ok, "x".repeat(14001)), invalid("guide_too_long"));
    assert.equal(s.events().length, 1, "only the upload is in the trail");
    const saved = save({ ...ok, name: "  Acme   Bright ", palette: { ...ok.palette, accent: "#FF6B35" } }, "My guide");
    assert.equal(saved.draft.name, "Acme Bright");
    assert.equal(saved.draft.palette.accent, "#ff6b35");
    assert.equal(saved.draft.guideStatus, "ready");
    assert.deepEqual(saved.draft.substitutes, { display: "Arial" }, "the substitute note stays while the font is kept");
    const changed = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 2, look: { ...lookOf(saved.draft), fonts: { ...saved.draft.fonts, display: "Inter" } }, guide: "My guide" });
    assert.deepEqual(changed.draft.substitutes, {}, "another font chosen: no substitute note");
  } finally {
    s.store.close();
  }
});

test("conflicts and names: a stale save is refused with the latest version; names are unique", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    s.svc.saveDraft({ actor: s.sam, id: t.id, baseRevision: 1, look: { ...lookOf(t.draft), name: "Sam's" }, guide: "" });
    assert.throws(
      () => s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 1, look: lookOf(t.draft), guide: "" }),
      (e: any) => e instanceof TemplateRefused && e.code === "conflict" && e.latest.draft.name === "Sam's" && e.latest.draft.revision === 2,
    );
    const last = s.events().at(-1);
    assert.deepEqual([last.action, last.outcome, last.reason], ["template_save", "refused", "conflict"]);
    assert.throws(() => s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 2, look: { ...lookOf(t.draft), name: "executive" }, guide: "" }), refusal("name_taken"));
    const other = await uploaded(s, { title: "Other" });
    assert.throws(() => s.svc.saveDraft({ actor: s.alex, id: other.id, baseRevision: 1, look: { ...lookOf(other.draft), name: "SAM'S" }, guide: "" }), refusal("name_taken"));
  } finally {
    s.store.close();
  }
});

test("publish, edit without publishing, publish changes, discard (FR-011a)", async () => {
  const s = setup();
  try {
    let t = await uploaded(s);
    t = await s.svc.draftGuide({ actor: s.alex, id: t.id, baseRevision: 1 });
    t = s.svc.publish({ actor: s.alex, id: t.id, baseRevision: t.draft.revision });
    assert.equal(t.status, "published");
    assert.equal(t.publishedVersion, 1);
    assert.equal(t.draft, null);
    const listed = s.svc.publicList().at(-1);
    assert.deepEqual([listed.id, listed.version, listed.name], [t.id, 1, "Acme"]);
    assert.equal(listed.logo.url, `/api/templates/${t.id}/files/${t.published.logo.sha256}`);
    assert.equal("guide" in listed, false);

    // An edit stays a draft: users keep version 1.
    t = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 0, look: { ...lookOf(t.published), palette: { ...t.published.palette, accent: "#e63946" } }, guide: "Version 2 guide" });
    assert.equal(t.draft.revision, 1);
    assert.equal(s.svc.publicList().at(-1).palette.accent, t.published.palette.accent, "users still see version 1");
    assert.equal(s.svc.guideFor(t.id).guide, GUIDE);

    t = s.svc.publish({ actor: s.alex, id: t.id, baseRevision: 1 });
    assert.equal(t.publishedVersion, 2);
    assert.equal(s.svc.publicList().at(-1).palette.accent, "#e63946");
    assert.equal(s.svc.guideFor(t.id, 1).guide, GUIDE, "version 1 is unchanged");
    assert.equal(s.svc.guideFor(t.id, 2).guide, "Version 2 guide");
    assert.equal(s.svc.guideFor(t.id).version, 2);
    assert.equal(s.svc.guideFor(t.id, 3), null);

    t = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 0, look: { ...lookOf(t.published), name: "Never seen" }, guide: "x" });
    t = s.svc.discard({ actor: s.alex, id: t.id, baseRevision: 1 });
    assert.equal(t.draft, null);
    assert.equal(s.svc.publicList().at(-1).name, "Acme", "discard changes nothing for users");
    assert.throws(() => s.svc.discard({ actor: s.alex, id: t.id, baseRevision: 1 }), (e: any) => e instanceof TemplateNotFound && e.code === "no_draft");

    const draftOnly = await uploaded(s, { title: "Draft only" });
    assert.throws(() => s.svc.discard({ actor: s.alex, id: draftOnly.id, baseRevision: 1 }), refusal("nothing_to_fall_back_to"));

    const actions = s.events().map((e) => e.action);
    assert.deepEqual(actions, ["template_create", "template_guide", "template_publish", "template_save", "template_publish", "template_save", "template_discard", "template_create"]);
    for (const e of s.events()) assert.ok(!String(e.detail).includes("SECRET-GUIDE-TEXT") && !String(e.detail).includes("Version 2 guide"));
  } finally {
    s.store.close();
  }
});

test("pictures: PNG/JPEG/WebP only, size limits, added to the candidates", async () => {
  const s = setup();
  try {
    const t = await uploaded(s);
    const r = s.svc.addPicture({ actor: s.alex, id: t.id, bytes: tinyPng("#123456"), role: "preview" });
    assert.match(r.sha256, /^[0-9a-f]{64}$/);
    assert.ok(r.template.draft.analysis.candidates.previews.includes(r.sha256));
    assert.equal(r.template.draft.revision, 2, "the editor gets the new revision");
    assert.throws(() => s.svc.addPicture({ actor: s.alex, id: t.id, bytes: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), role: "preview" }), invalid("invalid_picture"));
    assert.throws(() => s.svc.addPicture({ actor: s.alex, id: t.id, bytes: Buffer.concat([tinyPng(), Buffer.alloc(600 * 1024)]), role: "logo" }), invalid("too_large"));
    const logo = s.svc.addPicture({ actor: s.alex, id: t.id, bytes: tinyPng("#654321"), role: "logo" });
    assert.ok(logo.template.draft.analysis.candidates.logos.includes(logo.sha256));
    const saved = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: logo.template.draft.revision, look: { ...lookOf(logo.template.draft), previews: [r.sha256], logo: { sha256: logo.sha256, mediaType: "image/png", placement: "corner" } }, guide: "" });
    assert.deepEqual(saved.draft.previews, [r.sha256]);
    assert.equal(saved.draft.logo.sha256, logo.sha256);
  } finally {
    s.store.close();
  }
});

test("sample previews: captured in a locked-down page and added as candidates", async () => {
  const seen: any[] = [];
  const s = setup({
    browser: { get: async () => ({ fake: true }), release() {} },
    capture: async (html: string, opts: any) => {
      seen.push({ html, opts });
      return [tinyPng("#aa0000"), tinyPng("#00aa00")];
    },
  });
  try {
    const t = await uploaded(s);
    await assert.rejects(s.svc.captureSamplePreviews({ actor: s.alex, id: t.id, html: "<html>no deck</html>" }), invalid("invalid_html"));
    const r = await s.svc.captureSamplePreviews({ actor: s.alex, id: t.id, html: '<script id="ipx-data">{}</script>' });
    assert.equal(r.previews.length, 2);
    assert.ok(r.previews.every((p: any) => r.template.draft.analysis.candidates.previews.includes(p.sha256)));
    assert.equal(seen[0].opts.allowHosts, undefined, "the capture module's default (Google Fonts only) applies");
  } finally {
    s.store.close();
  }
});

// ---------------------------------------------------------------- part 3: lifecycle (T049)

test("unpublish, republish, hide built-ins, and never zero visible templates", async () => {
  const s = setup();
  try {
    let t = await uploaded(s);
    t = s.svc.publish({ actor: s.alex, id: t.id, baseRevision: 1 });
    const draftOnly = await uploaded(s, { title: "Draft" });
    assert.throws(() => s.svc.unpublish({ actor: s.alex, id: draftOnly.id }), refusal("not_published"));

    t = s.svc.unpublish({ actor: s.alex, id: t.id });
    assert.equal(t.status, "unpublished");
    assert.ok(!s.svc.publicList().some((x: any) => x.id === t.id), "hidden from the picker");
    assert.equal(s.svc.guideFor(t.id, 1).guide, "", "decks made with it keep working");
    assert.equal(s.svc.publicVersion(t.id, 1).name, "Acme");
    assert.throws(() => s.svc.unpublish({ actor: s.alex, id: t.id }), refusal("not_published"));

    // A pending draft is published first on republish.
    t = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 0, look: { ...lookOf(t.published), name: "Acme v2" }, guide: "" });
    t = s.svc.republish({ actor: s.alex, id: t.id });
    assert.equal(t.status, "published");
    assert.equal(t.publishedVersion, 2);
    assert.equal(s.svc.publicList().at(-1).name, "Acme v2");
    assert.throws(() => s.svc.republish({ actor: s.alex, id: t.id }), refusal("not_unpublished"));

    // Hide every built-in: the uploaded one is the last visible template.
    for (const b of builtinData.templates) s.svc.setBuiltinHidden({ actor: s.alex, id: b.id, hidden: true });
    assert.deepEqual(s.svc.publicList().map((x: any) => x.id), [t.id]);
    assert.throws(() => s.svc.unpublish({ actor: s.alex, id: t.id }), refusal("last_template"));
    const refused = s.events().at(-1);
    assert.deepEqual([refused.action, refused.outcome, refused.reason], ["template_unpublish", "refused", "last_template"]);
    assert.equal(s.svc.adminGet(t.id).status, "published", "nothing changed");

    s.svc.setBuiltinHidden({ actor: s.alex, id: "neutral", hidden: false });
    s.svc.unpublish({ actor: s.alex, id: t.id });
    assert.throws(() => s.svc.setBuiltinHidden({ actor: s.alex, id: "neutral", hidden: true }), refusal("last_template"));
    assert.throws(() => s.svc.setBuiltinHidden({ actor: s.alex, id: "nope", hidden: true }), TemplateNotFound);
    const rows = s.svc.builtinRows();
    assert.deepEqual(rows.filter((r: any) => !r.hidden).map((r: any) => r.id), ["neutral"]);

    const actions = s.events().map((e) => `${e.action}:${e.outcome}`);
    for (const a of ["template_unpublish:ok", "template_republish:ok", "builtin_hide:ok", "builtin_show:ok", "template_unpublish:refused", "builtin_hide:refused"]) assert.ok(actions.includes(a), a);
  } finally {
    s.store.close();
  }
});

test("replace source: a new draft from the new file, keeping name, description and audience", async () => {
  const s = setup();
  try {
    let t = await uploaded(s);
    t = s.svc.saveDraft({ actor: s.alex, id: t.id, baseRevision: 1, look: { ...lookOf(t.draft), name: "Acme Brand", description: "Ours", context: "commercial" }, guide: "Kept guide" });
    await assert.rejects(s.svc.replaceSource({ actor: s.alex, id: t.id, baseRevision: 1, file: makePptx(), fileName: "new.pptx" }), refusal("conflict"));
    const r = await s.svc.replaceSource({
      actor: s.alex,
      id: t.id,
      baseRevision: 2,
      file: makePptx({ themeColors: { accent1: "E63946", accent2: "2A9D8F" }, majorFont: "Georgia", minorFont: "Georgia" }),
      fileName: "acme-2026.pptx",
    });
    assert.equal(r.draft.name, "Acme Brand");
    assert.equal(r.draft.description, "Ours");
    assert.equal(r.draft.context, "commercial");
    assert.equal(r.draft.palette.accent, "#e63946");
    assert.equal(r.draft.fonts.display, "Gelasio");
    assert.equal(r.draft.guide, "Kept guide");
    assert.equal(r.source.fileName, "acme-2026.pptx");
    assert.equal(r.draft.revision, 3);
    assert.equal(s.events().at(-1).action, "template_replace_source");
    assert.equal(s.svc.sourceFile(t.id).fileName, "acme-2026.pptx");
  } finally {
    s.store.close();
  }
});

// ---------------------------------------------------------------- 009: built-in guides (T041)

test("built-in guides: edit, read back, reset to the file, audited without the text", () => {
  const s = setup();
  try {
    const fs = require("node:fs");
    const path = require("node:path");
    const file = fs.readFileSync(path.join(import.meta.dirname, "..", "references", "capgemini-group-style.md"), "utf8");

    assert.deepEqual(s.svc.builtinGuide("capgemini-group"), { id: "capgemini-group", guide: file, custom: false });
    assert.equal(s.svc.guideFor("capgemini-group"), null, "no stored guide: generation reads the file");

    const edited = s.svc.setBuiltinGuide({ actor: s.alex, id: "capgemini-group", guide: GUIDE });
    assert.deepEqual(edited, { id: "capgemini-group", guide: GUIDE, custom: true });
    assert.deepEqual(s.svc.guideFor("capgemini-group"), { guide: GUIDE, look: null, version: null });
    assert.equal(s.svc.guideFor("executive"), null, "other built-ins keep their file");
    assert.equal(s.svc.builtinRows().find((t: any) => t.id === "capgemini-group").hidden, false, "a guide edit does not hide it");

    const reset = s.svc.setBuiltinGuide({ actor: s.sam, id: "capgemini-group", guide: null });
    assert.deepEqual(reset, { id: "capgemini-group", guide: file, custom: false });
    assert.equal(s.svc.guideFor("capgemini-group"), null);

    const trail = s.events();
    assert.deepEqual(trail.map((e) => [e.action, e.template_id, e.outcome]), [
      ["builtin_guide_edit", "capgemini-group", "ok"],
      ["builtin_guide_reset", "capgemini-group", "ok"],
    ]);
    assert.ok(trail.every((e) => !String(e.detail).includes("SECRET-GUIDE-TEXT")), "the trail never holds the guide text");
  } finally {
    s.store.close();
  }
});

test("built-in guides: refused when too long, empty, unknown, or not an admin", () => {
  const s = setup();
  try {
    assert.throws(() => s.svc.setBuiltinGuide({ actor: s.alex, id: "capgemini-group", guide: "x".repeat(14001) }), invalid("invalid_guide"));
    assert.throws(() => s.svc.setBuiltinGuide({ actor: s.alex, id: "capgemini-group", guide: "   " }), invalid("invalid_guide"));
    assert.throws(() => s.svc.setBuiltinGuide({ actor: s.alex, id: "capgemini-group", guide: 42 }), invalid("invalid_guide"));
    assert.ok(s.svc.setBuiltinGuide({ actor: s.alex, id: "capgemini-group", guide: "x".repeat(14000) }).custom, "14,000 is allowed");
    assert.throws(() => s.svc.setBuiltinGuide({ actor: s.alex, id: "t-nope", guide: GUIDE }), TemplateNotFound);
    assert.throws(() => s.svc.builtinGuide("t-nope"), TemplateNotFound);
    assert.throws(() => s.svc.setBuiltinGuide({ actor: s.dana, id: "capgemini-group", guide: GUIDE }), refusal("forbidden"));
    assert.equal(s.svc.builtinGuide("capgemini-group").guide, "x".repeat(14000), "the refused edit changed nothing");
  } finally {
    s.store.close();
  }
});
