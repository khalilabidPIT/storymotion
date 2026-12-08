/**
 * Admin-only routes (access "admin", enforced by the router). 001-auth delivers the
 * access-event list (FR-015); the admin back-office (004-admin, contracts/http-api.md)
 * adds people management, statistics and the admin activity trail.
 *
 * No response carries a deck title, deck content or deck id (FR-003, research R9).
 */
const { sendJson } = require("../router.cjs");
const { createPeopleAdmin, AdminRefused, AdminInvalid, NotFound } = require("../admin/people.cjs");
const stats = require("../admin/stats.cjs");
const deckStats = require("../admin/deck-stats.cjs");
const builtinTemplates = require("../../app/storymotion/builtin-templates.json").templates;
const { toAdminAction, idsIn } = require("../admin/present.cjs");

const { TEMPLATE_ACTIONS } = require("../store/migrations.cjs");

const PAGE_SIZE = 50;
const PERSON_ACTIONS = ["disable", "enable", "promote", "demote"];
const DAYS = [7, 30, 90];

const MESSAGES = {
  reason_required: "Write a short reason for this change.",
  reason_too_long: "Keep the reason under 500 characters.",
  invalid_status: "Status must be active or disabled.",
  invalid_role: "Role must be user or admin.",
  last_admin: "StoryMotion needs at least one active admin.",
  forbidden: "You're no longer an admin.",
};

const SELF_MESSAGES = {
  status: "You can't disable your own account.",
  role: "You can't remove your own admin role.",
};

/** `days` query value: 7, 30 or 90 (default 30); null when invalid. */
function parseDays(url) {
  const raw = url.searchParams.get("days");
  if (raw === null || raw === "") return 30;
  const n = Number(raw);
  return DAYS.includes(n) ? n : null;
}

