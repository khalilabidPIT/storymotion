/**
 * Route table + access enforcement (research R6, contracts/http-api.md).
 *
 * Every route declares { method, path, access, bodyLimit, body?, handler }; access defaults
 * to "user". A path may contain `:name` segments (002-workspace, research R9): values must
 * match [A-Za-z0-9_-]{1,64} and reach the handler as `params`; exact paths win. A route
 * with `body: "raw"` receives the request body as a Buffer instead of parsed JSON. The session, the role and CSRF are checked BEFORE the request body is
 * read, so an anonymous upload is refused without being received. Each refusal is
 * recorded once as an access event; if recording fails, the request is refused (503).
 */
const log = require("./log.cjs");
const { checkCsrf } = require("./auth/csrf.cjs");
const { AuthError, AuditUnavailable } = require("./auth/errors.cjs");
const { clearedCookie, isSecure } = require("./auth/sessions.cjs");

const DEFAULT_BODY_LIMIT = 1000000; // 1 MB unless a route says otherwise

function sendJson(res, status, body, headers = {}) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

/**
 * Refuse before the body is used: nothing is buffered or parsed. The rest of the upload
 * is discarded as it arrives and the refusal is sent once it has, because answering
 * mid-upload makes Node close the socket and the client can lose the refusal itself.
 * An upload beyond `limit` is cut off instead.
 */
function refuse(req, res, status, error, headers = {}, limit = DEFAULT_BODY_LIMIT) {
  const reply = () => sendJson(res, status, { error }, headers);
  if (req.readableEnded) return reply();
  let discarded = 0;
  req.on("data", (c) => {
    discarded += c.length;
    if (discarded > limit) req.destroy();
  });
  req.on("end", reply);
  req.on("error", () => {});
  req.resume();
}

class BodyTooLarge extends Error {}

const PARAM_VALUE = /^[A-Za-z0-9_-]{1,64}$/;

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        // Keep draining so the 413 reaches the client (answering mid-upload resets the
        // socket); a body far beyond the limit is cut off instead.
        tooLarge = true;
        chunks.length = 0;
        if (size > limit * 4 + 1000000) {
          reject(new BodyTooLarge("request body too large"));
          req.destroy();
        }
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => (tooLarge ? reject(new BodyTooLarge("request body too large")) : resolve(Buffer.concat(chunks))));
    req.on("error", reject);
  });
}

/**
 * The upload body (009): `content-type: application/vnd.storymotion.upload`, then
 *   4 bytes   length N of the JSON part (unsigned, big-endian)
 *   N bytes   the JSON object (UTF-8)
 *   the rest  the file's bytes
 * It replaces a base64 string in JSON for big files. Parsed into { ...json, fileBuffer }.
 */
const UPLOAD_TYPE = "application/vnd.storymotion.upload";

function isUpload(req) {
  return String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() === UPLOAD_TYPE;
}

function parseUpload(raw) {
  if (raw.length < 4) return null;
  const n = raw.readUInt32BE(0);
  if (n > raw.length - 4) return null;
  let json;
  try {
    json = n ? JSON.parse(raw.subarray(4, 4 + n).toString("utf8")) : {};
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  return { ...json, fileBuffer: raw.subarray(4 + n) };
}

function normalizeRoutes(routes) {
  const seen = new Set();
  return routes.map((r) => {
    const route = { access: "user", bodyLimit: DEFAULT_BODY_LIMIT, body: "json", ...r };
    if (!["public", "user", "admin"].includes(route.access)) throw new Error(`bad access level for ${route.path}`);
    if (route.body !== "json" && route.body !== "raw") throw new Error(`bad body kind for ${route.path}`);
    route.segments = route.path.includes(":") ? route.path.split("/") : null;
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) throw new Error(`duplicate route ${key}`);
    seen.add(key);
    return Object.freeze({ ...route, key });
  });
}

