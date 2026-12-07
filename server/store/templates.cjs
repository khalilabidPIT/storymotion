/**
 * Uploaded presentation templates (005-admin-templates, contracts/storage.md, data-model.md).
 * The only place with template SQL. Rules (who may change what, names, the last visible
 * template) live in server/templates/service.cjs, which is the only writer; this module
 * stores and reads. JSON columns (look, analysis, detail) are parsed and written here.
 *
 *   templates.get(id) → TemplateRow | null
 *     { id, status, publishedVersion, firstPublishedAt, createdBy, createdAt, updatedAt,
 *       draft: { revision, look, guide, guideStatus, sourceSha, analysis, layouts, layoutsStatus,
 *                updatedAt, updatedBy } | null,
 *       published: { version, look, guide, layouts, publishedAt, publishedBy } | null }
 *
 * 012-template-layouts: `layouts` is the template's layout library (JSON, null = none).
 */

/** A save based on a draft revision that is no longer the current one. */
class Conflict extends Error {
  constructor(latest) {
    super("conflict");
    this.name = "Conflict";
    this.code = "conflict";
    this.latest = latest;
  }
}

const parse = (text, fallback = null) => {
  if (typeof text !== "string" || !text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

function createTemplates(db) {
  const q = (sql) => db.prepare(sql);

  const selTemplate = q("SELECT * FROM templates WHERE id = ?");
  const selAll = q("SELECT * FROM templates ORDER BY created_at, id");
  const selDraft = q("SELECT * FROM template_drafts WHERE template_id = ?");
  const selVersion = q("SELECT * FROM template_versions WHERE template_id = ? AND version = ?");
  const selLatest = q("SELECT * FROM template_versions WHERE template_id = ? ORDER BY version DESC LIMIT 1");

  const toDraft = (r) =>
    r
      ? {
          revision: Number(r.revision),
          look: parse(r.look, {}),
          guide: r.guide,
          guideStatus: r.guide_status,
          sourceSha: r.source_sha,
          analysis: parse(r.analysis, {}),
          layouts: parse(r.layouts, null),
          layoutsStatus: r.layouts_status || "none",
          updatedAt: r.updated_at,
          updatedBy: r.updated_by,
        }
      : null;
  const toVersion = (r) =>
    r ? { version: Number(r.version), look: parse(r.look, {}), guide: r.guide, layouts: parse(r.layouts, null), publishedAt: r.published_at, publishedBy: r.published_by } : null;

  function toRow(t) {
    if (!t) return null;
    const publishedVersion = t.published_version == null ? null : Number(t.published_version);
    return {
      id: t.id,
      status: t.status,
      publishedVersion,
      firstPublishedAt: t.first_published_at,
      createdBy: t.created_by,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      draft: toDraft(selDraft.get(t.id)),
      published: publishedVersion ? toVersion(selVersion.get(t.id, publishedVersion)) : null,
    };
  }

  const get = (id) => toRow(selTemplate.get(id));
  const listUploaded = () => selAll.all().map(toRow);

  /** The published templates (any status) and the hidden built-ins, for the picker. */
  function visible() {
    const builtinHidden = new Set(q("SELECT id FROM builtin_template_settings WHERE hidden = 1").all().map((r) => r.id));
    const published = q(
      `SELECT t.id, t.first_published_at, v.version, v.look FROM templates t
       JOIN template_versions v ON v.template_id = t.id AND v.version = t.published_version
       WHERE t.status = 'published' ORDER BY t.first_published_at, t.id`,
    )
      .all()
      .map((r) => ({ id: r.id, version: Number(r.version), look: parse(r.look, {}), firstPublishedAt: r.first_published_at }));
    return { builtinHidden, published };
  }

  const version = (id, v) => {
    const r = selVersion.get(id, Number(v));
    return r ? { look: parse(r.look, {}), guide: r.guide, layouts: parse(r.layouts, null), publishedAt: r.published_at } : null;
  };
  const latestVersion = (id) => {
    const r = selLatest.get(id);
    return r ? { version: Number(r.version), look: parse(r.look, {}), guide: r.guide, layouts: parse(r.layouts, null) } : null;
  };

  /** A draft-only template with draft revision 1. */
  function create({ id, look, analysis, sourceSha, guide = "", guideStatus = "none", by, at }) {
    q("INSERT INTO templates (id, status, published_version, first_published_at, created_by, created_at, updated_at) VALUES (?, 'draft', NULL, NULL, ?, ?, ?)").run(id, by, at, at);
    q(
      "INSERT INTO template_drafts (template_id, revision, look, guide, guide_status, source_sha, analysis, updated_at, updated_by) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, JSON.stringify(look), guide, guideStatus, sourceSha, JSON.stringify(analysis), at, by);
    return get(id);
  }

  /**
   * Save the draft; returns the new revision. With no draft, `baseRevision` must be 0 and a
   * new draft (revision 1) is made, which needs `sourceSha` and `analysis`. `layouts`
   * undefined keeps the draft's library; null removes it (012).
   */
  function saveDraft(id, { baseRevision, look, guide, guideStatus, analysis, sourceSha, layouts, layoutsStatus, by, at }) {
    const current = toDraft(selDraft.get(id));
    const libraryText = (value, fallback) => (value === undefined ? fallback : value === null ? null : JSON.stringify(value));
    if (!current) {
      if (baseRevision !== 0) throw new Conflict(null);
      if (!sourceSha || !analysis) throw new Error("a new draft needs its source and analysis");
      q(
        "INSERT INTO template_drafts (template_id, revision, look, guide, guide_status, source_sha, analysis, layouts, layouts_status, updated_at, updated_by) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(id, JSON.stringify(look), guide ?? "", guideStatus ?? "none", sourceSha, JSON.stringify(analysis), libraryText(layouts, null), layoutsStatus ?? "none", at, by);
      q("UPDATE templates SET updated_at = ? WHERE id = ?").run(at, id);
      return 1;
    }
    if (baseRevision !== current.revision) throw new Conflict(current);
    const revision = current.revision + 1;
    q(
      "UPDATE template_drafts SET revision = ?, look = ?, guide = ?, guide_status = ?, source_sha = ?, analysis = ?, layouts = ?, layouts_status = ?, updated_at = ?, updated_by = ? WHERE template_id = ?",
    ).run(
      revision,
      JSON.stringify(look ?? current.look),
      guide ?? current.guide,
      guideStatus ?? current.guideStatus,
      sourceSha ?? current.sourceSha,
      JSON.stringify(analysis ?? current.analysis),
      libraryText(layouts, current.layouts === null ? null : JSON.stringify(current.layouts)),
      layoutsStatus ?? current.layoutsStatus,
      at,
      by,
      id,
    );
    q("UPDATE templates SET updated_at = ? WHERE id = ?").run(at, id);
    return revision;
  }

  /**
   * 012: the background library build writes its state (and, when ready, the library) to the
   * draft. Bumps the revision, so an admin holding an older copy gets a conflict rather than
   * overwriting it. Returns the new revision, or null when there is no draft.
   */
  function setLayouts(id, { status, layouts, by, at }) {
    const current = toDraft(selDraft.get(id));
    if (!current) return null;
    const revision = current.revision + 1;
    q("UPDATE template_drafts SET revision = ?, layouts_status = ?, layouts = ?, updated_at = ?, updated_by = ? WHERE template_id = ?").run(
      revision,
      status,
      layouts === undefined ? (current.layouts === null ? null : JSON.stringify(current.layouts)) : layouts === null ? null : JSON.stringify(layouts),
      at,
      by,
      id,
    );
    q("UPDATE templates SET updated_at = ? WHERE id = ?").run(at, id);
    return revision;
  }

  /** Draft → the next immutable version; the draft is removed and the template published. */
  function publish(id, { baseRevision, by, at }) {
    const draft = toDraft(selDraft.get(id));
    if (!draft) return null;
    if (baseRevision !== draft.revision) throw new Conflict(draft);
    const latest = selLatest.get(id);
    const next = latest ? Number(latest.version) + 1 : 1;
    q("INSERT INTO template_versions (template_id, version, look, guide, layouts, published_at, published_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      id,
      next,
      JSON.stringify(draft.look),
      draft.guide,
      draft.layouts === null ? null : JSON.stringify(draft.layouts),
      at,
      by,
    );
    q("DELETE FROM template_drafts WHERE template_id = ?").run(id);
    q(
      "UPDATE templates SET status = 'published', published_version = ?, first_published_at = coalesce(first_published_at, ?), updated_at = ? WHERE id = ?",
    ).run(next, at, at, id);
    return next;
  }

  function discardDraft(id, { baseRevision }) {
    const draft = toDraft(selDraft.get(id));
    if (!draft) return false;
    if (baseRevision !== draft.revision) throw new Conflict(draft);
    q("DELETE FROM template_drafts WHERE template_id = ?").run(id);
    return true;
  }

  function setStatus(id, status, at) {
    q("UPDATE templates SET status = ?, updated_at = ? WHERE id = ?").run(status, at, id);
  }

  /** Lower-cased names of uploaded templates (their drafts and live versions), except one. */
  function namesInUse({ exceptId = null } = {}) {
    const names = new Set();
    const add = (look) => {
      if (look && typeof look.name === "string" && look.name.trim()) names.add(look.name.trim().toLowerCase());
    };
    for (const r of q("SELECT template_id, look FROM template_drafts WHERE template_id IS NOT ?").all(exceptId)) add(parse(r.look));
    for (const r of q(
      "SELECT v.look FROM templates t JOIN template_versions v ON v.template_id = t.id AND v.version = t.published_version WHERE t.id IS NOT ?",
    ).all(exceptId)) {
      add(parse(r.look));
    }
    return names;
  }

  function linkFile(id, { sha256, role, mediaType, size, fileName = null, at }) {
    q(
      "INSERT OR IGNORE INTO template_files (template_id, sha256, role, media_type, size, file_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, sha256, role, mediaType, size, fileName, at);
  }

  /** The template's link to a blob (the first role when it has several), or null. */
  function fileOf(id, sha256, role = null) {
    const r = role
      ? q("SELECT * FROM template_files WHERE template_id = ? AND sha256 = ? AND role = ?").get(id, sha256, role)
      : q("SELECT * FROM template_files WHERE template_id = ? AND sha256 = ? ORDER BY role = 'source', created_at LIMIT 1").get(id, sha256);
    return r ? { role: r.role, mediaType: r.media_type, size: Number(r.size), fileName: r.file_name, createdAt: r.created_at } : null;
  }

  /** The source file of the current draft, else of the newest source linked. */
  function sourceFile(id) {
    const draft = selDraft.get(id);
    const r = draft
      ? q("SELECT * FROM template_files WHERE template_id = ? AND sha256 = ? AND role = 'source'").get(id, draft.source_sha)
      : q("SELECT * FROM template_files WHERE template_id = ? AND role = 'source' ORDER BY created_at DESC LIMIT 1").get(id);
    return r ? { sha256: r.sha256, mediaType: r.media_type, size: Number(r.size), fileName: r.file_name } : null;
  }

  /**
   * A logo or preview of some published version (what everyone may download), or (012) the
   * text-free preview of one of its layouts, never the full one. Versions are kept after an
   * unpublish, so old decks keep their layout previews.
   */
  function isPublicFile(id, sha256) {
    for (const r of q("SELECT look, layouts FROM template_versions WHERE template_id = ?").all(id)) {
      const look = parse(r.look, {});
      if ((look.logo && look.logo.sha256 === sha256) || (Array.isArray(look.previews) && look.previews.includes(sha256))) return true;
      const library = parse(r.layouts, null);
      if (library && Array.isArray(library.entries) && library.entries.some((e) => e && e.preview && e.preview.plain === sha256)) return true;
    }
    return false;
  }

  const allReferencedShas = () => new Set(q("SELECT DISTINCT sha256 FROM template_files").all().map((r) => r.sha256));

  function builtinSettings() {
    return new Map(
      q("SELECT * FROM builtin_template_settings").all().map((r) => [r.id, { hidden: r.hidden === 1, guide: r.guide ?? null, updatedAt: r.updated_at, updatedBy: r.updated_by }]),
    );
  }

  function setBuiltinHidden(id, hidden, { by, at }) {
    q(
      `INSERT INTO builtin_template_settings (id, hidden, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(id, hidden ? 1 : 0, at, by);
  }

  /** A built-in's guide written by an admin (null = the file's guide). A new row is visible. */
  function setBuiltinGuide(id, guide, { by, at }) {
    q(
      `INSERT INTO builtin_template_settings (id, hidden, guide, updated_at, updated_by) VALUES (?, 0, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET guide = excluded.guide, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(id, guide, at, by);
  }

  const insertEvent = q(
    "INSERT INTO template_events (at, action, template_id, actor, capability, outcome, reason, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  function appendEvent({ at, action, templateId, actor, capability = null, outcome, reason = null, detail = null }) {
    insertEvent.run(at, action, templateId, actor, capability, outcome, reason, detail ? JSON.stringify(detail) : null);
  }

  return {
    listUploaded,
    get,
    visible,
    version,
    latestVersion,
    create,
    saveDraft,
    setLayouts,
    publish,
    discardDraft,
    setStatus,
    namesInUse,
    linkFile,
    fileOf,
    sourceFile,
    isPublicFile,
    allReferencedShas,
    builtinSettings,
    setBuiltinHidden,
    setBuiltinGuide,
    appendEvent,
  };
}

module.exports = { createTemplates, Conflict };