function adminRoutes({ store, auth, config }) {
  const people = createPeopleAdmin({ store });

  function personDetail(id, viewer, days) {
    const person = store.admin.getPerson(id);
    if (!person) return null;
    const isActiveAdmin = person.role === "admin" && person.status === "active";
    const w = stats.window({ days, timeZone: config.timeZone, nowMs: config.now() });
    const generated = store.admin.generatedCount(person.id, { from: w.start, to: w.end, cutover: stats.cutover(w, store.activity.recordingSince()) });
    return {
      person,
      generated,
      days,
      recent: store.admin.recentActivity(person.id, 20),
      isSelf: person.id === viewer.id,
      isLastActiveAdmin: isActiveAdmin && store.admin.countActiveAdmins({ excludeId: person.id }) === 0,
    };
  }

  /** Run a people change and answer per the contract; refusals are already recorded. */
  function answerChange(res, field, run) {
    try {
      const { person, unchanged } = run();
      return sendJson(res, 200, { person: store.admin.getPerson(person.id), ...(unchanged ? { unchanged: true } : {}) });
    } catch (e) {
      if (e instanceof AdminInvalid) return sendJson(res, 400, { error: e.code, message: MESSAGES[e.code] });
      if (e instanceof NotFound) return sendJson(res, 404, { error: "not_found" });
      if (e instanceof AdminRefused) {
        const status = e.code === "forbidden" ? 403 : 409;
        return sendJson(res, status, { error: e.code, message: e.code === "self" ? SELF_MESSAGES[field] : MESSAGES[e.code] });
      }
      throw e; // AuditUnavailable → 503 in the router
    }
  }

  const reasonOf = (body) => (body && body.reason !== undefined ? body.reason : undefined);

  return [
    {
      method: "GET",
      path: "/api/admin/access-events",
      access: "admin",
      handler({ res, url }) {
        const requested = Number(url.searchParams.get("limit"));
        const limit = Number.isFinite(requested) && requested > 0 ? Math.min(500, Math.floor(requested)) : 100;
        sendJson(res, 200, { events: store.events.listRecent(limit) });
      },
    },
    {
      // 012 (research R9): the layouts generated decks used, per template (counts only).
      method: "GET",
      path: "/api/admin/templates/:id/layout-usage",
      access: "admin",
      handler({ res, params }) {
        sendJson(res, 200, store.admin.layoutUsage(params.id));
      },
    },
    {
      method: "GET",
      path: "/api/admin/stats",
      access: "admin",
      handler({ res, url }) {
        const days = parseDays(url);
        if (days === null) return sendJson(res, 400, { error: "invalid_days" });
        const current = stats.window({ days, timeZone: config.timeZone, nowMs: config.now() });
        const previous = stats.previousWindow(current);
        const rows = store.admin.eventTimes({ from: previous.start, to: current.end });
        const figures = stats.figures(current, previous, rows, { recordingSince: store.activity.recordingSince() });
        sendJson(res, 200, { ...current, figures });
      },
    },
    {
      // Decks tab: generated decks, slides, the estimated time saved, by template and by person.
      method: "GET",
      path: "/api/admin/deck-stats",
      access: "admin",
      handler({ res, url }) {
        const days = parseDays(url);
        if (days === null) return sendJson(res, 400, { error: "invalid_days" });
        const minutesPerSlide = deckStats.parseMinutesPerSlide(url.searchParams.get("minutesPerSlide"));
        if (minutesPerSlide === null) return sendJson(res, 400, { error: "invalid_minutes", message: "Minutes per slide must be a whole number from 1 to 240." });
        const current = stats.window({ days, timeZone: config.timeZone, nowMs: config.now() });
        const previous = stats.previousWindow(current);
        const uploaded = store.admin.templateNames();
        const builtin = new Map(builtinTemplates.map((t) => [t.id, t.name]));
        const result = deckStats.deckStats(current, previous, store.admin.deckRows({ from: previous.start, to: current.end }), {
          minutesPerSlide,
          templateName: (id) => builtin.get(id) || uploaded.get(id) || null,
          people: (ids) => store.admin.peopleRefs(ids),
          colorOrder: store.admin.templateRanking(),
        });
        const total = store.admin.deckTotals();
        sendJson(res, 200, { ...current, ...result, allTime: { ...total, hoursSaved: deckStats.hoursFor(total.slides, minutesPerSlide) } });
      },
    },
    {
      method: "GET",
      path: "/api/admin/people",
      access: "admin",
      handler({ res, url }) {
        const p = url.searchParams;
        const q = (p.get("q") || "").trim();
        const role = p.get("role") || null;
        const status = p.get("status") || null;
        const sort = p.get("sort") || "name";
        if (q.length > 100 || (role && role !== "user" && role !== "admin") || (status && status !== "active" && status !== "disabled")) {
          return sendJson(res, 400, { error: "invalid_query" });
        }
        if (!["name", "last_seen", "presentations"].includes(sort)) return sendJson(res, 400, { error: "invalid_sort" });
        const pageRaw = Number(p.get("page"));
        const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
        const { people: list, total } = store.admin.listPeople({ q, role, status, sort, page, pageSize: PAGE_SIZE });
        sendJson(res, 200, { people: list, total, page, pageSize: PAGE_SIZE });
      },
    },
    {
      method: "GET",
      path: "/api/admin/people/:id",
      access: "admin",
      handler({ res, url, params, user }) {
        const days = parseDays(url);
        if (days === null) return sendJson(res, 400, { error: "invalid_days" });
        const detail = personDetail(params.id, user, days);
        if (!detail) return sendJson(res, 404, { error: "not_found" });
        sendJson(res, 200, detail);
      },
    },
    {
      method: "POST",
      path: "/api/admin/people/:id/status",
      access: "admin",
      handler({ res, params, user, body, capability }) {
        return answerChange(res, "status", () =>
          people.changeStatus({
            actor: { kind: "admin", id: user.id },
            targetId: params.id,
            status: body && body.status,
            note: reasonOf(body),
            capability,
            recordEvent: auth.recordEvent,
          }),
        );
      },
    },
    {
      method: "POST",
      path: "/api/admin/people/:id/role",
      access: "admin",
      handler({ res, params, user, body, capability }) {
        return answerChange(res, "role", () =>
          people.changeRole({
            actor: { kind: "admin", id: user.id },
            targetId: params.id,
            role: body && body.role,
            note: reasonOf(body),
            capability,
            recordEvent: auth.recordEvent,
          }),
        );
      },
    },
    {
      method: "GET",
      path: "/api/admin/actions",
      access: "admin",
      handler({ res, url }) {
        const p = url.searchParams;
        const action = p.get("action") || null;
        if (action && !PERSON_ACTIONS.includes(action) && !TEMPLATE_ACTIONS.includes(action)) return sendJson(res, 400, { error: "invalid_action" });
        const subject = p.get("subject") || null;
        if (subject && subject !== "person" && subject !== "template") return sendJson(res, 400, { error: "invalid_subject" });
        const limitRaw = Number(p.get("limit"));
        const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(200, Math.floor(limitRaw)) : 50;
        // Opaque keyset cursor "<at>|<src>|<id>" (005, research R11).
        const beforeRaw = p.get("before");
        let before = null;
        if (beforeRaw) {
          const m = beforeRaw.match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z)\|(person|template)\|(\d{1,15})$/);
          if (!m) return sendJson(res, 400, { error: "invalid_cursor" });
          before = { at: m[1], src: m[2], id: Number(m[3]) };
        }
        const { rows, next } = store.admin.listActions({ subject, admin: p.get("admin") || null, target: p.get("target") || null, action, before, limit });
        const people = store.admin.peopleRefs(idsIn(rows));
        sendJson(res, 200, { actions: rows.map((r) => toAdminAction(r, people)), next });
      },
    },
  ];
}

module.exports = { adminRoutes, parseDays };
