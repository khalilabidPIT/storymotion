import assert from "node:assert/strict";
import test from "node:test";
import { startApp, type Harness } from "./helpers/auth-harness.ts";
import { createRequire } from "node:module";
import { deckContent, stored } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { createPeopleAdmin, AdminRefused } = require("../../../server/admin/people.cjs");

/** Sign in both test accounts; returns their cookies and profile ids. */
async function signInBoth(h: Harness) {
  const user = await h.signInAs("dev-user");
  const admin = await h.signInAs("dev-admin");
  return { userCookie: user.cookie, userId: user.json.user.id, adminCookie: admin.cookie, adminId: admin.json.user.id };
}

function addPerson(h: Harness, name: string, role = "user", at = new Date(h.clock.now).toISOString()) {
  return h.store.users.createFromIdentity({
    provider: "local",
    identity: { subject: `local:${name}`, displayName: name, email: `${name.toLowerCase().replace(/[^a-z0-9]+/g, ".")}@example.test` },
    role,
    at,
  });
}

const PERSON_KEYS = ["displayName", "email", "firstSignInAt", "id", "lastSeenAt", "lastSignInAt", "presentations", "role", "status"];

// ---------------------------------------------------------------- part 1: people (US1)

test("GET /api/admin/people lists people with every field; search, filters and sorts", async () => {
  const h = await startApp();
  try {
    const { adminCookie, userId } = await signInBoth(h);
    h.store.decks.create(userId, { clientRef: "r1", cause: "created", at: new Date(h.clock.now).toISOString(), ...stored(deckContent()) });
    const never = h.store.db.prepare("UPDATE users SET last_sign_in_at = NULL WHERE id = ?");
    never.run(addPerson(h, "Percent 100%").id);
    never.run(addPerson(h, "Under_score").id);
    const get = (q: string) => h.request("GET", `/api/admin/people${q}`, { cookie: adminCookie });

    let r = await get("");
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 4);
    assert.equal(r.json.pageSize, 50);
    assert.equal(r.json.page, 1);
    for (const p of r.json.people) assert.deepEqual(Object.keys(p).sort(), PERSON_KEYS);
    assert.deepEqual(r.json.people.map((p: any) => p.displayName), ["Alex Admin", "Dana Developer", "Percent 100%", "Under_score"]);

    assert.deepEqual((await get("?q=DANA")).json.people.map((p: any) => p.displayName), ["Dana Developer"], "case-insensitive name");
    assert.deepEqual((await get("?q=alex.adm")).json.people.map((p: any) => p.displayName), ["Alex Admin"], "partial email");
    assert.deepEqual((await get("?q=%25")).json.people.map((p: any) => p.displayName), ["Percent 100%"], "% is literal");
    assert.deepEqual((await get("?q=_")).json.people.map((p: any) => p.displayName), ["Under_score"], "_ is literal");
    assert.deepEqual((await get("?role=admin")).json.people.map((p: any) => p.displayName), ["Alex Admin"]);
    assert.equal((await get("?status=disabled")).json.total, 0);

    const bySeen = (await get("?sort=last_seen")).json.people.map((p: any) => p.displayName);
    assert.deepEqual(bySeen.slice(0, 2).sort(), ["Alex Admin", "Dana Developer"]);
    const byDecks = (await get("?sort=presentations")).json.people;
    assert.deepEqual([byDecks[0].displayName, byDecks[0].presentations], ["Dana Developer", 1]);

    assert.equal((await get("?sort=age")).json.error, "invalid_sort");
    assert.equal((await get(`?q=${"x".repeat(101)}`)).json.error, "invalid_query");
    assert.equal((await get("?role=owner")).status, 400);
  } finally {
    await h.close();
  }
});

test("never-seen people sort last by last seen; 60 people page by 50", async () => {
  const h = await startApp();
  try {
    const { adminCookie } = await signInBoth(h);
    const never = h.store.db.prepare("UPDATE users SET last_sign_in_at = NULL WHERE id = ?");
    for (let i = 0; i < 58; i++) never.run(addPerson(h, `Person ${String(i).padStart(2, "0")}`).id);
    const r1 = await h.request("GET", "/api/admin/people?sort=last_seen", { cookie: adminCookie });
    assert.equal(r1.json.total, 60);
    assert.equal(r1.json.people.length, 50);
    assert.deepEqual(r1.json.people.slice(0, 2).map((p: any) => p.displayName).sort(), ["Alex Admin", "Dana Developer"]);
    assert.equal(r1.json.people[2].lastSeenAt, null);
    const r2 = await h.request("GET", "/api/admin/people?sort=last_seen&page=2", { cookie: adminCookie });
    assert.equal(r2.json.people.length, 10);
    assert.equal(r2.json.page, 2);
    const ids = new Set([...r1.json.people, ...r2.json.people].map((p: any) => p.id));
    assert.equal(ids.size, 60, "no one listed twice");
    assert.equal((await h.request("GET", "/api/admin/people?page=abc", { cookie: adminCookie })).json.page, 1);
  } finally {
    await h.close();
  }
});

