/**
 * Saved presentations repository (002-workspace, contracts/storage.md).
 *
 * Ownership (research R10): every method takes `ownerId` and filters by it in SQL. A deck
 * that does not exist and a deck owned by someone else look the same: `null`. There is no
 * admin bypass. Content is passed in and returned as gzip Buffers (server/decks/content.cjs);
 * timestamps are passed in so the clock stays injectable.
 */
const crypto = require("node:crypto");
const { compress, decompress, contentShas } = require("../decks/content.cjs");

const DEFAULT_LIMITS = { versionKeep: 50, versionKeepDays: 30, versionEveryMs: 10 * 60000 };
const DAY = 86400000;

const toSummary = (r) =>
  r
    ? {
        id: r.id,
        title: r.title,
        slideCount: r.slide_count,
        templateId: r.template_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
        revision: r.revision,
        thumbnail: Boolean(r.thumbnail_sha),
      }
    : null;

const toVersion = (r, currentRevision) => ({
  id: r.id,
  createdAt: r.created_at,
  cause: r.cause,
  revision: r.revision,
  slideCount: r.slide_count,
  title: r.title,
  current: r.revision === currentRevision,
  detail: r.detail ? JSON.parse(r.detail) : null,
});

function createDecks(db, limits = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const q = (sql) => db.prepare(sql);
  let depth = 0;

  /** All-or-nothing; nests with savepoints (e.g. inside store.transaction). */
  function tx(fn) {
    const nested = depth > 0 || db.isTransaction === true;
    const name = `sm_${depth}`;
    db.exec(nested ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
    depth++;
    try {
      const result = fn();
      depth--;
      db.exec(nested ? `RELEASE ${name}` : "COMMIT");
      return result;
    } catch (e) {
      depth--;
      db.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
      throw e;
    }
  }

  const owned = (ownerId, id) => q("SELECT * FROM decks WHERE id = ? AND owner_id = ?").get(id, ownerId);
  const byId = (id) => q("SELECT * FROM decks WHERE id = ?").get(id);
  const lastVersion = (deckId) =>
    q("SELECT * FROM deck_versions WHERE deck_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(deckId);

  /**
   * Keep the newest `versionKeep` versions and everything from the last `versionKeepDays`
   * (FR-018). When versions go, pictures used by no remaining version nor the current
   * content are unlinked (their files are removed later by the purge job).
   */
  function prune(deckId, at) {
    const cutoff = new Date(Date.parse(at) - L.versionKeepDays * DAY).toISOString();
    const removed = q(
      `DELETE FROM deck_versions WHERE deck_id = ? AND created_at < ? AND id NOT IN (
         SELECT id FROM deck_versions WHERE deck_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
    ).run(deckId, cutoff, deckId, L.versionKeep).changes;
    if (!removed) return;
    const used = new Set(contentShas(decompress(byId(deckId).content)));
    for (const v of q("SELECT content FROM deck_versions WHERE deck_id = ?").all(deckId)) {
      for (const sha of contentShas(decompress(v.content))) used.add(sha);
    }
    const del = q("DELETE FROM deck_assets WHERE deck_id = ? AND sha256 = ?");
    for (const r of q("SELECT sha256 FROM deck_assets WHERE deck_id = ?").all(deckId)) if (!used.has(r.sha256)) del.run(deckId, r.sha256);
  }

  /** Snapshot the deck row as it is now. */
  function addVersion(row, cause, at, detail = null) {
    const id = crypto.randomUUID();
    q(
      `INSERT INTO deck_versions (id, deck_id, created_at, cause, revision, slide_count, title, content, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, row.id, at, cause, row.revision, row.slide_count, row.title, row.content, detail == null ? null : JSON.stringify(detail));
    q("UPDATE decks SET versioned_revision = ? WHERE id = ?").run(row.revision, row.id);
    prune(row.id, at);
    return q("SELECT * FROM deck_versions WHERE id = ?").get(id);
  }

  const decks = {
    list(ownerId, { q: text = "", deleted = false } = {}) {
      const like = `%${String(text).toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      return q(
        `SELECT * FROM decks WHERE owner_id = ? AND deleted_at IS ${deleted ? "NOT NULL" : "NULL"}
           AND lower(title) LIKE ? ESCAPE '\\'
         ORDER BY ${deleted ? "deleted_at" : "updated_at"} DESC, rowid DESC`,
      )
        .all(ownerId, like)
        .map(toSummary);
    },

    /** The deck's summary without its content (cheap ownership / state check). */
    summary(ownerId, id) {
      return toSummary(q("SELECT id, title, slide_count, template_id, created_at, updated_at, deleted_at, revision, thumbnail_sha FROM decks WHERE id = ? AND owner_id = ?").get(id, ownerId));
    },

    get(ownerId, id) {
      const row = owned(ownerId, id);
      return row ? { summary: toSummary(row), content: Buffer.from(row.content) } : null;
    },

    /** Idempotent by (ownerId, clientRef) (research R5); records the first version. */
    create(ownerId, { clientRef, title, content, contentSize, slideCount, templateId, cause = "created", at }) {
      return tx(() => {
        const existing = q("SELECT * FROM decks WHERE owner_id = ? AND client_ref = ?").get(ownerId, clientRef);
        if (existing) return { summary: toSummary(existing), created: false };
        const id = crypto.randomUUID();
        q(
          `INSERT INTO decks (id, owner_id, client_ref, title, content, content_size, slide_count, template_id, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        ).run(id, ownerId, clientRef, title, content, contentSize, slideCount, templateId, at, at);
        addVersion(byId(id), cause, at);
        return { summary: toSummary(byId(id)), created: true };
      });
    },

    /**
     * Replace the content if `baseRevision` is current (research R3). Records a version when
     * asked (`checkpoint`) or when the last one is older than the editing interval (R6).
     */
    save(ownerId, id, { baseRevision, content, contentSize, slideCount, templateId, title, checkpoint, at }) {
      return tx(() => {
        const row = owned(ownerId, id);
        if (!row) return null;
        if (row.deleted_at) return { deleted: true };
        if (row.revision !== baseRevision) return { conflict: row.revision };
        q(
          `UPDATE decks SET content = ?, content_size = ?, slide_count = ?, template_id = ?, title = COALESCE(?, title),
             revision = revision + 1, updated_at = ? WHERE id = ?`,
        ).run(content, contentSize, slideCount, templateId, title ?? null, at, id);
        const next = byId(id);
        const last = lastVersion(id);
        if (checkpoint) addVersion(next, checkpoint, at);
        else if (!last || Date.parse(at) - Date.parse(last.created_at) >= L.versionEveryMs) addVersion(next, "edits", at);
        return toSummary(byId(id));
      });
    },

    /** Snapshot the stored content if it is not already a version (before it gets replaced). */
    checkpoint(ownerId, id, cause, at) {
      return tx(() => {
        const row = owned(ownerId, id);
        if (!row) return null;
        if (row.deleted_at) return { deleted: true };
        if (row.versioned_revision === row.revision) return { version: null };
        return { version: toVersion(addVersion(row, cause, at), row.revision) };
      });
    },

    /** Link a stored picture to a deck. */
    linkAsset(ownerId, id, { sha256, mediaType, size, at }) {
      const row = owned(ownerId, id);
      if (!row) return null;
      if (row.deleted_at) return "deleted";
      const info = q("INSERT OR IGNORE INTO deck_assets (deck_id, sha256, media_type, size, created_at) VALUES (?, ?, ?, ?, ?)").run(
        id,
        sha256,
        mediaType,
        size,
        at,
      );
      return info.changes ? "linked" : "exists";
    },

    assetLinked(ownerId, id, sha256) {
      const r = q(
        `SELECT a.media_type, a.size FROM deck_assets a JOIN decks d ON d.id = a.deck_id
         WHERE a.deck_id = ? AND d.owner_id = ? AND a.sha256 = ?`,
      ).get(id, ownerId, sha256);
      return r ? { mediaType: r.media_type, size: r.size } : null;
    },

    /** Of `shas`, those not linked to the deck (all of them if the deck is not owned). */
    missingAssets(ownerId, id, shas) {
      return shas.filter((sha) => !decks.assetLinked(ownerId, id, sha));
    },

    /** Total bytes of the given linked pictures. */
    linkedBytes(ownerId, id, shas) {
      let total = 0;
      for (const sha of shas) total += decks.assetLinked(ownerId, id, sha)?.size || 0;
      return total;
    },

    /**
     * Rename from the list (US4): the title lives in the content too, so both change and
     * the revision moves on (an editor open elsewhere will see a conflict, never a silent loss).
     */
    rename(ownerId, id, title, at) {
      return tx(() => {
        const row = owned(ownerId, id);
        if (!row) return null;
        if (row.deleted_at) return { deleted: true };
        if (row.title === title) return toSummary(row);
        const content = decompress(row.content);
        const gz = compress(JSON.stringify({ ...content, title }));
        q("UPDATE decks SET title = ?, content = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(title, gz, at, id);
        return toSummary(byId(id));
      });
    },

    /** An independent copy (FR-012): own id, own history, its own picture links. Idempotent by clientRef. */
    duplicate(ownerId, id, { clientRef, at }) {
      return tx(() => {
        const row = owned(ownerId, id);
        if (!row) return null;
        if (row.deleted_at) return { deleted: true };
        const existing = q("SELECT * FROM decks WHERE owner_id = ? AND client_ref = ?").get(ownerId, clientRef);
        if (existing) return { summary: toSummary(existing), created: false };
        const title = `${row.title} (copy)`.slice(0, 200);
        const gz = compress(JSON.stringify({ ...decompress(row.content), title }));
        const copyId = crypto.randomUUID();
        q(
          `INSERT INTO decks (id, owner_id, client_ref, title, content, content_size, slide_count, template_id, revision,
             thumbnail_sha, thumbnail_source_sha, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        ).run(copyId, ownerId, clientRef, title, gz, row.content_size, row.slide_count, row.template_id, row.thumbnail_sha, row.thumbnail_source_sha, at, at);
        q(
          `INSERT INTO deck_assets (deck_id, sha256, media_type, size, created_at)
           SELECT ?, sha256, media_type, size, ? FROM deck_assets WHERE deck_id = ?`,
        ).run(copyId, at, id);
        addVersion(byId(copyId), "created", at);
        return { summary: toSummary(byId(copyId)), created: true };
      });
    },

    /** Move to Recently deleted (idempotent). Returns { summary, changed }. */
    softDelete(ownerId, id, at) {
      const row = owned(ownerId, id);
      if (!row) return null;
      if (row.deleted_at) return { summary: toSummary(row), changed: false };
      q("UPDATE decks SET deleted_at = ? WHERE id = ?").run(at, id);
      return { summary: toSummary(byId(id)), changed: true };
    },

    /** Back from Recently deleted (idempotent). Returns { summary, changed }. */
    restore(ownerId, id) {
      const row = owned(ownerId, id);
      if (!row) return null;
      if (!row.deleted_at) return { summary: toSummary(row), changed: false };
      q("UPDATE decks SET deleted_at = NULL WHERE id = ?").run(id);
      return { summary: toSummary(byId(id)), changed: true };
    },

    /**
     * System job (no owner): remove decks deleted before `olderThan`, with their versions and
     * picture links. Returns the purged decks (id, owner) for statistics.
     */
    purgeDeleted(olderThan) {
      return tx(() => {
        const rows = q("SELECT id, owner_id FROM decks WHERE deleted_at IS NOT NULL AND deleted_at < ?").all(olderThan);
        const del = q("DELETE FROM decks WHERE id = ?");
        for (const r of rows) del.run(r.id); // versions and picture links cascade
        return rows.map((r) => ({ id: r.id, ownerId: r.owner_id }));
      });
    },

    /** Every blob hash still in use (pictures of any deck or version, thumbnails). */
    allReferencedShas() {
      const set = new Set(q("SELECT DISTINCT sha256 FROM deck_assets").all().map((r) => r.sha256));
      for (const r of q("SELECT DISTINCT thumbnail_sha FROM decks WHERE thumbnail_sha IS NOT NULL").all()) set.add(r.thumbnail_sha);
      return set;
    },

    /** Thumbnail blob + the hash of the page it was rendered from (research R11). */
    thumbnail(ownerId, id) {
      const r = q("SELECT thumbnail_sha, thumbnail_source_sha, deleted_at FROM decks WHERE id = ? AND owner_id = ?").get(id, ownerId);
      return r ? { sha256: r.thumbnail_sha, sourceSha: r.thumbnail_source_sha, deleted: Boolean(r.deleted_at) } : null;
    },

    setThumbnail(ownerId, id, { sha256, sourceSha }) {
      return q("UPDATE decks SET thumbnail_sha = ?, thumbnail_source_sha = ? WHERE id = ? AND owner_id = ?").run(sha256, sourceSha, id, ownerId).changes > 0;
    },

    /** One version with its content, for preview (FR-016). */
    version(ownerId, id, versionId) {
      const row = owned(ownerId, id);
      if (!row) return null;
      const v = q("SELECT * FROM deck_versions WHERE id = ? AND deck_id = ?").get(versionId, id);
      return v ? { version: toVersion(v, row.revision), content: decompress(v.content) } : null;
    },

    /**
     * Make a version current again (research R7). The state being replaced is kept first
     * (before_restore) unless it already is a version; a "restored" version records the
     * result. Nothing is ever removed by a restore (FR-017).
     */
    restoreVersion(ownerId, id, versionId, { baseRevision, at }) {
      return tx(() => {
        const row = owned(ownerId, id);
        if (!row) return null;
        const v = q("SELECT * FROM deck_versions WHERE id = ? AND deck_id = ?").get(versionId, id);
        if (!v) return null;
        if (row.deleted_at) return { deleted: true };
        if (row.revision !== baseRevision) return { conflict: row.revision };
        if (row.versioned_revision !== row.revision) addVersion(row, "before_restore", at);
        const content = decompress(v.content);
        q(
          `UPDATE decks SET content = ?, content_size = ?, slide_count = ?, template_id = ?, title = ?,
             revision = revision + 1, updated_at = ? WHERE id = ?`,
        ).run(v.content, Buffer.byteLength(JSON.stringify(content)), v.slide_count, content.templateId || row.template_id, v.title, at, id);
        addVersion(byId(id), "restored", at, { fromVersionId: v.id, fromCreatedAt: v.created_at });
        return { summary: toSummary(byId(id)), content };
      });
    },

    versions(ownerId, id) {
      const row = owned(ownerId, id);
      if (!row) return null;
      return q("SELECT * FROM deck_versions WHERE deck_id = ? ORDER BY created_at DESC, rowid DESC")
        .all(id)
        .map((v) => toVersion(v, row.revision));
    },
  };

  return { decks, tx, toSummary, toVersion, owned, byId, addVersion, limits: L };
}

module.exports = { createDecks, DEFAULT_LIMITS };
