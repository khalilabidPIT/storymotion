/**
 * The only writer of templates (005-admin-templates, contracts/storage.md, data-model.md).
 * The admin routes call it; it owns the rules, the transactions and the trail.
 *
 *   const templates = createTemplatesService({ store, now, readers, ai, browser, capture });
 *
 * Every change runs in one write transaction that first re-checks the actor is still an
 * active admin ("forbidden"), applies the rule checks, writes, and appends its
 * template_events row (record-or-refuse: if the row can't be written nothing changes and
 * AuditUnavailable → 503). A refusal with code last_template, conflict or forbidden rolls
 * the write back and is then recorded on its own. Validation errors (400) are not recorded.
 * The style guide and file contents never go into an event, a log line or a public reply.
 */
const crypto = require("node:crypto");
const { AuditUnavailable } = require("../auth/errors.cjs");
const { Conflict } = require("../store/templates.cjs");
const { sha256Hex } = require("../store/blobs.cjs");
const { isCatalogueFont, canonicalFont, fontsHref, fontStack } = require("./fonts.cjs");
const { TemplateInvalid, TemplateRefused, TemplateNotFound, TemplateUnavailable } = require("./errors.cjs");
const builtinData = require("../../app/storymotion/builtin-templates.json");
const { fileGuide } = require("./builtin-guides.cjs");

const BUILTINS = builtinData.templates;
const BUILTIN_IDS = new Set(BUILTINS.map((t) => t.id));
const CONTEXTS = ["executive", "commercial", "technical", "mixed"];
const PLACEMENTS = ["title_closing", "corner", "none"];
const LIMITS = {
  fileBytes: 50 * 1024 * 1024,
  pictureBytes: 5 * 1024 * 1024,
  logoBytes: 500 * 1024,
  name: 60,
  description: 400,
  guide: 14000,
  previews: 6,
  sampleHtmlBytes: 15 * 1024 * 1024,
};
/** Refusals that are part of the trail (contracts/http-api.md "Common rules"). */
const RECORDED = new Set(["last_template", "conflict", "forbidden"]);

const HEX = /^#[0-9a-fA-F]{6}$/;
const SHA = /^[0-9a-f]{64}$/;

/** Thrown inside a transaction so it rolls back; recorded afterwards when in RECORDED. */
class Refusal extends Error {
  constructor(code, latest) {
    super(code);
    this.code = code;
    this.latest = latest;
  }
}

/** The picture type from its first bytes (no SVG: it can carry script). */
function pictureType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