test("GET /api/admin/people/:id: the profile with isSelf and isLastActiveAdmin; 404 for unknown", async () => {
  const h = await startApp();
  try {
    const { adminCookie, adminId, userId } = await signInBoth(h);
    const me = await h.request("GET", `/api/admin/people/${adminId}`, { cookie: adminCookie });
    assert.equal(me.status, 200);
    assert.deepEqual([me.json.isSelf, me.json.isLastActiveAdmin, me.json.days], [true, true, 30]);
    assert.deepEqual(Object.keys(me.json.person).sort(), PERSON_KEYS);
    const dana = await h.request("GET", `/api/admin/people/${userId}?days=7`, { cookie: adminCookie });
    assert.deepEqual([dana.json.isSelf, dana.json.isLastActiveAdmin, dana.json.days], [false, false, 7]);
    assert.equal((await h.request("GET", "/api/admin/people/nobody", { cookie: adminCookie })).status, 404);
    assert.equal((await h.request("GET", `/api/admin/people/${userId}?days=14`, { cookie: adminCookie })).json.error, "invalid_days");
  } finally {
    await h.close();
  }
});

test("disable cuts the person off at their next request; re-enable restores access and decks", async () => {
  const h = await startApp();
  try {
    const { adminCookie, userCookie, userId } = await signInBoth(h);
    h.store.decks.create(userId, { clientRef: "r1", cause: "created", at: new Date(h.clock.now).toISOString(), ...stored(deckContent("Kept")) });
    const decksBefore = (await h.request("GET", "/api/decks", { cookie: userCookie })).json;

    const missing = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled" } });
    assert.deepEqual([missing.status, missing.json.error], [400, "reason_required"]);
    assert.ok(missing.json.message);

    const off = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "left the project" } });
    assert.equal(off.status, 200);
    assert.equal(off.json.person.status, "disabled");
    assert.equal(off.json.unchanged, undefined);
    const again = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "x" } });
    assert.equal(again.json.unchanged, true);

    const refused = await h.request("GET", "/api/decks", { cookie: userCookie });
    assert.deepEqual([refused.status, refused.json.error], [401, "disabled"]);
    assert.equal(h.store.db.prepare("SELECT count(*) AS n FROM sessions WHERE user_id = ?").get(userId).n, 0, "sessions removed on next use");
    const signIn = await h.signInAs("dev-user");
    assert.deepEqual([signIn.status, signIn.json.error], [403, "disabled"]);

    const on = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "active" } });
    assert.equal(on.json.person.status, "active");
    const back = await h.signInAs("dev-user");
    assert.equal(back.status, 200);
    assert.deepEqual((await h.request("GET", "/api/decks", { cookie: back.cookie })).json, decksBefore, "presentations unchanged");

    assert.equal((await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "gone" } })).json.error, "invalid_status");
    assert.equal((await h.request("POST", "/api/admin/people/nobody/status", { cookie: adminCookie, body: { status: "active" } })).status, 404);
  } finally {
    await h.close();
  }
});

