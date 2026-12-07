/**
 * Provider-independent auth core (contracts/identity-provider.md rule 1).
 *
 * A provider turns a sign-in attempt into an Identity; everything after that —
 * profile, session, access events — happens here, identically for every provider.
 */
const path = require("node:path");
const fs = require("node:fs");
const log = require("../log.cjs");
const { AuthError, AuditUnavailable } = require("./errors.cjs");
const sessions = require("./sessions.cjs");

const publicUser = (u) => ({ id: u.id, displayName: u.displayName, email: u.email, role: u.role });

/** Load the configured provider module from server/auth/providers/<id>.cjs. */
function loadProvider(config) {
  const id = config.authProvider;
  if (!id) throw new Error("No sign-in method is configured (STORYMOTION_AUTH_PROVIDER).");
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Invalid sign-in method "${id}".`);
  const file = path.join(__dirname, "providers", `${id}.cjs`);
  if (!fs.existsSync(file)) throw new Error(`Unknown sign-in method "${id}" (STORYMOTION_AUTH_PROVIDER).`);
  return require(file);
}

function createAuth({ config, store, provider }) {
  const iso = () => new Date(config.now()).toISOString();

  /** Append an access event (and mirror it to the log); refuse the action if that fails. */
  function recordEvent(event) {
    const full = { at: iso(), ...event };
    try {
      store.events.append(full);
    } catch (e) {
      log.error("audit_write_failed", { type: event.type, error: e });
      throw new AuditUnavailable(e);
    }
    log.info("access_event", {
      type: full.type,
      outcome: full.outcome,
      reason: full.reason || undefined,
      userId: full.userId || undefined,
      actor: full.actor || undefined,
      capability: full.capability || undefined,
    });
  }

  /**
   * Turn a provider Identity into a signed-in session.
   * Returns { user, token, maxAgeMs }; throws AuthError("disabled") for disabled people.
   */
  function completeSignIn(identity, { userAgent, capability } = {}) {
    const providerId = provider.id;
    const at = iso();
    let user = store.users.findBySubject(providerId, identity.subject);
    if (user && user.status === "disabled") {
      recordEvent({ type: "sign_in_refused", userId: user.id, capability, outcome: "refused", reason: "disabled" });
      throw new AuthError("disabled", 403, "Your access to StoryMotion is disabled.");
    }
    // Profile, session and events together: if an event cannot be recorded, nothing
    // is kept and the person is not signed in (FR-026).
    return store.transaction(() => {
      if (!user) {
        // The provider's admin flag counts only when the profile is first created (FR-013).
        user = store.users.createFromIdentity({ provider: providerId, identity, role: identity.isAdmin ? "admin" : "user", at });
        recordEvent({ type: "user_created", userId: user.id, actor: "system", outcome: "ok", detail: { provider: providerId, role: user.role } });
      } else {
        user = store.users.updateOnSignIn(user.id, { displayName: identity.displayName, email: identity.email, at });
      }
      const token = sessions.newToken();
      store.sessions.create({
        idHash: sessions.hashToken(token),
        userId: user.id,
        at,
        expiresAt: new Date(config.now() + config.session.maxMs).toISOString(),
        userAgent,
      });
      recordEvent({ type: "sign_in", userId: user.id, capability, outcome: "ok" });
      return { user: publicUser(user), token, maxAgeMs: config.session.maxMs };
    });
  }

  /**
   * Who is making this request? Returns { user, session } or { reason, userId?, hadToken }.
   * Ends sessions that expired or belong to a disabled person; recording is the router's job.
   */
  function resolveRequest(req) {
    const token = sessions.readToken(req);
    if (!token) return { reason: "not_signed_in", hadToken: false };
    const idHash = sessions.hashToken(token);
    const session = store.sessions.getByHash(idHash);
    if (!session) return { reason: "not_signed_in", hadToken: true };
    const user = store.users.getById(session.userId);
    const nowMs = config.now();
    if (!user) {
      store.sessions.delete(idHash);
      return { reason: "not_signed_in", hadToken: true };
    }
    if (sessions.sessionState(session, nowMs, config.session) === "expired") {
      store.sessions.delete(idHash);
      return { reason: "session_expired", userId: user.id, hadToken: true };
    }
    if (user.status !== "active") {
      store.sessions.deleteForUser(user.id);
      return { reason: "disabled", userId: user.id, hadToken: true };
    }
    if (sessions.shouldTouch(session, nowMs)) store.sessions.touch(idHash, new Date(nowMs).toISOString());
    // Role and status are read fresh on every request (FR-021).
    return { user: publicUser(user), session };
  }

  /** End the session behind `token`; returns the person's id, or null if there was none. */
  function endSession(token) {
    if (!token) return null;
    const idHash = sessions.hashToken(token);
    const session = store.sessions.getByHash(idHash);
    if (!session) return null;
    store.sessions.delete(idHash);
    return session.userId;
  }

  return { recordEvent, completeSignIn, resolveRequest, endSession, provider, config, store };
}

module.exports = { createAuth, loadProvider, publicUser };
