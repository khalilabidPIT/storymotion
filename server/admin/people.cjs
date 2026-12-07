/**
 * The only writer of people's role and status (004-admin, research R1/R2): the back-office
 * routes and the maintenance CLI both go through here, so the rules and the trail format
 * are the same everywhere.
 *
 *   const people = createPeopleAdmin({ store });
 *   people.changeStatus({ actor, targetId, status, note, capability, recordEvent })
 *   people.changeRole({ actor, targetId, role, note, capability, recordEvent })
 *     actor: { kind: "admin", id } | { kind: "cli", name }
 *     → { person, unchanged?: true }
 *
 * Rules, in order: valid input and reason (AdminInvalid, nothing recorded); the target
 * exists (NotFound); inside one BEGIN IMMEDIATE write: an admin actor is still an active
 * admin ("forbidden"), the state differs (else `unchanged`, nothing recorded), an admin
 * actor never disables or demotes themselves ("self"), and an active admin is never
 * disabled or demoted when no other active admin exists ("last_admin", CLI included).
 * A refusal rolls the write back, is then recorded, then thrown as AdminRefused.
 * `recordEvent` is record-or-refuse: when it throws, nothing changes.
 */

const NOTE_MAX = 500;

class AdminRefused extends Error {
  constructor(code) {
    super(code);
    this.name = "AdminRefused";
    this.code = code;
  }
}

class AdminInvalid extends Error {
  constructor(code) {
    super(code);
    this.name = "AdminInvalid";
    this.code = code;
  }
}

class NotFound extends Error {
  constructor() {
    super("not_found");
    this.name = "NotFound";
    this.code = "not_found";
  }
}

/** Thrown inside the transaction so it rolls back; turned into a recorded AdminRefused. */
class Refusal extends Error {
  constructor(code, event) {
    super(code);
    this.code = code;
    this.event = event;
  }
}

const actorString = (actor) => (actor.kind === "admin" ? `user:${actor.id}` : `cli:${actor.name}`);

function cleanNote(note, required) {
  if (note !== undefined && note !== null && typeof note !== "string") throw new AdminInvalid("reason_required");
  const text = (note || "").trim();
  if (text.length > NOTE_MAX) throw new AdminInvalid("reason_too_long");
  if (required && !text) throw new AdminInvalid("reason_required");
  return text;
}

function createPeopleAdmin({ store }) {
  /**
   * One change: `field` is "status" or "role"; `removes` says whether `to` takes away
   * access or admin rights (disable, demote), which needs a reason and the guards.
   */
  function change({ actor, targetId, field, to, removes, note, capability = null, recordEvent }) {
    const isAdmin = actor.kind === "admin";
    const text = cleanNote(note, isAdmin && removes);
    if (!store.users.getById(targetId)) throw new NotFound();

    try {
      return store.transaction(() => {
        const target = store.users.getById(targetId);
        if (!target) throw new NotFound();
        const from = target[field];
        const type = field === "role" ? "role_changed" : to === "disabled" ? "user_disabled" : "user_enabled";
        const event = {
          type,
          userId: target.id,
          actor: actorString(actor),
          capability,
          detail: { from, to, ...(text ? { note: text } : {}) },
        };
        if (isAdmin) {
          const me = store.users.getById(actor.id);
          if (!me || me.role !== "admin" || me.status !== "active") throw new Refusal("forbidden", event);
        }
        if (from === to) return { person: target, unchanged: true };
        if (removes) {
          if (isAdmin && actor.id === target.id) throw new Refusal("self", event);
          const targetIsActiveAdmin = target.role === "admin" && target.status === "active";
          if (targetIsActiveAdmin && store.admin.countActiveAdmins({ excludeId: target.id }) === 0) {
            throw new Refusal("last_admin", event);
          }
        }
        const person = field === "role" ? store.users.setRole(target.id, to) : store.users.setStatus(target.id, to);
        recordEvent({ ...event, outcome: "ok" });
        return { person };
      });
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      // The write is rolled back; the refused attempt is still part of the trail.
      recordEvent({ ...e.event, outcome: "refused", reason: e.code });
      throw new AdminRefused(e.code);
    }
  }

  return {
    changeStatus({ actor, targetId, status, note, capability, recordEvent }) {
      if (status !== "active" && status !== "disabled") throw new AdminInvalid("invalid_status");
      return change({ actor, targetId, field: "status", to: status, removes: status === "disabled", note, capability, recordEvent });
    },
    changeRole({ actor, targetId, role, note, capability, recordEvent }) {
      if (role !== "user" && role !== "admin") throw new AdminInvalid("invalid_role");
      return change({ actor, targetId, field: "role", to: role, removes: role === "user", note, capability, recordEvent });
    },
  };
}

module.exports = { createPeopleAdmin, AdminRefused, AdminInvalid, NotFound, NOTE_MAX, actorString };
