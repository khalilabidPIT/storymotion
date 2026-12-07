/**
 * Template routes (005-admin-templates, contracts/http-api.md).
 *
 *   For everyone signed in: the picker list, one published version, and the public pictures
 *   (logos and previews of published versions only). Never a guide, a source or a draft.
 *   For admins (access "admin", enforced by the router before any body is read): upload,
 *   draft editing, AI style guide, pictures, publish / discard / unpublish / republish,
 *   source replace and download, built-in visibility. Every change goes through the
 *   templates service, which re-checks the admin inside the write and records the trail.
 *
 * "Try it with AI" (POST …/draft/sample) lives in routes/ai.cjs with the other AI streams.
 */
const { sendJson } = require("../router.cjs");
const { TemplateInvalid, TemplateRefused, TemplateNotFound, TemplateUnavailable } = require("../templates/errors.cjs");
const { LIMITS } = require("../templates/service.cjs");

const MESSAGES = {
  last_template: "At least one template must always be available.",
  conflict: "Someone else changed this template since you opened it.",
  name_taken: "Another template already has this name.",
  forbidden: "You're no longer an admin.",
  incomplete: "Give the template a name and colours before publishing.",
  nothing_to_fall_back_to: "This template has never been published: there is nothing to go back to.",
  not_published: "This template is not published.",
  not_unpublished: "This template is not unpublished.",
  no_draft: "There are no unpublished changes.",
  not_found: "This template does not exist.",
  // 012-template-layouts
  invalid_layouts: "A layout needs a unique name (60 characters at most), a purpose of 300 characters at most and known content kinds.",
  layouts_incomplete: "No visible layout can open a deck or carry ordinary content: generation will use the generic layouts for those slides.",
  not_pptx: "Only templates made from a PowerPoint have a layout library.",
};

/** Turn a service error into the contract reply; anything else goes to the router (502/503). */
function answerError(res, e) {
  if (e instanceof TemplateInvalid) return sendJson(res, e.status, { error: e.code, message: e.message !== e.code ? e.message : undefined });
  if (e instanceof TemplateNotFound) return sendJson(res, 404, { error: e.code, message: MESSAGES[e.code] });
  if (e instanceof TemplateRefused) {
    const status = e.code === "forbidden" ? 403 : ["incomplete", "nothing_to_fall_back_to", "not_published", "not_unpublished", "invalid_layouts", "not_pptx"].includes(e.code) ? 400 : 409;
    return sendJson(res, status, { error: e.code, message: MESSAGES[e.code], ...(e.code === "conflict" && e.latest ? { latest: e.latest } : {}), ...(e.detail || {}) });
  }
  if (e instanceof TemplateUnavailable) return sendJson(res, 502, { error: e.code, message: e.message });
  throw e; // AuditUnavailable → 503 in the router
}

/** Run a handler and answer service errors per the contract. */
const guarded = (fn) => async (ctx) => {
  try {
    await fn(ctx);
  } catch (e) {
    if (ctx.res.headersSent || ctx.res.destroyed) return;
    return answerError(ctx.res, e);
  }
};

