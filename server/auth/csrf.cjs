/**
 * Cross-site request protection for cookie-authenticated requests (research R3):
 * every state-changing request must carry X-StoryMotion-Request: 1 (other sites
 * cannot add it without a CORS preflight, which we never grant) and come from an
 * allowed Origin.
 */
const SAFE_METHODS = new Set(["GET", "HEAD"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** null when the request is acceptable, otherwise the refusal reason "csrf". */
function checkCsrf(req, allowedOrigins) {
  if (SAFE_METHODS.has(req.method)) return null;
  if (req.headers["x-storymotion-request"] !== "1") return "csrf";
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins.includes(origin)) return "csrf";
  return null;
}

/** True for http(s)://127.0.0.1, localhost or [::1] on any port. */
function isLoopbackOrigin(origin) {
  try {
    return LOOPBACK_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

module.exports = { checkCsrf, isLoopbackOrigin };