function createRouter({ routes: rawRoutes, auth, config }) {
  const routes = normalizeRoutes(rawRoutes);
  const exact = routes.filter((r) => !r.segments);
  const patterns = routes.filter((r) => r.segments);
  // An unknown path is drained up to the largest upload any route accepts, so a newer app
  // talking to an older server gets its 404 instead of a reset connection ("Failed to fetch").
  const largestBody = Math.max(DEFAULT_BODY_LIMIT, ...routes.map((r) => r.bodyLimit));

  /** Find the route for a request; returns { route, params } or null. */
  function match(method, pathname) {
    const route = exact.find((r) => r.method === method && r.path === pathname);
    if (route) return { route, params: {} };
    const parts = pathname.split("/");
    for (const r of patterns) {
      if (r.method !== method || r.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length && ok; i++) {
        const seg = r.segments[i];
        if (seg.startsWith(":")) {
          if (PARAM_VALUE.test(parts[i])) params[seg.slice(1)] = parts[i];
          else ok = false;
        } else ok = seg === parts[i];
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  async function handle(req, res) {
    const url = new URL(req.url || "/", "http://localhost");
    const found = match(req.method, url.pathname);
    if (!found) return refuse(req, res, 404, "not found", {}, largestBody);
    const { route, params } = found;
    const capability = route.key;
    const secure = isSecure(req);

    try {
      const csrf = checkCsrf(req, config.allowedOrigins);
      if (csrf) {
        auth.recordEvent({ type: "access_denied", capability, outcome: "refused", reason: "csrf" });
        return refuse(req, res, 403, "csrf", {}, route.bodyLimit);
      }

      let user = null;
      let session = null;
      if (route.access !== "public") {
        const who = auth.resolveRequest(req);
        if (who.reason) {
          auth.recordEvent({
            type: who.reason === "session_expired" ? "session_expired" : "access_denied",
            userId: who.userId || null,
            capability,
            outcome: "refused",
            reason: who.reason,
          });
          const headers = who.hadToken ? { "set-cookie": clearedCookie({ secure }) } : {};
          return refuse(req, res, 401, who.reason, headers, route.bodyLimit);
        }
        if (route.access === "admin" && who.user.role !== "admin") {
          auth.recordEvent({ type: "access_denied", userId: who.user.id, capability, outcome: "refused", reason: "forbidden" });
          return refuse(req, res, 403, "forbidden", {}, route.bodyLimit);
        }
        user = who.user;
        session = who.session;
      }

      let body = null;
      if (req.method !== "GET" && req.method !== "HEAD") {
        const raw = await readBody(req, route.bodyLimit);
        if (route.body === "raw") body = raw;
        else if (isUpload(req)) {
          // A JSON body plus one file, sent as bytes (009: a 400 MB PowerPoint cannot be a
          // base64 string in the browser). The file reaches the handler as body.fileBuffer.
          body = parseUpload(raw);
          if (!body) return sendJson(res, 400, { error: "invalid upload body" });
        } else {
          try {
            body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
          } catch {
            return sendJson(res, 400, { error: "invalid JSON body" });
          }
        }
      }
      await route.handler({ req, res, url, params, user, session, body, capability, secure });
    } catch (e) {
      if (e instanceof AuditUnavailable) return sendJson(res, 503, { error: "audit_unavailable" });
      if (e instanceof AuthError) return sendJson(res, e.status, { error: e.reason, message: e.message });
      // A route may name its own code for this (005: templates answer "too_large").
      if (e instanceof BodyTooLarge) return sendJson(res, 413, { error: route.tooLarge || "request body too large" });
      if (res.destroyed || res.headersSent) return; // the browser cancelled, or a stream already started
      log.warn("request_failed", { capability, error: e });
      // 502 keeps the existing client behaviour (e.g. the interview falls back offline).
      sendJson(res, 502, { error: e.message });
    }
  }

  return { handle, routes };
}

module.exports = { createRouter, sendJson, DEFAULT_BODY_LIMIT, UPLOAD_TYPE, parseUpload };