/** A header that the browser sent with encodeURIComponent. */
function headerText(req, name) {
  const raw = req.headers[name];
  if (typeof raw !== "string" || !raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Abort slow work when the browser goes away. */
function abortOnClose(res) {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

function sendFile(res, { bytes, mediaType }, extra = {}) {
  res.writeHead(200, {
    "content-type": mediaType,
    "content-length": bytes.length,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox",
    ...extra,
  });
  res.end(bytes);
}

const revisionOf = (body) => (body && Number.isInteger(body.baseRevision) ? body.baseRevision : -1);

function templateRoutes({ templates }) {
  const actorOf = (user) => ({ id: user.id });
  const UPLOAD_LIMIT = LIMITS.fileBytes;

  return [
    // ---------------------------------------------------------------- everyone
    {
      method: "GET",
      path: "/api/templates",
      handler: ({ res }) => sendJson(res, 200, { templates: templates.publicList() }),
    },
    {
      method: "GET",
      path: "/api/templates/:id/versions/:version",
      handler: ({ res, params }) => {
        const v = /^\d{1,9}$/.test(params.version) ? Number(params.version) : NaN;
        const template = templates.publicVersion(params.id, v);
        if (!template) return sendJson(res, 404, { error: "not_found" });
        sendJson(res, 200, { template });
      },
    },
    {
      method: "GET",
      path: "/api/templates/:id/files/:sha",
      handler: ({ res, params }) => {
        const file = templates.publicFile(params.id, params.sha);
        if (!file) return sendJson(res, 404, { error: "not_found" });
        sendFile(res, file, { "cache-control": "private, max-age=31536000, immutable" });
      },
    },

    // ---------------------------------------------------------------- admins
    {
      method: "GET",
      path: "/api/admin/templates",
      access: "admin",
      handler: ({ res }) => sendJson(res, 200, templates.adminList()),
    },
    {
      method: "POST",
      path: "/api/admin/templates",
      access: "admin",
      body: "raw",
      bodyLimit: UPLOAD_LIMIT,
      tooLarge: "too_large",
      handler: guarded(async ({ req, res, user, body, capability }) => {
        const template = await templates.upload({ actor: actorOf(user), file: body, fileName: headerText(req, "x-file-name"), capability, signal: abortOnClose(res) });
        sendJson(res, 201, { template });
      }),
    },
    {
      method: "GET",
      path: "/api/admin/templates/:id",
      access: "admin",
      handler: guarded(({ res, params }) => sendJson(res, 200, { template: templates.adminGet(params.id) })),
    },
    {
      method: "PUT",
      path: "/api/admin/templates/:id/draft",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        const template = templates.saveDraft({ actor: actorOf(user), id: params.id, baseRevision: revisionOf(body), look: body && body.look, guide: body && body.guide, ...(body && body.layouts !== undefined ? { layouts: body.layouts } : {}), capability });
        sendJson(res, 200, { template });
      }),
    },
    {
      // 012-template-layouts: build (or rebuild) the draft's layout library, in the background.
      method: "POST",
      path: "/api/admin/templates/:id/draft/layouts",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        sendJson(res, 202, { template: templates.buildLayouts({ actor: actorOf(user), id: params.id, baseRevision: revisionOf(body), capability }) });
      }),
    },
    {
      method: "DELETE",
      path: "/api/admin/templates/:id/draft",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        sendJson(res, 200, { template: templates.discard({ actor: actorOf(user), id: params.id, baseRevision: revisionOf(body), capability }) });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/draft/guide",
      access: "admin",
      handler: guarded(async ({ res, params, user, body, capability }) => {
        const template = await templates.draftGuide({ actor: actorOf(user), id: params.id, baseRevision: revisionOf(body), capability, signal: abortOnClose(res) });
        sendJson(res, 200, { template });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/draft/pictures",
      access: "admin",
      body: "raw",
      bodyLimit: LIMITS.pictureBytes,
      tooLarge: "too_large",
      handler: guarded(({ req, res, params, user, body, capability }) => {
        const role = String(req.headers["x-picture-role"] || "preview");
        sendJson(res, 201, templates.addPicture({ actor: actorOf(user), id: params.id, bytes: body, role, capability }));
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/draft/sample-previews",
      access: "admin",
      bodyLimit: LIMITS.sampleHtmlBytes + 100000,
      tooLarge: "too_large",
      handler: guarded(async ({ res, params, user, body, capability }) => {
        const out = await templates.captureSamplePreviews({ actor: actorOf(user), id: params.id, html: body && body.html, capability, signal: abortOnClose(res) });
        sendJson(res, 201, out);
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/draft/source",
      access: "admin",
      body: "raw",
      bodyLimit: UPLOAD_LIMIT,
      tooLarge: "too_large",
      handler: guarded(async ({ req, res, params, user, body, capability }) => {
        const raw = String(req.headers["x-base-revision"] || "");
        const baseRevision = /^\d{1,9}$/.test(raw) ? Number(raw) : -1;
        const template = await templates.replaceSource({ actor: actorOf(user), id: params.id, baseRevision, file: body, fileName: headerText(req, "x-file-name"), capability, signal: abortOnClose(res) });
        sendJson(res, 200, { template });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/publish",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        sendJson(res, 200, { template: templates.publish({ actor: actorOf(user), id: params.id, baseRevision: revisionOf(body), confirmLayouts: !!(body && body.confirmLayouts === true), capability }) });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/unpublish",
      access: "admin",
      handler: guarded(({ res, params, user, capability }) => {
        sendJson(res, 200, { template: templates.unpublish({ actor: actorOf(user), id: params.id, capability }) });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/:id/republish",
      access: "admin",
      handler: guarded(({ res, params, user, capability }) => {
        sendJson(res, 200, { template: templates.republish({ actor: actorOf(user), id: params.id, capability }) });
      }),
    },
    {
      method: "GET",
      path: "/api/admin/templates/:id/source",
      access: "admin",
      handler: guarded(({ res, params }) => {
        const file = templates.sourceFile(params.id);
        const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
        sendFile(res, file, {
          "cache-control": "no-store",
          "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        });
      }),
    },
    {
      method: "GET",
      path: "/api/admin/templates/:id/files/:sha",
      access: "admin",
      handler: guarded(({ res, params }) => {
        const file = templates.adminFile(params.id, params.sha);
        if (!file || /html|presentation/.test(file.mediaType)) return sendJson(res, 404, { error: "not_found" });
        sendFile(res, file, { "cache-control": "private, max-age=31536000, immutable" });
      }),
    },
    {
      method: "POST",
      path: "/api/admin/templates/builtin/:id/visibility",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        sendJson(res, 200, { builtin: templates.setBuiltinHidden({ actor: actorOf(user), id: params.id, hidden: body && body.hidden, capability }) });
      }),
    },
    // A built-in's style guide (009-faithful-futuristic-import, contracts/http-api.md).
    {
      method: "GET",
      path: "/api/admin/templates/:id/builtin-guide",
      access: "admin",
      handler: guarded(({ res, params }) => sendJson(res, 200, templates.builtinGuide(params.id))),
    },
    {
      method: "PUT",
      path: "/api/admin/templates/:id/builtin-guide",
      access: "admin",
      handler: guarded(({ res, params, user, body, capability }) => {
        const guide = body && Object.prototype.hasOwnProperty.call(body, "guide") ? body.guide : undefined;
        sendJson(res, 200, templates.setBuiltinGuide({ actor: actorOf(user), id: params.id, guide: guide === undefined ? "" : guide, capability }));
      }),
    },
  ];
}

module.exports = { templateRoutes, answerError, MESSAGES };
