/**
 * Sign-in attempt limiter (FR-027, research R8): a fixed one-minute window per key
 * (client address + provider). In memory: one server process in local development.
 */
function createRateLimiter({ limit, windowMs = 60000, now = () => Date.now() }) {
  const windows = new Map();

  /** Count one attempt; returns 0 when allowed, else the seconds to wait. */
  function hit(key) {
    const t = now();
    if (windows.size > 1000) {
      for (const [k, w] of windows) if (t - w.start >= windowMs) windows.delete(k);
    }
    let w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      w = { start: t, count: 0 };
      windows.set(key, w);
    }
    w.count += 1;
    if (w.count > limit) return Math.max(1, Math.ceil((w.start + windowMs - t) / 1000));
    return 0;
  }

  return { hit };
}

module.exports = { createRateLimiter };
