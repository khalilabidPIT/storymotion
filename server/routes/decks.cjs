/**
 * Saved presentations API (002-workspace, contracts/http-api.md).
 *
 * Ownership (research R10): every lookup goes through store.decks with the signed-in
 * person's id; a deck that is missing or belongs to someone else answers 404 not_found,
 * for every role (admins included). No access-log events here; significant actions append
 * a silent usage event (R12, FR-027). Logs and usage details never contain deck content.
 */
const log = require("../log.cjs");
const { HashMismatch } = require("../store/blobs.cjs");
const { sendJson } = require("../router.cjs");
const content = require("../decks/content.cjs");
const { createThumbnailer } = require("../decks/thumbnails.cjs");
const { sha256Hex } = require("../store/blobs.cjs");

const SHA = /^[0-9a-f]{64}$/;
const CLIENT_REF = /^[A-Za-z0-9_-]{8,64}$/;

function deckRoutes({ store, config, thumbnailer = createThumbnailer({ store }) }) {
  const limits = config.decks;
  const now = () => new Date(config.now()).toISOString();
  const contentBodyLimit = limits.contentMaxBytes + 4 * 1024 * 1024;

  const notFound = (res) => sendJson(res, 404, { error: "not_found" });
  const gone = (res) => sendJson(res, 410, { error: "deleted" });

  /** Map content-rule errors to the contract's responses. */
  const guarded = (handler) => async (ctx) => {
    try {
      await handler(ctx);
    } catch (e) {
      if (e instanceof content.Invalid) return sendJson(ctx.res, 400, { error: "invalid", message: e.message });
      if (e instanceof content.TooLarge) return sendJson(ctx.res, 413, { error: "too_large", what: e.what, message: e.message });
      throw e;
    }
  };

  /** Validate client content and make the stored form. The content's title is the deck title. */
  function prepare(raw) {
    const title = content.cleanTitle(raw && typeof raw.title === "string" && raw.title.trim() ? raw.title : "Untitled presentation");
    const v = content.validateContent({ ...raw, title }, limits);
    return { ...v, title, gz: content.compress(v.json) };
  }

  return [
    {
      method: "GET",
      path: "/api/decks",
      handler: ({ res, url, user }) => {
        const deleted = url.searchParams.get("deleted") === "1";
        sendJson(res, 200, { decks: store.decks.list(user.id, { q: url.searchParams.get("q") || "", deleted }), trashDays: limits.trashDays });
      },
    },
    {
      method: "POST",
      path: "/api/decks",
      bodyLimit: contentBodyLimit,
      handler: guarded(({ res, user, body }) => {
        if (!CLIENT_REF.test(String(body.clientRef || ""))) throw new content.Invalid("clientRef is required");
        const cause = body.cause === "imported" ? "imported" : "created";
        const raw = { ...body.content, ...(typeof body.title === "string" && body.title.trim() ? { title: body.title } : {}) };
        const v = prepare(raw);
        content.checkTotalSize(v.size, v.refs.reduce((n, r) => n + r.size, 0), limits);
        const at = now();
        const { summary, created } = store.decks.create(user.id, {
          clientRef: body.clientRef,
          title: v.title,
          content: v.gz,
          contentSize: v.size,
          slideCount: v.slideCount,
          templateId: v.templateId,
          cause,
          at,
        });
        if (created) {
          const type = cause === "imported" ? "deck_imported" : "deck_created";
          store.usage.record({ type, userId: user.id, deckId: summary.id, detail: { slideCount: v.slideCount, bytes: v.size, pictures: v.refs.length }, at });
          log.info(type, { deckId: summary.id, slideCount: v.slideCount, bytes: v.size });
        }
        // Pictures cannot be uploaded before the deck exists: list the ones still missing.
        const missing = store.decks.missingAssets(user.id, summary.id, v.refs.map((r) => r.sha256));
        sendJson(res, created ? 201 : 200, { deck: summary, missing });
      }),
    },
    {
      method: "GET",
      path: "/api/decks/:id",
      handler: ({ res, user, params }) => {
        const deck = store.decks.get(user.id, params.id);
        if (!deck) return notFound(res);
        sendJson(res, 200, { deck: deck.summary, content: content.decompress(deck.content) });
      },
    },
    {
      method: "PUT",
      path: "/api/decks/:id",
      bodyLimit: contentBodyLimit,
      handler: guarded(({ res, user, params, body }) => {
        const current = store.decks.summary(user.id, params.id);
        if (!current) return notFound(res);
        if (current.deletedAt) return gone(res);
        if (!Number.isInteger(body.baseRevision)) throw new content.Invalid("baseRevision is required");
        const checkpoint = body.checkpoint === "generated" || body.checkpoint === "edits" ? body.checkpoint : undefined;
        const v = prepare(body.content);
        const shas = v.refs.map((r) => r.sha256);
        const missing = store.decks.missingAssets(user.id, params.id, shas);
        if (missing.length) return sendJson(res, 400, { error: "missing_assets", missing });
        content.checkTotalSize(v.size, store.decks.linkedBytes(user.id, params.id, shas), limits);
        const at = now();
        const r = store.decks.save(user.id, params.id, {
          baseRevision: body.baseRevision,
          content: v.gz,
          contentSize: v.size,
          slideCount: v.slideCount,
          templateId: v.templateId,
          title: v.title,
          checkpoint,
          at,
        });
        if (!r) return notFound(res);
        if (r.deleted) return gone(res);
        if (r.conflict !== undefined) return sendJson(res, 409, { error: "conflict", revision: r.conflict });
        if (checkpoint === "generated") {
          store.usage.record({ type: "deck_generated", userId: user.id, deckId: r.id, detail: { slideCount: v.slideCount, keptCount: v.keptCount, bytes: v.size, ...(v.layoutCounts ? { templateId: v.templateId, ...v.layoutCounts } : {}) }, at });
          log.info("deck_generated", { deckId: r.id, slideCount: v.slideCount });
        }
        sendJson(res, 200, { deck: r });
      }),
    },
    {
      method: "PATCH",
      path: "/api/decks/:id",
      handler: guarded(({ res, user, params, body }) => {
        const title = content.cleanTitle(body.title);
        const r = store.decks.rename(user.id, params.id, title, now());
        if (!r) return notFound(res);
        if (r.deleted) return gone(res);
        sendJson(res, 200, { deck: r });
      }),
    },
    {
      method: "POST",
      path: "/api/decks/:id/duplicate",
      handler: guarded(({ res, user, params, body }) => {
        if (!CLIENT_REF.test(String(body.clientRef || ""))) throw new content.Invalid("clientRef is required");
        const at = now();
        const r = store.decks.duplicate(user.id, params.id, { clientRef: body.clientRef, at });
        if (!r) return notFound(res);
        if (r.deleted) return gone(res);
        if (r.created) {
          store.usage.record({ type: "deck_duplicated", userId: user.id, deckId: r.summary.id, detail: { from: params.id, slideCount: r.summary.slideCount }, at });
          log.info("deck_duplicated", { deckId: r.summary.id, from: params.id });
        }
        sendJson(res, r.created ? 201 : 200, { deck: r.summary });
      }),
    },
    {
      method: "DELETE",
      path: "/api/decks/:id",
      handler: ({ res, user, params }) => {
        const at = now();
        const r = store.decks.softDelete(user.id, params.id, at);
        if (!r) return notFound(res);
        if (r.changed) {
          store.usage.record({ type: "deck_deleted", userId: user.id, deckId: params.id, at });
          log.info("deck_deleted", { deckId: params.id });
        }
        sendJson(res, 200, { deck: r.summary });
      },
    },
    {
      method: "POST",
      path: "/api/decks/:id/restore",
      handler: ({ res, user, params }) => {
        const r = store.decks.restore(user.id, params.id);
        if (!r) return notFound(res);
        if (r.changed) {
          store.usage.record({ type: "deck_restored", userId: user.id, deckId: params.id, at: now() });
          log.info("deck_restored", { deckId: params.id });
        }
        sendJson(res, 200, { deck: r.summary });
      },
    },
    {
      method: "PUT",
      path: "/api/decks/:id/assets/:sha",
      body: "raw",
      bodyLimit: limits.assetMaxBytes,
      handler: ({ req, res, user, params, body }) => {
        const deck = store.decks.summary(user.id, params.id);
        if (!deck) return notFound(res);
        if (deck.deletedAt) return gone(res);
        if (!SHA.test(params.sha)) return sendJson(res, 400, { error: "invalid", message: "the picture name must be its SHA-256" });
        const mediaType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
        if (!content.MEDIA_TYPES.has(mediaType)) return sendJson(res, 415, { error: "unsupported_type" });
        try {
          store.blobs.put(params.sha, body);
        } catch (e) {
          if (e instanceof HashMismatch) return sendJson(res, 400, { error: "hash_mismatch" });
          throw e;
        }
        const r = store.decks.linkAsset(user.id, params.id, { sha256: params.sha, mediaType, size: body.length, at: now() });
        if (r === null) return notFound(res);
        if (r === "deleted") return gone(res);
        sendJson(res, r === "linked" ? 201 : 200, { ok: true });
      },
    },
    {
      method: "GET",
      path: "/api/decks/:id/assets/:sha",
      handler: ({ res, user, params }) => {
        const linked = SHA.test(params.sha) ? store.decks.assetLinked(user.id, params.id, params.sha) : null;
        const bytes = linked ? store.blobs.get(params.sha) : null;
        if (!bytes) return notFound(res);
        const headers = {
          "content-type": linked.mediaType,
          "content-length": bytes.length,
          "cache-control": "private, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        };
        // An SVG opened directly must not run script in our origin.
        if (linked.mediaType === "image/svg+xml") headers["content-security-policy"] = "sandbox";
        res.writeHead(200, headers);
        res.end(bytes);
      },
    },
    {
      method: "POST",
      path: "/api/decks/:id/checkpoint",
      handler: ({ res, user, params }) => {
        const r = store.decks.checkpoint(user.id, params.id, "edits", now());
        if (!r) return notFound(res);
        if (r.deleted) return gone(res);
        sendJson(res, 200, { version: r.version });
      },
    },
    {
      method: "GET",
      path: "/api/decks/:id/versions",
      handler: ({ res, user, params }) => {
        const versions = store.decks.versions(user.id, params.id);
        if (!versions) return notFound(res);
        sendJson(res, 200, { versions });
      },
    },
    {
      method: "GET",
      path: "/api/decks/:id/versions/:versionId",
      handler: ({ res, user, params }) => {
        const v = store.decks.version(user.id, params.id, params.versionId);
        if (!v) return notFound(res);
        sendJson(res, 200, v);
      },
    },
    {
      method: "POST",
      path: "/api/decks/:id/versions/:versionId/restore",
      handler: guarded(({ res, user, params, body }) => {
        if (!Number.isInteger(body.baseRevision)) throw new content.Invalid("baseRevision is required");
        const at = now();
        const r = store.decks.restoreVersion(user.id, params.id, params.versionId, { baseRevision: body.baseRevision, at });
        if (!r) return notFound(res);
        if (r.deleted) return gone(res);
        if (r.conflict !== undefined) return sendJson(res, 409, { error: "conflict", revision: r.conflict });
        store.usage.record({ type: "version_restored", userId: user.id, deckId: params.id, detail: { slideCount: r.summary.slideCount }, at });
        log.info("version_restored", { deckId: params.id, versionId: params.versionId });
        sendJson(res, 200, { deck: r.summary, content: r.content });
      }),
    },
    {
      method: "PUT",
      path: "/api/decks/:id/thumbnail",
      bodyLimit: 30 * 1024 * 1024,
      handler: ({ res, user, params, body }) => {
        const t = store.decks.thumbnail(user.id, params.id);
        if (!t) return notFound(res);
        if (t.deleted) return gone(res);
        if (typeof body.html !== "string" || !body.html) return sendJson(res, 400, { error: "invalid", message: "html is required" });
        const sourceSha = sha256Hex(body.html);
        if (t.sourceSha === sourceSha && t.sha256) return sendJson(res, 200, { unchanged: true });
        thumbnailer.request({ ownerId: user.id, deckId: params.id, html: body.html, sourceSha });
        sendJson(res, 202, { queued: true });
      },
    },
    {
      method: "GET",
      path: "/api/decks/:id/thumbnail",
      handler: ({ res, user, params }) => {
        const t = store.decks.thumbnail(user.id, params.id);
        const png = t && t.sha256 ? store.blobs.get(t.sha256) : null;
        if (!png) return notFound(res);
        res.writeHead(200, { "content-type": "image/png", "content-length": png.length, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" });
        res.end(png);
      },
    },
  ];
}

module.exports = { deckRoutes };