test("promote and demote take effect on the next request; self and last-admin refusals are 409", async () => {
  const h = await startApp();
  try {
    const { adminCookie, adminId, userCookie, userId } = await signInBoth(h);
    const selfDisable = await h.request("POST", `/api/admin/people/${adminId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "x" } });
    assert.deepEqual([selfDisable.status, selfDisable.json.error], [409, "self"]);
    assert.match(selfDisable.json.message, /your own account/);
    const selfDemote = await h.request("POST", `/api/admin/people/${adminId}/role`, { cookie: adminCookie, body: { role: "user", reason: "x" } });
    assert.deepEqual([selfDemote.status, selfDemote.json.error], [409, "self"]);

    const up = await h.request("POST", `/api/admin/people/${userId}/role`, { cookie: adminCookie, body: { role: "admin" } });
    assert.equal(up.json.person.role, "admin");
    assert.equal((await h.request("GET", "/api/admin/people", { cookie: userCookie })).status, 200, "promoted: admin routes open");

    // Dana (now an admin) demotes Alex; then Alex is no longer an admin and cannot act.
    const demoteAlex = await h.request("POST", `/api/admin/people/${adminId}/role`, { cookie: userCookie, body: { role: "user", reason: "rotation" } });
    assert.equal(demoteAlex.status, 200);
    assert.equal((await h.request("GET", "/api/admin/people", { cookie: adminCookie })).status, 403);
    // Dana is the last active admin now; Alex is a user. Restore Alex, then Dana cannot be the one removed last.
    const lastOne = await h.request("POST", `/api/admin/people/${userId}/role`, { cookie: userCookie, body: { role: "user", reason: "x" } });
    assert.deepEqual([lastOne.status, lastOne.json.error], [409, "self"], "self comes before last admin");
    h.store.users.setRole(adminId, "admin");
    h.store.users.setStatus(adminId, "disabled");
    const cli = { kind: "cli", name: "test" };
    assert.throws(
      () => createPeopleAdmin({ store: h.store }).changeRole({ actor: cli, targetId: userId, role: "user", recordEvent: h.app.auth.recordEvent }),
      (e: any) => e instanceof AdminRefused && e.code === "last_admin",
    );
    const refusedRows = h.store.db.prepare("SELECT reason FROM access_events WHERE outcome = 'refused' AND type IN ('user_disabled','role_changed') ORDER BY id").all().map((r: any) => r.reason);
    assert.deepEqual(refusedRows, ["self", "self", "self", "last_admin"]);

    assert.equal((await h.request("POST", `/api/admin/people/${userId}/role`, { cookie: userCookie, body: { role: "owner" } })).json.error, "invalid_role");
  } finally {
    await h.close();
  }
});

test("an admin demoted by another admin is refused on their next change (403 forbidden by the router)", async () => {
  const h = await startApp();
  try {
    const { adminCookie, adminId, userId } = await signInBoth(h);
    h.store.users.setRole(adminId, "user");
    const r = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "x" } });
    assert.deepEqual([r.status, r.json.error], [403, "forbidden"]);
    assert.equal(h.store.users.getById(userId).status, "active");
  } finally {
    await h.close();
  }
});

test("if the trail entry cannot be written the change is refused with 503 and nothing changes", async () => {
  const h = await startApp();
  try {
    const { adminCookie, userId } = await signInBoth(h);
    const original = h.store.events.append;
    h.store.events.append = (e: any) => {
      if (e.type === "user_disabled") throw new Error("disk full");
      return original(e);
    };
    const r = await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "x" } });
    assert.deepEqual([r.status, r.json.error], [503, "audit_unavailable"]);
    assert.equal(h.store.users.getById(userId).status, "active");
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- part 2: dashboard (US2)

test("GET /api/admin/stats: figures, previous period and daily values match hand counts", async () => {
  // A clock well after this database's migration 3, so every seeded day uses activity calls.
  const h = await startApp({ STORYMOTION_TIME_ZONE: "Europe/Paris" });
  try {
    h.clock.now = Date.parse("2030-03-12T09:00:00Z"); // 10:00 in Paris (CET)
    const { adminCookie, userId } = await signInBoth(h); // 2 sign-ins today
    const day = (back: number, hour = 12) => new Date(Date.parse("2030-03-12T00:00:00Z") - back * 86400000 + (hour - 1) * 3600000).toISOString(); // Paris wall time
    h.store.events.append({ at: day(1), type: "sign_in", userId, outcome: "ok" });
    h.store.events.append({ at: day(2), type: "sign_in_refused", outcome: "refused", reason: "unknown_account" });
    h.store.events.append({ at: day(2), type: "access_denied", outcome: "refused", reason: "csrf" });
    h.store.usage.record({ type: "deck_created", userId, at: day(3) });
    h.store.usage.record({ type: "deck_imported", userId, at: day(3) });
    h.store.usage.record({ type: "deck_deleted", userId, at: day(4) });
    h.store.usage.record({ type: "version_restored", userId, at: day(4) });
    h.store.activity.record({ userId, kind: "deck", outcome: "succeeded", durationMs: 5, slideCount: 6, at: day(5) });
    h.store.activity.record({ userId, kind: "deck", outcome: "failed", durationMs: 5, at: day(5) });
    h.store.activity.record({ userId, kind: "edit", outcome: "failed", durationMs: 5, at: day(6) });
    h.store.activity.record({ userId, kind: "export", outcome: "succeeded", durationMs: 5, slideCount: 6, at: day(6) });
    h.store.events.append({ at: day(10), type: "sign_in", userId, outcome: "ok" }); // previous 7-day window
    h.store.events.append({ at: day(40), type: "sign_in", userId, outcome: "ok" }); // previous 30-day window

    const get = (q: string) => h.request("GET", `/api/admin/stats${q}`, { cookie: adminCookie });
    const r7 = await get("?days=7");
    assert.equal(r7.status, 200);
    assert.deepEqual([r7.json.days, r7.json.timeZone, r7.json.dayStarts.length], [7, "Europe/Paris", 7]);
    assert.equal(r7.json.end, "2030-03-12T23:00:00.000Z");
    const v = Object.fromEntries(r7.json.figures.map((f: any) => [f.key, f.value]));
    assert.deepEqual(v, {
      active_people: 2, sign_ins: 3, generated: 1, generation_failures: 1, failure_rate: 0.5, ai_failures: 2,
      created: 2, exported: 1, deleted: 1, restored: 1, sign_ins_refused: 1, access_denied: 1,
    });
    const f7 = (k: string) => r7.json.figures.find((f: any) => f.key === k);
    assert.deepEqual(f7("sign_ins").daily, [0, 0, 0, 0, 0, 1, 2]);
    assert.deepEqual(f7("generated").daily, [0, 1, 0, 0, 0, 0, 0]);
    assert.equal(f7("sign_ins").previous, 1);

    const r30 = await get("");
    assert.equal(r30.json.days, 30, "default 30 days");
    const f30 = (k: string) => r30.json.figures.find((f: any) => f.key === k);
    assert.deepEqual([f30("sign_ins").value, f30("sign_ins").previous], [4, 1]);
    const r90 = await get("?days=90");
    assert.deepEqual([r90.json.figures.find((f: any) => f.key === "sign_ins").value, r90.json.dayStarts.length], [5, 90]);

    assert.deepEqual([(await get("?days=14")).status, (await get("?days=14")).json.error], [400, "invalid_days"]);
    const user = await h.signInAs("dev-user");
    assert.equal((await h.request("GET", "/api/admin/stats", { cookie: user.cookie })).status, 403);
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- part 3: per-person activity (US3)

test("GET /api/admin/people/:id returns generated in the period and recent activity", async () => {
  const h = await startApp();
  try {
    h.clock.now = Date.parse("2030-03-12T09:00:00Z");
    const { adminCookie, userId } = await signInBoth(h);
    const t = (minutesAgo: number) => new Date(h.clock.now - minutesAgo * 60000).toISOString();
    h.store.activity.record({ userId, kind: "deck", outcome: "succeeded", durationMs: 1, slideCount: 5, at: t(30) });
    h.store.activity.record({ userId, kind: "deck", outcome: "failed", durationMs: 1, at: t(20) });
    h.store.activity.record({ userId, kind: "deck", outcome: "succeeded", durationMs: 1, at: new Date(h.clock.now - 40 * 86400000).toISOString() });
    h.store.usage.record({ type: "deck_deleted", userId, at: t(10) });
    const r = await h.request("GET", `/api/admin/people/${userId}?days=30`, { cookie: adminCookie });
    assert.equal(r.status, 200);
    assert.equal(r.json.generated, 1, "only the one in the last 30 days");
    assert.equal((await h.request("GET", `/api/admin/people/${userId}?days=90`, { cookie: adminCookie })).json.generated, 2);
    assert.deepEqual(r.json.recent.slice(0, 5).map((i: any) => i.type), ["sign_in", "user_created", "deck_deleted", "deck_failed", "deck_succeeded"]);
    assert.ok(r.json.recent.some((i: any) => i.type === "sign_in"));
  } finally {
    await h.close();
  }
});

test("no admin response contains a presentation title, slide text or deck id (SC-005)", async () => {
  const h = await startApp();
  try {
    const { adminCookie, userCookie, userId } = await signInBoth(h);
    const MARKER = "ZZ-MARKER-4fd1";
    const created = await h.request("POST", "/api/decks", { cookie: userCookie, body: { clientRef: "marker-1", content: deckContent(MARKER) } });
    assert.ok(created.status === 200 || created.status === 201, created.text);
    const deckId = created.json.deck?.id ?? created.json.id ?? h.store.decks.list(userId)[0].id;
    await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "disabled", reason: "checking" } });
    await h.request("POST", `/api/admin/people/${userId}/status`, { cookie: adminCookie, body: { status: "active" } });
    // Template routes (005) are about templates, not people: their privacy is in templates-routes.test.ts.
    const gets = h.app.routes.filter((r: any) => r.access === "admin" && r.method === "GET" && !r.path.startsWith("/api/admin/templates"));
    assert.ok(gets.length >= 4);
    for (const r of gets) {
      const path = r.path.replace(":id", userId);
      const reply = await h.request("GET", path, { cookie: adminCookie });
      assert.equal(reply.status, 200, r.key);
      assert.ok(!reply.text.includes(MARKER), `${r.key} leaks the title or content`);
      assert.ok(!reply.text.includes(deckId), `${r.key} leaks the deck id`);
    }
  } finally {
    await h.close();
  }
});

// ---------------------------------------------------------------- part 4: admin activity trail (US4)

test("GET /api/admin/actions: newest first, derived actions, notes, refusals, CLI rows, filters, paging", async () => {
  const h = await startApp();
  try {
    const { adminCookie, adminId, userCookie, userId } = await signInBoth(h);
    const post = (id: string, what: string, body: any) => h.request("POST", `/api/admin/people/${id}/${what}`, { cookie: adminCookie, body });
    await post(userId, "status", { status: "disabled", reason: "left the team" });
    await post(userId, "status", { status: "active" });
    await post(userId, "role", { role: "admin" });
    await post(userId, "role", { role: "user", reason: "temporary" });
    await post(adminId, "role", { role: "user", reason: "x" }); // refused: self
    // An old CLI row from 001 (no note) and a sign-in, which is not an admin action.
    h.store.events.append({ at: new Date(h.clock.now).toISOString(), type: "role_changed", userId, actor: "cli:khalil", outcome: "ok", detail: { from: "user", to: "admin" } });
    h.store.events.append({ at: new Date(h.clock.now).toISOString(), type: "access_denied", userId, outcome: "refused", reason: "forbidden" });

    const get = (q = "") => h.request("GET", `/api/admin/actions${q}`, { cookie: adminCookie });
    const all = (await get()).json;
    assert.equal(all.next, null);
    assert.deepEqual(all.actions.map((a: any) => a.action), ["promote", "demote", "demote", "promote", "enable", "disable"]);
    const ids = all.actions.map((a: any) => a.id);
    assert.deepEqual(ids, [...ids].sort((a: number, b: number) => b - a), "newest first");
    const [cliRow, refused, demote, , enable, disable] = all.actions;
    assert.deepEqual(cliRow.admin, { label: "CLI (khalil)" });
    assert.equal(cliRow.note, undefined);
    assert.deepEqual([refused.outcome, refused.refusal, refused.target.id, refused.admin.id], ["refused", "self", adminId, adminId]);
    assert.equal(demote.note, "temporary");
    assert.deepEqual(disable.admin, { id: adminId, displayName: "Alex Admin", email: "alex.admin@storymotion.local" });
    assert.deepEqual([disable.target.displayName, disable.note, disable.outcome], ["Dana Developer", "left the team", "ok"]);
    assert.equal(enable.note, undefined);
    assert.deepEqual(Object.keys(disable).sort(), ["action", "admin", "at", "id", "note", "outcome", "subject", "target"]);
    assert.equal(disable.subject, "person");

    assert.equal((await get("?admin=cli")).json.actions.length, 1);
    assert.equal((await get(`?admin=${adminId}`)).json.actions.length, 5);
    assert.equal((await get(`?target=${adminId}`)).json.actions.length, 1);
    assert.deepEqual((await get(`?admin=${adminId}&action=demote`)).json.actions.map((a: any) => a.outcome), ["refused", "ok"]);
    assert.deepEqual((await get("?action=promote&admin=cli")).json.actions.length, 1);
    assert.equal((await get("?action=delete")).json.error, "invalid_action");

    const seen: number[] = [];
    let before: string | null = null; // an opaque cursor since 005 (research R11)
    for (let i = 0; i < 10; i++) {
      const page: any = (await get(`?limit=2${before ? `&before=${before}` : ""}`)).json;
      seen.push(...page.actions.map((a: any) => a.id));
      before = page.next;
      if (before === null) break;
    }
    assert.deepEqual(seen, ids, "keyset paging walks every entry once");

    assert.equal((await h.request("GET", "/api/admin/actions", { cookie: userCookie })).status, 403);
    const writes = h.app.routes.filter((r: any) => r.path.startsWith("/api/admin/actions") && r.method !== "GET");
    assert.deepEqual(writes, [], "the trail cannot be changed through the API");
  } finally {
    await h.close();
  }
});
