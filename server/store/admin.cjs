/**
 * Read-only queries for the admin back-office (004-admin, contracts/storage.md).
 * Nothing here writes, and nothing here selects a deck title, deck content or deck id
 * (FR-003, research R9). Times are UTC ISO strings; day bucketing is done by
 * server/admin/stats.cjs.
 */

/** Latest of the person's sign-in, usage event and activity call; '' when none. */
const LAST_SEEN = `max(coalesce(u.last_sign_in_at, ''),
  coalesce((SELECT max(at) FROM usage_events WHERE user_id = u.id), ''),
  coalesce((SELECT max(at) FROM activity_calls WHERE user_id = u.id), ''))`;

const PERSON_COLUMNS = `u.id, u.display_name, u.email, u.role, u.status, u.created_at, u.last_sign_in_at,
  ${LAST_SEEN} AS last_seen,
  (SELECT count(*) FROM decks d WHERE d.owner_id = u.id AND d.deleted_at IS NULL) AS presentations`;

const toPerson = (r) =>
  r
    ? {
        id: r.id,
        displayName: r.display_name,
        email: r.email,
        role: r.role,
        status: r.status,
        firstSignInAt: r.created_at,
        lastSignInAt: r.last_sign_in_at,
        lastSeenAt: r.last_seen || null,
        presentations: Number(r.presentations),
      }
    : null;

const SORTS = {
  name: "lower(u.display_name) ASC, u.id ASC",
  // Never-seen people last.
  last_seen: "last_seen = '' ASC, last_seen DESC, u.id ASC",
  presentations: "presentations DESC, lower(u.display_name) ASC, u.id ASC",
};