/** What kind of file an upload is, from its name and first bytes. */
function sourceKind(bytes, fileName) {
  const ext = (String(fileName || "").match(/\.([A-Za-z0-9]+)$/) || [])[1];
  const lower = ext ? ext.toLowerCase() : "";
  if (lower && !["pptx", "html", "htm"].includes(lower)) {
    if (lower === "ppt" || lower === "pptm" || lower === "potx") return "pptx"; // the reader explains what's wrong
    return null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "pptx";
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return lower === "html" || lower === "htm" ? null : "pptx";
  const head = bytes.subarray(0, 2048).toString("utf8").replace(/^﻿/, "").trimStart().toLowerCase();
  if (/^<!doctype html|^<html\b|<html\b|<body\b|<head\b/.test(head)) return "html";
  if (lower === "html" || lower === "htm") return "html";
  if (lower === "pptx") return "pptx";
  return null;
}

const actorString = (actor) => `user:${actor.id}`;
const trimName = (s) => String(s).trim().replace(/\s+/g, " ");

/**
 * `layouts` (012-template-layouts, research R1–R3, R11): what building a layout library needs.
 * { renderer (the 007 slide renderer, for exact previews), runText (the LLM boundary, for the
 * proposed names), auto (build on upload and source replacement; the app turns it on, tests
 * leave it off), draw (tests: replaces the pdf.js drawing) }.
 */
function createTemplatesService({ store, now = () => Date.now(), readers = {}, ai = {}, browser = null, capture = null, layouts: layoutsOpts = {} } = {}) {
  const blobs = store.blobs;
  const iso = () => new Date(now()).toISOString();
  const readPptx = readers.readPptx || require("./read-pptx.cjs").readPptx;
  const readHtml = readers.readHtml || require("./read-html.cjs").readHtml;
  const draftGuideAi = ai.draftGuide || require("./guide.cjs").draftGuide;
  const buildGuidePrompt = ai.buildGuidePrompt || require("./guide.cjs").buildGuidePrompt;
  const captureDeck = capture || require("./capture.cjs").captureDeck;
  const L = require("./layouts.cjs");
  /** Library builds in progress, by template id (tests wait on them with layoutsBuild). */
  const builds = new Map();

  // ---------------------------------------------------------------- trail + rules

  function appendEvent(event) {
    try {
      store.templates.appendEvent(event);
    } catch (e) {
      throw new AuditUnavailable(e);
    }
  }

  function isActiveAdmin(actor) {
    const me = actor && store.users.getById(actor.id);
    return !!me && me.role === "admin" && me.status === "active";
  }

  /** The name to show for a template in the trail. */
  function nameOf(id) {
    const b = BUILTINS.find((t) => t.id === id);
    if (b) return b.name;
    const row = store.templates.get(id);
    return row ? (row.draft && row.draft.look.name) || (row.published && row.published.look.name) || id : id;
  }

  /**
   * One change. `run()` executes inside the write transaction and returns { result, detail }.
   * Refusals roll back and (for RECORDED codes) are recorded afterwards.
   */
  function change({ actor, action, templateId, capability = null, run, record = true }) {
    try {
      return store.transaction(() => {
        if (!isActiveAdmin(actor)) throw new Refusal("forbidden");
        let out;
        try {
          out = run();
        } catch (e) {
          if (e instanceof Conflict) throw new Refusal("conflict", e.latest);
          throw e;
        }
        if (record) {
          appendEvent({ at: iso(), action, templateId, actor: actorString(actor), capability, outcome: "ok", detail: { name: nameOf(templateId), ...(out.detail || {}) } });
        }
        return out.result;
      });
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      if (RECORDED.has(e.code)) {
        appendEvent({ at: iso(), action, templateId, actor: actorString(actor), capability, outcome: "refused", reason: e.code, detail: { name: nameOf(templateId) } });
      }
      // A conflict carries the latest version of the template so the editor can offer it.
      const latest = e.code === "conflict" && store.templates.get(templateId) ? toAdminTemplate(store.templates.get(templateId)) : undefined;
      throw new TemplateRefused(e.code, latest);
    }
  }

  /** Refuse (and record) an actor who is no longer an admin, before slow work (AI, browser). */
  function assertAdmin(actor, action, templateId, capability) {
    if (isActiveAdmin(actor)) return;
    appendEvent({ at: iso(), action, templateId, actor: actorString(actor), capability, outcome: "refused", reason: "forbidden", detail: { name: nameOf(templateId) } });
    throw new TemplateRefused("forbidden");
  }

  function mustGet(id) {
    const row = store.templates.get(id);
    if (!row) throw new TemplateNotFound();
    return row;
  }

  /** Visible = a built-in not hidden, or an uploaded template that is published. */
  function visibleCount({ exceptBuiltin = null, exceptUploaded = null } = {}) {
    const { builtinHidden, published } = store.templates.visible();
    const builtins = BUILTINS.filter((t) => !builtinHidden.has(t.id) && t.id !== exceptBuiltin).length;
    return builtins + published.filter((t) => t.id !== exceptUploaded).length;
  }

  function checkNameFree(id, name) {
    const lower = name.toLowerCase();
    if (BUILTINS.some((t) => t.name.toLowerCase() === lower) || store.templates.namesInUse({ exceptId: id }).has(lower)) {
      throw new TemplateRefused("name_taken");
    }
  }

  /** A name not used yet: "Acme", then "Acme (2)", "Acme (3)"… */
  function uniqueName(name, id = null) {
    const base = trimName(name || "Template").slice(0, LIMITS.name) || "Template";
    const taken = new Set([...BUILTINS.map((t) => t.name.toLowerCase()), ...store.templates.namesInUse({ exceptId: id })]);
    if (!taken.has(base.toLowerCase())) return base;
    for (let n = 2; n < 1000; n++) {
      const suffix = ` (${n})`;
      const candidate = `${base.slice(0, LIMITS.name - suffix.length)}${suffix}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `${base.slice(0, 40)} ${crypto.randomUUID().slice(0, 8)}`;
  }

  // ---------------------------------------------------------------- validation

  /** The look an admin sent, checked against data-model.md "Validation rules". */
  function cleanLook(input, { id, previous }) {
    if (!input || typeof input !== "object") throw new TemplateInvalid("invalid_look");
    if (typeof input.name !== "string") throw new TemplateInvalid("invalid_name", "Give the template a name of 1–60 characters.");
    const name = trimName(input.name);
    if (!name || name.length > LIMITS.name) throw new TemplateInvalid("invalid_name", "Give the template a name of 1–60 characters.");
    const description = input.description === undefined || input.description === null ? "" : input.description;
    if (typeof description !== "string" || description.trim().length > LIMITS.description) throw new TemplateInvalid("invalid_description", "Keep the description under 400 characters.");
    if (!CONTEXTS.includes(input.context)) throw new TemplateInvalid("invalid_context", "Choose an audience type.");
    const p = input.palette;
    if (!p || typeof p !== "object" || !["bg", "fg", "accent", "accent2"].every((k) => typeof p[k] === "string" && HEX.test(p[k]))) {
      throw new TemplateInvalid("invalid_palette", "Each colour must be a #rrggbb value.");
    }
    const f = input.fonts;
    if (!f || typeof f !== "object" || !["display", "body", "mono"].every((k) => isCatalogueFont(f[k]))) {
      throw new TemplateInvalid("invalid_font", "Choose each font from the web-font list.");
    }
    const fonts = { display: canonicalFont(f.display), body: canonicalFont(f.body), mono: canonicalFont(f.mono) };
    // A "substitute for …" note stays only while the admin keeps the proposed font.
    const substitutes = {};
    const prevSubs = (previous && previous.substitutes) || {};
    for (const k of ["display", "body", "mono"]) {
      if (prevSubs[k] && previous.fonts && previous.fonts[k] === fonts[k]) substitutes[k] = prevSubs[k];
    }
    let logo = null;
    if (input.logo !== null && input.logo !== undefined) {
      const l = input.logo;
      if (!l || typeof l !== "object" || !SHA.test(l.sha256) || !PLACEMENTS.includes(l.placement)) throw new TemplateInvalid("invalid_logo", "Choose a logo from the candidates and where it appears.");
      const file = store.templates.fileOf(id, l.sha256, "logo");
      if (!file) throw new TemplateInvalid("invalid_logo", "Choose a logo from the candidates.");
      logo = { sha256: l.sha256, mediaType: file.mediaType, placement: l.placement };
    }
    const previews = input.previews === undefined ? [] : input.previews;
    if (!Array.isArray(previews) || previews.length > LIMITS.previews || new Set(previews).size !== previews.length) {
      throw new TemplateInvalid("invalid_previews", "Choose up to 6 different previews.");
    }
    for (const sha of previews) {
      if (typeof sha !== "string" || !SHA.test(sha) || !store.templates.fileOf(id, sha, "preview")) throw new TemplateInvalid("invalid_previews", "Choose previews from the candidates.");
    }
    return {
      name,
      description: description.trim(),
      context: input.context,
      palette: { bg: p.bg.toLowerCase(), fg: p.fg.toLowerCase(), accent: p.accent.toLowerCase(), accent2: p.accent2.toLowerCase() },
      fonts,
      substitutes,
      logo,
      previews: [...previews],
    };
  }

  function cleanGuide(guide) {
    if (guide === undefined || guide === null) return "";
    if (typeof guide !== "string") throw new TemplateInvalid("guide_too_long");
    if (guide.length > LIMITS.guide) throw new TemplateInvalid("guide_too_long", "Keep the style guide under 14,000 characters.");
    return guide;
  }

  const cleanRevision = (n) => {
    if (!Number.isInteger(n) || n < 0) throw new TemplateInvalid("invalid_revision");
    return n;
  };

  // ---------------------------------------------------------------- files

  function putBlob(bytes) {
    const sha = sha256Hex(bytes);
    blobs.put(sha, bytes);
    return sha;
  }

  /** Read an uploaded file (PowerPoint or HTML) into a proposed look and its pictures. */
  async function readSource(file, fileName, signal) {
    if (!Buffer.isBuffer(file) || file.length === 0) throw new TemplateInvalid("unreadable", "The file is empty.");
    if (file.length > LIMITS.fileBytes) throw new TemplateInvalid("too_large", "Files can be at most 50 MB.");
    const kind = sourceKind(file, fileName);
    if (!kind) throw new TemplateInvalid("unsupported_type", "Upload a PowerPoint (.pptx) or an HTML presentation.");
    const read = kind === "pptx" ? readPptx(file, { fileName }) : await readHtml(file, { fileName, browser, signal });
    return {
      ...read,
      mediaType: kind === "pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "text/html",
    };
  }

  /** Store the source and its pictures; → { sourceSha, candidates, logo } (links made later, in the write). */
  function storeRead(read, file) {
    const files = [];
    const sourceSha = putBlob(file);
    files.push({ sha256: sourceSha, role: "source", mediaType: read.mediaType, size: file.length });
    const previews = [];
    const pictures = [...(read.coverImage ? [read.coverImage] : []), ...(read.frames || []).map((bytes) => ({ bytes, mediaType: "image/png" }))];
    for (const pic of pictures) {
      const type = pictureType(pic.bytes) || pic.mediaType;
      if (!pic.bytes || pic.bytes.length > LIMITS.pictureBytes) continue;
      const sha = putBlob(pic.bytes);
      if (previews.includes(sha)) continue;
      previews.push(sha);
      files.push({ sha256: sha, role: "preview", mediaType: type, size: pic.bytes.length });
    }
    const logos = [];
    let logo = null;
    if (read.logo && read.logo.bytes && read.logo.bytes.length <= LIMITS.logoBytes) {
      const type = pictureType(read.logo.bytes) || read.logo.mediaType;
      const sha = putBlob(read.logo.bytes);
      logos.push(sha);
      files.push({ sha256: sha, role: "logo", mediaType: type, size: read.logo.bytes.length });
      logo = { sha256: sha, mediaType: type, placement: "title_closing" };
    }
    return { sourceSha, files, candidates: { previews, logos }, logo };
  }

  const linkAll = (id, files, fileName, at) => {
    for (const f of files) store.templates.linkFile(id, { ...f, fileName: f.role === "source" ? fileName : null, at });
  };

  const guideInput = (read) => ({ layoutDigest: String(read.layoutDigest || "").slice(0, 12000), outlines: (read.outlines || []).slice(0, 15).map((o) => String(o).slice(0, 1200)) });

  const cleanFileName = (name) => String(name || "template").replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f"]/g, "").trim().slice(0, 200) || "template";

  // ---------------------------------------------------------------- views

  const adminFileUrl = (id, sha) => `/api/admin/templates/${id}/files/${sha}`;
  const publicFileUrl = (id, sha) => `/api/templates/${id}/files/${sha}`;

  function personRef(id) {
    const refs = store.admin.peopleRefs([id]);
    return refs.get(id) || { label: "Unknown person" };
  }

  /** A look with its pictures' URLs (`urls[sha]`) for the admin screens. */
  function lookView(id, look) {
    const urls = {};
    if (look.logo) urls[look.logo.sha256] = adminFileUrl(id, look.logo.sha256);
    for (const sha of look.previews || []) urls[sha] = adminFileUrl(id, sha);
    return { ...look, urls };
  }

  /** A library as admins see it: every entry, with both preview URLs (012). */
  function libraryView(id, library) {
    if (!library || !Array.isArray(library.entries)) return null;
    return {
      source: library.source || null,
      built: library.built || null,
      entries: library.entries.map(({ ref: _ref, ...e }) => ({
        ...e,
        preview: {
          ...(e.preview && e.preview.full ? { fullUrl: adminFileUrl(id, e.preview.full) } : {}),
          ...(e.preview && e.preview.plain ? { plainUrl: adminFileUrl(id, e.preview.plain) } : {}),
        },
      })),
    };
  }

  function toDraftView(id, draft) {
    if (!draft) return null;
    const { guideInput: _hidden, ...analysis } = draft.analysis || {};
    const cands = analysis.candidates || { previews: [], logos: [] };
    const view = lookView(id, draft.look);
    for (const sha of [...(cands.previews || []), ...(cands.logos || [])]) view.urls[sha] = adminFileUrl(id, sha);
    return {
      ...view,
      revision: draft.revision,
      guide: draft.guide,
      guideStatus: draft.guideStatus,
      layouts: libraryView(id, draft.layouts),
      layoutsStatus: draft.layoutsStatus || "none",
      analysis: { sourceKind: analysis.sourceKind, guessed: analysis.guessed || [], candidates: { previews: cands.previews || [], logos: cands.logos || [] }, notes: analysis.notes || [], slideCount: analysis.slideCount || 0 },
      updatedBy: personRef(draft.updatedBy),
      updatedAt: draft.updatedAt,
    };
  }

  function toAdminTemplate(row) {
    const source = store.templates.sourceFile(row.id);
    return {
      id: row.id,
      status: row.status,
      publishedVersion: row.publishedVersion,
      firstPublishedAt: row.firstPublishedAt,
      createdBy: personRef(row.createdBy),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      published: row.published ? { ...lookView(row.id, row.published.look), guide: row.published.guide, layouts: libraryView(row.id, row.published.layouts), version: row.published.version, publishedAt: row.published.publishedAt } : null,
      draft: toDraftView(row.id, row.draft),
      source: source ? { fileName: source.fileName, size: source.size, mediaType: source.mediaType } : null,
    };
  }

  /**
   * A version's visible layouts as everyone may see them (012, FR-017): names, purposes, kinds,
   * areas and the text-free preview; never the arrangement, source references, hidden reasons or
   * full previews.
   */
  function publicLayouts(id, library) {
    if (!library || !Array.isArray(library.entries)) return undefined;
    return library.entries
      .filter((e) => e.visible)
      .map((e) => ({
        id: e.id,
        name: e.name,
        purpose: e.purpose || "",
        kinds: e.kinds || [],
        ...(e.theme ? { theme: e.theme } : {}),
        // Which decorations are pictures: the deck lays those over generated slides (review fix C).
        areas: (e.areas || []).map(({ kind, x, y, w, h, picture }) => ({ kind, x, y, w, h, ...(picture ? { picture: true } : {}) })),
        preview: e.preview && e.preview.plain ? publicFileUrl(id, e.preview.plain) : null,
      }));
  }

  /** What every signed-in person may see about an uploaded version (never its guide). */
  function publicOf(id, version, look, library) {
    const layouts = publicLayouts(id, library);
    return {
      id,
      builtin: false,
      version,
      name: look.name,
      description: look.description || "",
      context: look.context,
      palette: look.palette,
      fonts: { display: look.fonts.display, body: look.fonts.body, mono: look.fonts.mono, href: fontsHref(look.fonts) },
      logo: look.logo ? { url: publicFileUrl(id, look.logo.sha256), placement: look.logo.placement } : null,
      previews: (look.previews || []).map((sha) => publicFileUrl(id, sha)),
      ...(layouts ? { layouts } : {}),
    };
  }

  const builtinPublic = (t) => ({
    id: t.id,
    builtin: true,
    version: null,
    name: t.name,
    description: t.description,
    context: t.context,
    palette: t.palette,
    fonts: { ...t.fonts, href: fontsHref(t.fonts) },
    logo: null,
    previews: t.previews,
  });

  function builtinRows() {
    const settings = store.templates.builtinSettings();
    return BUILTINS.map((t) => ({ ...builtinPublic(t), hidden: !!(settings.get(t.id) && settings.get(t.id).hidden) }));
  }

  // ---------------------------------------------------------------- reads

  function publicList() {
    const { builtinHidden, published } = store.templates.visible();
    return [...BUILTINS.filter((t) => !builtinHidden.has(t.id)).map(builtinPublic), ...published.map((p) => publicOf(p.id, p.version, p.look))];
  }

  function publicVersion(id, version) {
    if (!Number.isInteger(version) || version < 1) return null;
    const v = store.templates.version(id, version);
    return v ? publicOf(id, version, v.look, v.layouts) : null;
  }

  /**
   * The visible layouts generation follows (012, research R5): that version's, else the latest
   * published one; null for built-ins, HTML templates and templates without a library.
   * Server-side only: entries carry their arrangement and the plain preview's sha.
   */
  function layoutsFor(id, version) {
    if (BUILTIN_IDS.has(id)) return null;
    const v = version !== undefined && version !== null ? (Number.isInteger(version) && version > 0 ? store.templates.version(id, version) : null) : store.templates.latestVersion(id);
    const library = v && v.layouts;
    if (!library || !Array.isArray(library.entries)) return null;
    const entries = library.entries.filter((e) => e.visible).map(({ ref: _ref, hiddenReason: _r, from: _f, ...e }) => e);
    return entries.length ? { version: version ?? v.version, entries } : null;
  }

  /** The bytes of a library preview (the plain one, for the AI), or null. */
  function layoutPicture(id, sha) {
    if (!SHA.test(String(sha))) return null;
    const file = store.templates.fileOf(id, sha, "layout-plain");
    const bytes = file && blobs.get(sha);
    return bytes ? { mediaType: file.mediaType, data: bytes.toString("base64") } : null;
  }

  /**
   * The guide generation must use (research R7): that version's, else the latest published one.
   * A built-in gives its admin-edited guide, or null when it uses its file (009 research R6).
   */
  function guideFor(id, version) {
    if (BUILTIN_IDS.has(id)) {
      const stored = store.templates.builtinSettings().get(id);
      return stored && stored.guide ? { guide: stored.guide, look: null, version: null } : null;
    }
    if (version !== undefined && version !== null) {
      const v = Number.isInteger(version) && version > 0 ? store.templates.version(id, version) : null;
      return v ? { guide: v.guide, look: v.look, version } : null;
    }
    const latest = store.templates.latestVersion(id);
    return latest ? { guide: latest.guide, look: latest.look, version: latest.version } : null;
  }

  const adminList = () => ({ uploaded: store.templates.listUploaded().map(toAdminTemplate), builtin: builtinRows() });
  const adminGet = (id) => toAdminTemplate(mustGet(id));

  /** A file an admin may open: any file linked to the template. */
  function adminFile(id, sha) {
    const file = SHA.test(String(sha)) && store.templates.fileOf(id, sha);
    const bytes = file && blobs.get(sha);
    return bytes ? { bytes, mediaType: file.mediaType } : null;
  }

  /** A picture everyone may open: a logo or preview of some published version. */
  function publicFile(id, sha) {
    if (!SHA.test(String(sha)) || !store.templates.isPublicFile(id, sha)) return null;
    const file = store.templates.fileOf(id, sha);
    const bytes = file && file.role !== "source" ? blobs.get(sha) : null;
    return bytes ? { bytes, mediaType: file.mediaType } : null;
  }

  function sourceFile(id) {
    mustGet(id);
    const src = store.templates.sourceFile(id);
    const bytes = src && blobs.get(src.sha256);
    if (!bytes) throw new TemplateNotFound();
    return { bytes, mediaType: src.mediaType, fileName: src.fileName || "template" };
  }

  // ---------------------------------------------------------------- changes

  async function upload({ actor, file, fileName, capability = null, signal }) {
    const name = cleanFileName(fileName);
    const read = await readSource(file, name, signal);
    const stored = storeRead(read, file);
    const id = `t-${crypto.randomUUID()}`;
    const at = iso();
    const created = change({
      actor,
      action: "template_create",
      templateId: id,
      capability,
      run: () => {
        const look = {
          name: uniqueName(read.look.name),
          description: "",
          context: CONTEXTS.includes(read.look.context) ? read.look.context : "mixed",
          palette: read.look.palette,
          fonts: read.look.fonts,
          substitutes: read.look.substitutes || {},
          logo: stored.logo,
          previews: stored.candidates.previews.slice(0, LIMITS.previews),
        };
        const analysis = {
          sourceKind: read.analysis.sourceKind,
          guessed: read.analysis.guessed || [],
          candidates: stored.candidates,
          notes: read.analysis.notes || [],
          slideCount: read.analysis.slideCount || 0,
          guideInput: guideInput(read),
        };
        store.templates.create({ id, look, analysis, sourceSha: stored.sourceSha, by: actor.id, at });
        linkAll(id, stored.files, name, at);
        return { result: toAdminTemplate(store.templates.get(id)), detail: { revision: 1 } };
      },
    });
    return autoBuild(actor, created, capability);
  }

  /** The draft to edit: the pending one, or a new one made from the published version. */
  function baseDraft(row) {
    if (row.draft) return row.draft;
    if (!row.published) return null;
    const src = store.templates.sourceFile(row.id);
    const look = row.published.look;
    return {
      revision: 0,
      look,
      guide: row.published.guide,
      guideStatus: row.published.guide ? "ready" : "none",
      sourceSha: src ? src.sha256 : "",
      analysis: { sourceKind: src && src.mediaType === "text/html" ? "html" : "pptx", guessed: [], candidates: { previews: [...(look.previews || [])], logos: look.logo ? [look.logo.sha256] : [] }, notes: [], slideCount: 0 },
      layouts: row.published.layouts || null,
      layoutsStatus: row.published.layouts ? "ready" : "none",
      isNew: true,
    };
  }

  function saveDraft({ actor, id, baseRevision, look, guide, layouts, capability = null }) {
    const row = mustGet(id);
    cleanRevision(baseRevision);
    const base = baseDraft(row);
    if (!base) throw new TemplateNotFound("no_draft");
    const clean = cleanLook(look, { id, previous: base.look });
    const text = cleanGuide(guide);
    checkNameFree(id, clean.name);
    // 012: the admin's edits of the library (names, purposes, kinds, visibility, order).
    let library;
    if (layouts !== undefined) {
      const checked = L.validateLayouts(layouts, base.layouts);
      if (!checked.ok) throw new TemplateRefused("invalid_layouts", undefined, { field: checked.field });
      library = checked.library;
    }
    return change({
      actor,
      action: "template_save",
      templateId: id,
      capability,
      run: () => {
        const current = store.templates.get(id);
        const draft = current.draft || baseDraft(current);
        if (draft.isNew && baseRevision !== 0) throw new Conflict(null);
        const analysis = { ...draft.analysis, guessed: (draft.analysis.guessed || []).filter((g) => !(g === "context" && clean.context !== draft.look.context) && !(g === "name" && clean.name !== draft.look.name) && !(g === "palette" && JSON.stringify(clean.palette) !== JSON.stringify(draft.look.palette)) && !(g === "fonts" && JSON.stringify(clean.fonts) !== JSON.stringify(draft.look.fonts))) };
        const guideChanged = text !== draft.guide;
        const revision = store.templates.saveDraft(id, {
          baseRevision,
          look: clean,
          guide: text,
          guideStatus: guideChanged ? (text ? "ready" : "none") : draft.guideStatus,
          analysis,
          sourceSha: draft.sourceSha,
          ...(draft.isNew ? { layouts: draft.layouts, layoutsStatus: draft.layoutsStatus } : {}),
          ...(library ? { layouts: library } : {}),
          by: actor.id,
          at: iso(),
        });
        if (library) {
          appendEvent({ at: iso(), action: "layouts_edit", templateId: id, actor: actorString(actor), capability, outcome: "ok", detail: { name: nameOf(id), entries: library.entries.length, hidden: library.entries.filter((e) => !e.visible).length } });
        }
        return { result: toAdminTemplate(store.templates.get(id)), detail: { revision } };
      },
    });
  }

  /** Pictures sent to the AI with the guide request: the chosen previews, else the candidates. */
  function guideImages(row) {
    const shas = [...(row.draft.look.previews || []), ...((row.draft.analysis.candidates || {}).previews || [])];
    const out = [];
    for (const sha of [...new Set(shas)].slice(0, 6)) {
      const f = store.templates.fileOf(row.id, sha, "preview");
      const bytes = f && blobs.get(sha);
      if (bytes && (f.mediaType === "image/png" || f.mediaType === "image/jpeg")) out.push({ mediaType: f.mediaType, data: bytes.toString("base64") });
    }
    return out;
  }

  async function draftGuide({ actor, id, baseRevision, signal, capability = null }) {
    const row = mustGet(id);
    cleanRevision(baseRevision);
    if (!row.draft) throw new TemplateNotFound("no_draft");
    if (row.draft.revision !== baseRevision) {
      return change({ actor, action: "template_guide", templateId: id, capability, run: () => { throw new Conflict(row.draft); } });
    }
    assertAdmin(actor, "template_guide", id, capability);
    const input = row.draft.analysis.guideInput || {};
    const prompt = buildGuidePrompt({ look: row.draft.look, layoutDigest: input.layoutDigest, outlines: input.outlines, sourceKind: row.draft.analysis.sourceKind });
    const started = now();
    let answer = null;
    let failure = null;
    try {
      answer = await draftGuideAi({ prompt, images: guideImages(row), signal });
    } catch (e) {
      failure = e;
    }
    const outcome = answer ? "succeeded" : signal && signal.aborted ? "abandoned" : "failed";
    store.activity.record({ userId: actor.id, kind: "template_guide", outcome, durationMs: Math.max(0, now() - started), slideCount: 0, at: iso() });
    if (!answer && signal && signal.aborted) throw failure;
    const result = change({
      actor,
      action: "template_guide",
      templateId: id,
      capability,
      run: () => {
        const current = store.templates.get(id);
        if (!current.draft) throw new TemplateNotFound("no_draft");
        const draft = current.draft;
        const look = { ...draft.look };
        const analysis = { ...draft.analysis };
        if (answer && answer.context && (analysis.guessed || []).includes("context") && CONTEXTS.includes(answer.context)) look.context = answer.context;
        const revision = store.templates.saveDraft(id, {
          baseRevision,
          look,
          guide: answer ? String(answer.guide).slice(0, LIMITS.guide) : draft.guide,
          guideStatus: answer ? "ready" : "failed",
          analysis,
          by: actor.id,
          at: iso(),
        });
        return { result: toAdminTemplate(store.templates.get(id)), detail: { revision, ...(answer ? {} : { failed: true }) } };
      },
    });
    if (!answer) throw failure instanceof TemplateUnavailable ? failure : new TemplateUnavailable("ai_unavailable", "The style guide could not be drafted. Write it yourself or try again.");
    return result;
  }

  /** Add pictures to the draft's candidates (making the draft if needed); returns the template. */
  function addCandidates(actor, id, pictures, role, capability) {
    return change({
      actor,
      action: "template_save",
      templateId: id,
      capability,
      record: false, // a candidate is not a change anyone sees until it is chosen and saved
      run: () => {
        const row = store.templates.get(id);
        const draft = row.draft || baseDraft(row);
        if (!draft) throw new TemplateNotFound("no_draft");
        const at = iso();
        const cands = { previews: [...((draft.analysis.candidates || {}).previews || [])], logos: [...((draft.analysis.candidates || {}).logos || [])] };
        for (const p of pictures) {
          store.templates.linkFile(id, { sha256: p.sha256, role, mediaType: p.mediaType, size: p.size, at });
          const list = role === "logo" ? cands.logos : cands.previews;
          if (!list.includes(p.sha256)) list.push(p.sha256);
        }
        store.templates.saveDraft(id, { baseRevision: draft.revision, look: draft.look, guide: draft.guide, guideStatus: draft.guideStatus, analysis: { ...draft.analysis, candidates: cands }, sourceSha: draft.sourceSha, by: actor.id, at });
        return { result: toAdminTemplate(store.templates.get(id)) };
      },
    });
  }

  function addPicture({ actor, id, bytes, role, capability = null }) {
    mustGet(id);
    if (role !== "preview" && role !== "logo") throw new TemplateInvalid("invalid_picture", "Say whether the picture is a preview or a logo.");
    const mediaType = pictureType(bytes);
    if (!mediaType) throw new TemplateInvalid("invalid_picture", "Pictures must be PNG, JPEG or WebP.");
    const limit = role === "logo" ? LIMITS.logoBytes : LIMITS.pictureBytes;
    if (bytes.length > limit) throw new TemplateInvalid("too_large", role === "logo" ? "A logo can be at most 500 KB." : "A picture can be at most 5 MB.");
    const sha = putBlob(bytes);
    const template = addCandidates(actor, id, [{ sha256: sha, mediaType, size: bytes.length }], role, capability);
    return { sha256: sha, url: adminFileUrl(id, sha), template };
  }

  async function captureSamplePreviews({ actor, id, html, signal, capability = null }) {
    mustGet(id);
    if (typeof html !== "string" || !html.includes('id="ipx-data"') || Buffer.byteLength(html) > LIMITS.sampleHtmlBytes) {
      throw new TemplateInvalid("invalid_html", "Send the sample deck's HTML.");
    }
    assertAdmin(actor, "template_save", id, capability);
    if (!browser) throw new TemplateUnavailable("capture_failed", "Slide pictures need Chrome or Edge on the server.");
    let shots;
    try {
      shots = await captureDeck(html, { browser: await browser.get(), max: LIMITS.previews, signal });
    } catch (e) {
      if (e && e.code === "not_a_deck") throw new TemplateInvalid("invalid_html", "This is not a StoryMotion sample deck.");
      throw new TemplateUnavailable("capture_failed", "The sample slides could not be captured.");
    } finally {
      browser.release?.();
    }
    const pics = shots.filter((b) => b.length <= LIMITS.pictureBytes).map((b) => ({ sha256: putBlob(b), mediaType: "image/png", size: b.length }));
    const template = addCandidates(actor, id, pics, "preview", capability);
    return { previews: pics.map((p) => ({ sha256: p.sha256, url: adminFileUrl(id, p.sha256) })), template };
  }

  async function replaceSource({ actor, id, baseRevision, file, fileName, capability = null, signal }) {
    mustGet(id);
    cleanRevision(baseRevision);
    const name = cleanFileName(fileName);
    const read = await readSource(file, name, signal);
    const stored = storeRead(read, file);
    const replaced = change({
      actor,
      action: "template_replace_source",
      templateId: id,
      capability,
      run: () => {
        const row = store.templates.get(id);
        const draft = row.draft || baseDraft(row);
        if (draft.isNew && baseRevision !== 0) throw new Conflict(null);
        const at = iso();
        linkAll(id, stored.files, name, at);
        const kept = draft.look;
        const look = {
          name: kept.name,
          description: kept.description || "",
          context: kept.context,
          palette: read.look.palette,
          fonts: read.look.fonts,
          substitutes: read.look.substitutes || {},
          logo: stored.logo,
          previews: stored.candidates.previews.slice(0, LIMITS.previews),
        };
        const analysis = {
          sourceKind: read.analysis.sourceKind,
          guessed: (read.analysis.guessed || []).filter((g) => g !== "name" && g !== "context"),
          candidates: stored.candidates,
          notes: read.analysis.notes || [],
          slideCount: read.analysis.slideCount || 0,
          guideInput: guideInput(read),
        };
        const revision = store.templates.saveDraft(id, { baseRevision, look, guide: draft.guide, guideStatus: draft.guideStatus, analysis, sourceSha: stored.sourceSha, ...(draft.isNew ? { layouts: draft.layouts, layoutsStatus: draft.layoutsStatus } : {}), by: actor.id, at });
        return { result: toAdminTemplate(store.templates.get(id)), detail: { revision } };
      },
    });
    return autoBuild(actor, replaced, capability);
  }

  function publish({ actor, id, baseRevision, confirmLayouts = false, capability = null }) {
    const row = mustGet(id);
    cleanRevision(baseRevision);
    if (!row.draft) throw new TemplateNotFound("no_draft");
    const look = row.draft.look;
    if (!look.name || !look.palette || !HEX.test(look.palette.bg || "")) throw new TemplateRefused("incomplete");
    checkNameFree(id, look.name);
    // 012 (FR-005 scenario 5): a library with no visible opening or content layout falls back to
    // the generic layouts for those slides; the admin confirms.
    if (row.draft.layouts && !confirmLayouts) {
      const missing = L.layoutsWarning(row.draft.layouts.entries);
      if (missing.length) throw new TemplateRefused("layouts_incomplete", undefined, { missing });
    }
    return change({
      actor,
      action: "template_publish",
      templateId: id,
      capability,
      run: () => {
        const wasUnpublished = store.templates.get(id).status === "unpublished";
        const version = store.templates.publish(id, { baseRevision, by: actor.id, at: iso() });
        if (version === null) throw new TemplateNotFound("no_draft");
        // "Publish changes" on a hidden template keeps it hidden; Republish shows it.
        if (wasUnpublished) store.templates.setStatus(id, "unpublished", iso());
        return { result: toAdminTemplate(store.templates.get(id)), detail: { version } };
      },
    });
  }

  function discard({ actor, id, baseRevision, capability = null }) {
    const row = mustGet(id);
    cleanRevision(baseRevision);
    if (!row.draft) throw new TemplateNotFound("no_draft");
    if (!row.publishedVersion) throw new TemplateRefused("nothing_to_fall_back_to");
    return change({
      actor,
      action: "template_discard",
      templateId: id,
      capability,
      run: () => {
        const name = nameOf(id);
        if (!store.templates.discardDraft(id, { baseRevision })) throw new TemplateNotFound("no_draft");
        return { result: toAdminTemplate(store.templates.get(id)), detail: { name } };
      },
    });
  }

  function unpublish({ actor, id, capability = null }) {
    const row = mustGet(id);
    if (row.status !== "published") throw new TemplateRefused("not_published");
    return change({
      actor,
      action: "template_unpublish",
      templateId: id,
      capability,
      run: () => {
        if (store.templates.get(id).status !== "published") throw new TemplateRefused("not_published");
        if (visibleCount({ exceptUploaded: id }) === 0) throw new Refusal("last_template");
        store.templates.setStatus(id, "unpublished", iso());
        return { result: toAdminTemplate(store.templates.get(id)), detail: { version: row.publishedVersion } };
      },
    });
  }

  function republish({ actor, id, capability = null }) {
    const row = mustGet(id);
    if (row.status !== "unpublished") throw new TemplateRefused("not_unpublished");
    if (row.draft) checkNameFree(id, row.draft.look.name);
    return change({
      actor,
      action: "template_republish",
      templateId: id,
      capability,
      run: () => {
        const current = store.templates.get(id);
        if (current.status !== "unpublished") throw new TemplateRefused("not_unpublished");
        let version = current.publishedVersion;
        if (current.draft) version = store.templates.publish(id, { baseRevision: current.draft.revision, by: actor.id, at: iso() });
        store.templates.setStatus(id, "published", iso());
        return { result: toAdminTemplate(store.templates.get(id)), detail: { version } };
      },
    });
  }

  function setBuiltinHidden({ actor, id, hidden, capability = null }) {
    if (!BUILTIN_IDS.has(id)) throw new TemplateNotFound();
    if (typeof hidden !== "boolean") throw new TemplateInvalid("invalid_hidden", "Say whether the template is hidden.");
    return change({
      actor,
      action: hidden ? "builtin_hide" : "builtin_show",
      templateId: id,
      capability,
      run: () => {
        const isHidden = !!(store.templates.builtinSettings().get(id) || {}).hidden;
        if (hidden && !isHidden && visibleCount({ exceptBuiltin: id }) === 0) throw new Refusal("last_template");
        store.templates.setBuiltinHidden(id, hidden, { by: actor.id, at: iso() });
        return { result: builtinRows() };
      },
    });
  }

  /** A built-in's guide for the back-office: the admin's text, else the file's (009 research R6). */
  function builtinGuide(id) {
    if (!BUILTIN_IDS.has(id)) throw new TemplateNotFound();
    const stored = store.templates.builtinSettings().get(id);
    const custom = !!(stored && stored.guide);
    return { id, guide: custom ? stored.guide : fileGuide(id), custom };
  }

  /** Replace a built-in's guide (1–14,000 characters), or restore the file's with null. */
  function setBuiltinGuide({ actor, id, guide, capability = null }) {
    if (!BUILTIN_IDS.has(id)) throw new TemplateNotFound();
    if (guide !== null && (typeof guide !== "string" || !guide.trim() || guide.length > LIMITS.guide)) {
      throw new TemplateInvalid("invalid_guide", "Write a style guide of 1 to 14,000 characters.");
    }
    return change({
      actor,
      action: guide === null ? "builtin_guide_reset" : "builtin_guide_edit",
      templateId: id,
      capability,
      run: () => {
        // The trail records who and when, never the text (contracts/http-api.md).
        store.templates.setBuiltinGuide(id, guide, { by: actor.id, at: iso() });
        return { result: builtinGuide(id), detail: guide === null ? {} : { characters: guide.length } };
      },
    });
  }

  /** The draft's look and guide for "Try it with AI" (admin only; never saved). */
  // ---------------------------------------------------------------- 012: layout libraries

  const isPptxTemplate = (row) => {
    const src = store.templates.sourceFile(row.id);
    return !!src && src.mediaType !== "text/html" && (!row.draft || (row.draft.analysis || {}).sourceKind !== "html");
  };

  /** Start a build after an upload or a source replacement when the app asked for it. */
  function autoBuild(actor, view, capability) {
    if (!layoutsOpts.auto || !view || !view.draft || view.draft.analysis.sourceKind === "html") return view;
    try {
      return buildLayouts({ actor, id: view.id, baseRevision: view.draft.revision, capability });
    } catch {
      return view;
    }
  }

  /**
   * Build (or rebuild) the draft's layout library from the kept PowerPoint (R1–R3, R11). Marks the
   * draft "building" and returns at once; the build goes on in the background and writes the
   * library ("ready") or "failed". Recorded as layouts_build.
   */
  function buildLayouts({ actor, id, baseRevision, capability = null }) {
    const row = mustGet(id);
    cleanRevision(baseRevision);
    if (!isPptxTemplate(row)) throw new TemplateRefused("not_pptx");
    const view = change({
      actor,
      action: "layouts_build",
      templateId: id,
      capability,
      run: () => {
        const current = store.templates.get(id);
        let draft = current.draft;
        if (!draft) {
          const base = baseDraft(current);
          if (!base || baseRevision !== 0) throw new Conflict(null);
          store.templates.saveDraft(id, { baseRevision: 0, look: base.look, guide: base.guide, guideStatus: base.guideStatus, analysis: base.analysis, sourceSha: base.sourceSha, layouts: base.layouts, layoutsStatus: base.layoutsStatus, by: actor.id, at: iso() });
          draft = store.templates.get(id).draft;
        } else if (baseRevision !== draft.revision) throw new Conflict(draft);
        const revision = store.templates.setLayouts(id, { status: "building", by: actor.id, at: iso() });
        return { result: toAdminTemplate(store.templates.get(id)), detail: { revision, phase: "started" } };
      },
    });
    const job = runBuild(id, actor).finally(() => builds.delete(id));
    builds.set(id, job);
    return view;
  }

  async function runBuild(id, actor) {
    const started = Date.now();
    const finish = (status, layouts, detail) => {
      try {
        store.transaction(() => {
          if (store.templates.setLayouts(id, { status, ...(layouts ? { layouts } : {}), by: actor.id, at: iso() }) === null) return;
          appendEvent({ at: iso(), action: "layouts_build", templateId: id, actor: actorString(actor), outcome: "ok", detail: { name: nameOf(id), ...detail, ms: Date.now() - started } });
        });
      } catch {
        // The template went away meanwhile: nothing to write.
      }
    };
    try {
      const row = store.templates.get(id);
      const src = row && store.templates.sourceFile(id);
      const bytes = src && blobs.get(src.sha256);
      if (!bytes) return finish("failed", null, { failed: "no_source" });
      const read = L.candidates(bytes);
      const capped = L.capEntries(L.mergeNearIdentical(read.entries));
      const runText = layoutsOpts.runText || (async () => "");
      const entries = await L.proposeEntries(capped.entries, runText);
      const ai = entries.some((e) => e.purpose);
      // Exact previews (R3): one render of the derived file and its plain copy.
      const unused = capped.entries.filter((c) => "layout" in c.from).map((c) => c.from.layout);
      const derived = L.derivedDeck(bytes, unused);
      const pictures = await L.renderPreviews({ derived: derived.buffer, plain: L.plainCopy(derived.buffer) }, { renderer: layoutsOpts.renderer, ...(layoutsOpts.draw ? { draw: layoutsOpts.draw } : {}) });
      const at = iso();
      for (const e of entries) {
        const page = derived.pages[e.ref];
        const pic = pictures && page ? pictures[page - 1] : null;
        if (!pic) continue;
        const full = putBlob(pic.full);
        store.templates.linkFile(id, { sha256: full, role: "layout-full", mediaType: "image/jpeg", size: pic.full.length, at });
        e.preview = { full };
        if (pic.plain) {
          const plain = putBlob(pic.plain);
          store.templates.linkFile(id, { sha256: plain, role: "layout-plain", mediaType: "image/jpeg", size: pic.plain.length, at });
          e.preview.plain = plain;
        }
      }
      const library = {
        source: { sha256: src.sha256, slides: read.slideCount, layouts: read.layoutCount },
        built: { at, renderer: !!pictures, ai, leftOut: capped.leftOut },
        entries,
      };
      finish("ready", library, { entries: entries.length, hidden: entries.filter((e) => !e.visible).length, renderer: !!pictures, ai, leftOut: capped.leftOut });
    } catch (e) {
      finish("failed", null, { failed: String(e && e.message ? e.message : e).slice(0, 120) });
    }
  }

  /** Tests: the build in progress for a template (resolves when it is written). */
  const layoutsBuild = (id) => builds.get(id) || Promise.resolve();

  function draftForSample(id, layoutId) {
    const row = mustGet(id);
    if (!row.draft) throw new TemplateNotFound("no_draft");
    if (layoutId === undefined || layoutId === null) return { look: row.draft.look, guide: row.draft.guide };
    // 012 "Try this layout with AI": any entry of the draft's library, hidden ones too.
    const entries = (row.draft.layouts && row.draft.layouts.entries) || [];
    const found = entries.find((e) => e && e.id === layoutId);
    if (!found) throw new TemplateNotFound("not_found");
    const { ref: _ref, hiddenReason: _r, from: _f, ...layout } = found;
    return { look: row.draft.look, guide: row.draft.guide, layout };
  }

  return {
    upload,
    saveDraft,
    draftGuide,
    addPicture,
    captureSamplePreviews,
    replaceSource,
    publish,
    discard,
    unpublish,
    republish,
    setBuiltinHidden,
    builtinGuide,
    setBuiltinGuide,
    publicList,
    publicVersion,
    guideFor,
    buildLayouts,
    layoutsBuild,
    layoutsFor,
    layoutPicture,
    adminList,
    adminGet,
    adminFile,
    publicFile,
    sourceFile,
    draftForSample,
    builtinRows,
    nameOf,
    assertAdmin,
    fontStack,
    LIMITS,
  };
}

module.exports = { createTemplatesService, pictureType, sourceKind, BUILTINS, BUILTIN_IDS, LIMITS };
