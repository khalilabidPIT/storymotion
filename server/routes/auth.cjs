/**
 * Sign-in routes (contracts/http-api.md). Public: providers, local sign-in, sign-out.
 * Signed-in: me. Provider-specific routes are added only for the active provider.
 */
const { AuthError } = require("../auth/errors.cjs");
const { createRateLimiter } = require("../auth/rate-limit.cjs");
const { sessionCookie, clearedCookie, readToken } = require("../auth/sessions.cjs");
const { sendJson } = require("../router.cjs");

function authRoutes({ auth, provider, config }) {
  const limiter = createRateLimiter({ limit: config.signInRatePerMinute, now: config.now });

  const routes = [
    {
      method: "GET",
      path: "/api/auth/providers",
      access: "public",
      handler: ({ res }) => sendJson(res, 200, provider.describe(config)),
    },
    {
      method: "GET",
      path: "/api/auth/me",
      access: "user",
      handler: ({ res, user }) => sendJson(res, 200, { user }),
    },
    {
      method: "POST",
      path: "/api/auth/sign-out",
      access: "public",
      handler({ req, res, capability, secure }) {
        const userId = auth.endSession(readToken(req));
        if (userId) auth.recordEvent({ type: "sign_out", userId, capability, outcome: "ok" });
        res.writeHead(204, { "set-cookie": clearedCookie({ secure }), "cache-control": "no-store" });
        res.end();
      },
    },
  ];

  if (provider.kind === "picker") {
    routes.push({
      method: "POST",
      path: `/api/auth/${provider.id}/sign-in`,
      access: "public",
      async handler({ req, res, body, capability, secure }) {
        const retryAfter = limiter.hit(`${req.socket.remoteAddress}|${provider.id}`);
        if (retryAfter) {
          auth.recordEvent({ type: "sign_in_refused", capability, outcome: "refused", reason: "rate_limited" });
          return sendJson(res, 429, { error: "rate_limited" }, { "retry-after": String(retryAfter) });
        }
        let identity;
        try {
          identity = await provider.signIn({ body, origin: req.headers.origin, config });
        } catch (e) {
          if (e instanceof AuthError) {
            auth.recordEvent({ type: "sign_in_refused", capability, outcome: "refused", reason: e.reason });
          }
          throw e;
        }
        const { user, token, maxAgeMs } = auth.completeSignIn(identity, { userAgent: req.headers["user-agent"], capability });
        sendJson(res, 200, { user }, { "set-cookie": sessionCookie(token, { secure, maxAgeMs }) });
      },
    });
  }

  return routes;
}

module.exports = { authRoutes };
