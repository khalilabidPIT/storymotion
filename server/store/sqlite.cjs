/**
 * SQLite repositories behind the storage interface (Constitution II).
 * Callers pass timestamps in, so the clock stays injectable; rows come back camelCased.
 */
const crypto = require("node:crypto");

const toUser = (r) =>
  r
    ? {
        id: r.id,
        provider: r.provider,
        subject: r.subject,
        email: r.email,
        displayName: r.display_name,
        role: r.role,
        status: r.status,
        createdAt: r.created_at,
        lastSignInAt: r.last_sign_in_at,
      }
    : null;

const toSession = (r) =>
  r
    ? {
        idHash: r.id_hash,
        userId: r.user_id,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
        expiresAt: r.expires_at,
        userAgent: r.user_agent,
      }
    : null;

function createRepositories(db) {
  const q = (sql) => db.prepare(sql);

  const users = {
    createFromIdentity({ provider, identity, role, at }) {
      const id = crypto.randomUUID();
      q(
        `INSERT INTO users (id, provider, subject, email, display_name, role, status, created_at, last_sign_in_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).run(id, provider, identity.subject, String(identity.email).toLowerCase(), identity.displayName, role, at, at);
      return users.getById(id);
    },
    findBySubject(provider, subject) {
      return toUser(q("SELECT * FROM users WHERE provider = ? AND subject = ?").get(provider, subject));
    },
    getById(id) {
      return toUser(q("SELECT * FROM users WHERE id = ?").get(id));
    },
    findByEmail(email) {
      return q("SELECT * FROM users WHERE email = ? ORDER BY created_at").all(String(email).toLowerCase()).map(toUser);
    },
    list() {
      return q("SELECT * FROM users ORDER BY created_at").all().map(toUser);
    },
    /** Refresh what the sign-in method reports; the role is never touched here. */
    updateOnSignIn(id, { displayName, email, at }) {
      q("UPDATE users SET display_name = ?, email = ?, last_sign_in_at = ? WHERE id = ?").run(displayName, String(email).toLowerCase(), at, id);
      return users.getById(id);
    },
    setStatus(id, status) {
      q("UPDATE users SET status = ? WHERE id = ?").run(status, id);
      return users.getById(id);
    },
    setRole(id, role) {
      q("UPDATE users SET role = ? WHERE id = ?").run(role, id);
      return users.getById(id);
    },
  };

  const sessions = {
    create({ idHash, userId, at, expiresAt, userAgent }) {
      q(
        `INSERT INTO sessions (id_hash, user_id, created_at, last_seen_at, expires_at, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(idHash, userId, at, at, expiresAt, userAgent ? String(userAgent).slice(0, 200) : null);
    },
    getByHash(idHash) {
      return toSession(q("SELECT * FROM sessions WHERE id_hash = ?").get(idHash));
    },
    touch(idHash, at) {
      q("UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?").run(at, idHash);
    },
    delete(idHash) {
      q("DELETE FROM sessions WHERE id_hash = ?").run(idHash);
    },
    deleteForUser(userId) {
      q("DELETE FROM sessions WHERE user_id = ?").run(userId);
    },
  };

  // Append-only: no update or delete is exposed (and triggers forbid them).
  const events = {
    append({ at, type, userId = null, actor = null, capability = null, outcome, reason = null, detail = null }) {
      const info = q(
        `INSERT INTO access_events (at, type, user_id, actor, capability, outcome, reason, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(at, type, userId, actor, capability, outcome, reason, detail == null ? null : JSON.stringify(detail));
      return Number(info.lastInsertRowid);
    },
    listRecent(limit = 100) {
      return q(
        `SELECT e.*, u.display_name AS u_name, u.email AS u_email
         FROM access_events e LEFT JOIN users u ON u.id = e.user_id
         ORDER BY e.id DESC LIMIT ?`,
      )
        .all(limit)
        .map((r) => ({
          id: r.id,
          at: r.at,
          type: r.type,
          user: r.user_id ? { id: r.user_id, displayName: r.u_name, email: r.u_email } : null,
          actor: r.actor,
          capability: r.capability,
          outcome: r.outcome,
          reason: r.reason,
          detail: r.detail ? JSON.parse(r.detail) : null,
        }));
    },
  };

  return { users, sessions, events };
}

module.exports = { createRepositories };