/** Escape LIKE wildcards so `%`, `_` and `\` in a search are literal. */
const likePattern = (text) => `%${String(text).toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const ADMIN_ACTION_TYPES = ["user_disabled", "user_enabled", "role_changed"];

/** The event types the dashboard figures read (research R5). */
const STAT_ACCESS_TYPES = ["sign_in", "sign_in_refused", "access_denied"];
const STAT_USAGE_TYPES = ["deck_created", "deck_imported", "deck_duplicated", "deck_generated", "deck_deleted", "deck_restored", "version_restored"];
const list = (values) => values.map((v) => `'${v}'`).join(", ");

function createAdmin(db) {
  const q = (sql) => db.prepare(sql);

  function getPerson(id) {
    return toPerson(q(`SELECT ${PERSON_COLUMNS} FROM users u WHERE u.id = ?`).get(id));
  }

  function countActiveAdmins({ excludeId = null } = {}) {
    return Number(
      q("SELECT count(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id IS NOT ?").get(excludeId).n,
    );
  }

  function listPeople({ q: text = "", role = null, status = null, sort = "name", page = 1, pageSize = 50 } = {}) {
    const where = [];
    const args = [];
    if (text) {
      where.push("(lower(u.display_name) LIKE ? ESCAPE '\\' OR lower(u.email) LIKE ? ESCAPE '\\')");
      args.push(likePattern(text), likePattern(text));
    }
    if (role) {
      where.push("u.role = ?");
      args.push(role);
    }
    if (status) {
      where.push("u.status = ?");
      args.push(status);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = Number(q(`SELECT count(*) AS n FROM users u ${clause}`).get(...args).n);
    const rows = q(`SELECT ${PERSON_COLUMNS} FROM users u ${clause} ORDER BY ${SORTS[sort] || SORTS.name} LIMIT ? OFFSET ?`).all(
      ...args,
      pageSize,
      (page - 1) * pageSize,
    );
    return { people: rows.map(toPerson), total };
  }

  const accessTimes = q(
    `SELECT at, type, outcome, user_id FROM access_events WHERE type IN (${list(STAT_ACCESS_TYPES)}) AND at >= ? AND at < ? ORDER BY at`,
  );
  const usageTimes = q(`SELECT at, type, user_id FROM usage_events WHERE type IN (${list(STAT_USAGE_TYPES)}) AND at >= ? AND at < ? ORDER BY at`);
  const callTimes = q("SELECT at, kind, outcome, user_id FROM activity_calls WHERE at >= ? AND at < ? ORDER BY at");

  /** Times and types of the events behind the dashboard, in [from, to). */
  function eventTimes({ from, to }) {
    return {
      access: accessTimes.all(from, to).map((r) => ({ at: r.at, type: r.type, outcome: r.outcome, userId: r.user_id })),
      usage: usageTimes.all(from, to).map((r) => ({ at: r.at, type: r.type, userId: r.user_id })),
      calls: callTimes.all(from, to).map((r) => ({ at: r.at, kind: r.kind, outcome: r.outcome, userId: r.user_id })),
    };
  }

  // Decks tab: the decks people generated. The join only reads the deck's template (for decks
  // saved before 012 put it in the event); the deck id itself is never returned.
  const generatedRows = q(`
    SELECT u.at, u.user_id, CASE WHEN json_valid(u.detail) THEN u.detail END AS detail, d.template_id
    FROM usage_events u LEFT JOIN decks d ON d.id = u.deck_id
    WHERE u.type = 'deck_generated' AND u.at >= ? AND u.at < ? ORDER BY u.at`);
  const importedRows = q("SELECT at, user_id FROM usage_events WHERE type = 'deck_imported' AND at >= ? AND at < ? ORDER BY at");
  const deckCallRows = q("SELECT at, outcome, duration_ms FROM activity_calls WHERE kind = 'deck' AND at >= ? AND at < ? ORDER BY at");
  const exportRows = q("SELECT at, export_mode FROM activity_calls WHERE kind = 'export' AND outcome = 'succeeded' AND at >= ? AND at < ? ORDER BY at");
  const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

  /**
   * The rows behind the Decks tab, in [from, to): generated decks (slides, original slides kept,
   * template, person), imported decks, deck generation calls (outcome, duration) and PowerPoint
   * exports. Counts and times only: no title, content or deck id.
   */
  function deckRows({ from, to }) {
    return {
      generated: generatedRows.all(from, to).map((r) => {
        let d = null;
        try {
          d = r.detail ? JSON.parse(r.detail) : null;
        } catch {
          d = null;
        }
        const templateId = (d && typeof d.templateId === "string" && d.templateId) || r.template_id || null;
        return { at: r.at, userId: r.user_id, slideCount: count(d && d.slideCount), keptCount: count(d && d.keptCount), templateId };
      }),
      imported: importedRows.all(from, to).map((r) => ({ at: r.at, userId: r.user_id })),
      deckCalls: deckCallRows.all(from, to).map((r) => ({ at: r.at, outcome: r.outcome, durationMs: Number(r.duration_ms) })),
      exports: exportRows.all(from, to).map((r) => ({ at: r.at, mode: r.export_mode })),
    };
  }

  const generatedTotals = q(`
    SELECT count(*) AS decks, min(at) AS since,
      coalesce(sum(CASE WHEN json_valid(detail) THEN max(0, coalesce(json_extract(detail, '$.slideCount'), 0) - coalesce(json_extract(detail, '$.keptCount'), 0)) ELSE 0 END), 0) AS slides
    FROM usage_events WHERE type = 'deck_generated'`);

  /** Every generated deck so far: { decks, slides (made by the AI), since (first one, or null) }. */
  function deckTotals() {
    const r = generatedTotals.get();
    return { decks: Number(r.decks), slides: Math.max(0, Math.floor(Number(r.slides))), since: r.since || null };
  }

  const templateUse = q(`
    SELECT coalesce(nullif(CASE WHEN json_valid(u.detail) THEN json_extract(u.detail, '$.templateId') END, ''), d.template_id) AS tid,
      count(*) AS n, min(u.at) AS first
    FROM usage_events u LEFT JOIN decks d ON d.id = u.deck_id
    WHERE u.type = 'deck_generated'
    GROUP BY 1 HAVING tid IS NOT NULL
    ORDER BY n DESC, first ASC, tid ASC`);

  /** Template ids by generated decks so far, most used first (the Decks tab's colour order). */
  function templateRanking() {
    return templateUse.all().map((r) => String(r.tid));
  }

  const templateLooks = q(`
    SELECT template_id, look, 0 AS draft, version FROM template_versions
    UNION ALL SELECT template_id, look, 1, 0 FROM template_drafts
    ORDER BY template_id, draft DESC, version ASC`);

  /** Uploaded templates: id → name (the latest published version's, else the draft's). */
  function templateNames() {
    const names = new Map();
    for (const r of templateLooks.all()) {
      let look = null;
      try {
        look = JSON.parse(r.look);
      } catch {
        continue;
      }
      if (look && typeof look.name === "string" && look.name.trim()) names.set(r.template_id, look.name.trim());
    }
    return names;
  }

  const generatedCalls = q("SELECT count(*) AS n FROM activity_calls WHERE user_id = ? AND kind = 'deck' AND outcome = 'succeeded' AND at >= ? AND at < ?");
  const generatedLegacy = q("SELECT count(*) AS n FROM usage_events WHERE user_id = ? AND type = 'deck_generated' AND at >= ? AND at < ?");

  /**
   * The person's generated presentations in [from, to): succeeded deck calls from `cutover`
   * on, `deck_generated` usage events before it (research R5; `cutover` = the start of
   * the local day recording began, clamped to the window, or `from` when unknown).
   */
  function generatedCount(userId, { from, to, cutover = from }) {
    const cut = cutover < from ? from : cutover > to ? to : cutover;
    return Number(generatedLegacy.get(userId, from, cut).n) + Number(generatedCalls.get(userId, cut, to).n);
  }

  // Never selects deck_id or detail: an activity item is a type, a time and an outcome.
  const recent = q(`
    SELECT at, type, outcome, reason, 0 AS src, id FROM access_events WHERE user_id = ?
    UNION ALL SELECT at, type, 'ok', NULL, 1, id FROM usage_events WHERE user_id = ?
    UNION ALL SELECT at, kind || '_' || outcome, 'ok', NULL, 2, id FROM activity_calls WHERE user_id = ?
    ORDER BY at DESC, src DESC, id DESC LIMIT ?`);

  /** The person's latest events of every kind, newest first. */
  function recentActivity(userId, limit = 20) {
    return recent.all(userId, userId, userId, limit).map((r) => ({
      at: r.at,
      type: r.type,
      outcome: r.outcome,
      ...(r.outcome === "refused" && r.reason ? { reason: r.reason } : {}),
    }));
  }

  const ACTION_FILTERS = {
    disable: "e.type = 'user_disabled'",
    enable: "e.type = 'user_enabled'",
    promote: "e.type = 'role_changed' AND json_extract(e.detail, '$.to') = 'admin'",
    demote: "e.type = 'role_changed' AND json_extract(e.detail, '$.to') = 'user'",
  };

  /**
   * The admin trail, newest first: person changes (access_events, 004) and template changes
   * (template_events, 005-admin-templates research R11), refused attempts included.
   * `subject` is "person" | "template" | null; `admin` a person id or "cli"; `target` a
   * person or template id; `action` a person action (disable…) or a template action
   * (template_publish…); filters combine with AND. Keyset paging on the opaque cursor
   * "<at>|<src>|<id>", compared as the row value (at, src, id).
   * → { rows: [{ src: "person", id, at, type, user_id, … } | { src: "template", id, at, action, template_id, … }], next }
   */
  function listActions({ subject = null, admin = null, target = null, action = null, before = null, limit = 50 } = {}) {
    const personAction = action && ACTION_FILTERS[action];
    const templateAction = action && !personAction ? action : null;
    const parts = [];
    const args = [];
    const actorFilter = (col, where, a) => {
      if (admin === "cli") where.push(`${col} LIKE 'cli:%'`);
      else if (admin) {
        where.push(`${col} = ?`);
        a.push(`user:${admin}`);
      }
    };
    if (subject !== "template" && !templateAction) {
      const where = [`e.type IN (${list(ADMIN_ACTION_TYPES)})`];
      const a = [];
      actorFilter("e.actor", where, a);
      if (target) {
        where.push("e.user_id = ?");
        a.push(target);
      }
      if (personAction) where.push(personAction);
      parts.push(`SELECT e.at AS at, 'person' AS src, e.id AS id, e.type AS kind, e.user_id AS target, e.actor AS actor, e.outcome AS outcome, e.reason AS reason, e.detail AS detail
        FROM access_events e WHERE ${where.join(" AND ")}`);
      args.push(...a);
    }
    if (subject !== "person" && !personAction) {
      const where = ["1 = 1"];
      const a = [];
      actorFilter("t.actor", where, a);
      if (target) {
        where.push("t.template_id = ?");
        a.push(target);
      }
      if (templateAction) {
        where.push("t.action = ?");
        a.push(templateAction);
      }
      parts.push(`SELECT t.at AS at, 'template' AS src, t.id AS id, t.action AS kind, t.template_id AS target, t.actor AS actor, t.outcome AS outcome, t.reason AS reason, t.detail AS detail
        FROM template_events t WHERE ${where.join(" AND ")}`);
      args.push(...a);
    }
    if (!parts.length) return { rows: [], next: null };
    let page = `SELECT * FROM (${parts.join(" UNION ALL ")})`;
    if (before) {
      page += " WHERE (at, src, id) < (?, ?, ?)";
      args.push(before.at, before.src, before.id);
    }
    const rows = q(`${page} ORDER BY at DESC, src DESC, id DESC LIMIT ?`).all(...args, limit + 1);
    const more = rows.length > limit;
    const shown = (more ? rows.slice(0, limit) : rows).map((r) =>
      r.src === "person"
        ? { src: "person", id: r.id, at: r.at, type: r.kind, user_id: r.target, actor: r.actor, outcome: r.outcome, reason: r.reason, detail: r.detail }
        : { src: "template", id: r.id, at: r.at, action: r.kind, template_id: r.target, actor: r.actor, outcome: r.outcome, reason: r.reason, detail: r.detail },
    );
    const last = shown[shown.length - 1];
    return { rows: shown, next: more ? `${last.at}|${last.src}|${last.id}` : null };
  }

  /** id → { id, displayName, email } for the given ids. */
  function peopleRefs(ids) {
    const map = new Map();
    const one = q("SELECT id, display_name, email FROM users WHERE id = ?");
    for (const id of ids) {
      const r = one.get(id);
      if (r) map.set(r.id, { id: r.id, displayName: r.display_name, email: r.email });
    }
    return map;
  }

  const layoutDetails = q("SELECT detail FROM usage_events WHERE type = 'deck_generated' AND json_valid(detail) AND json_extract(detail, '$.templateId') = ?");

  /**
   * 012 (research R9): how often generated decks used each layout of a template, and who chose
   * them. Counts only: no deck, person or slide is named.
   * → { decks, chosenBy: { ai, person }, layouts: [{ id, count }] } (most used first)
   */
  function layoutUsage(templateId) {
    const counts = new Map();
    const chosenBy = { ai: 0, person: 0 };
    let decks = 0;
    for (const row of layoutDetails.all(templateId)) {
      let d;
      try {
        d = JSON.parse(row.detail);
      } catch {
        continue;
      }
      if (!d || !d.layouts || typeof d.layouts !== "object") continue;
      decks++;
      for (const [id, n] of Object.entries(d.layouts)) if (Number.isInteger(n) && n > 0) counts.set(id, (counts.get(id) || 0) + n);
      if (d.chosenBy) for (const k of ["ai", "person"]) if (Number.isInteger(d.chosenBy[k])) chosenBy[k] += d.chosenBy[k];
    }
    const layouts = [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
    return { decks, chosenBy, layouts };
  }

  return { getPerson, countActiveAdmins, listPeople, eventTimes, deckRows, deckTotals, templateNames, templateRanking, generatedCount, recentActivity, listActions, peopleRefs, layoutUsage, ADMIN_ACTION_TYPES };
}

module.exports = { createAdmin, ADMIN_ACTION_TYPES };
