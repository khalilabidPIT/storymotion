import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { T0, deckContent, stored } from "./helpers/workspace-fixtures.ts";

const require = createRequire(import.meta.url);
const { openStore, quietSqliteWarning } = require("../../../server/store/index.cjs");
const { createPeopleAdmin, AdminRefused, AdminInvalid, NotFound } = require("../../../server/admin/people.cjs");
const { AuditUnavailable } = require("../../../server/auth/errors.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);
quietSqliteWarning();

function person(store: any, name: string, role = "user") {
  return store.users.createFromIdentity({
    provider: "local",
    identity: { subject: `local:${name}`, displayName: name, email: `${name}@storymotion.local` },
    role,
    at: T0,
  });
}

/** A recorder like auth.recordEvent: adds the time, throws AuditUnavailable on failure. */
const recorderFor = (store: any) => (event: any) => {
  try {
    store.events.append({ at: T0, ...event });
  } catch (e) {
    throw new AuditUnavailable(e);
  }
};

function setup() {
  const store = openStore({ memory: true });
  const alex = person(store, "alex", "admin");
  const dana = person(store, "dana");
  const people = createPeopleAdmin({ store });
  const recordEvent = recorderFor(store);
  const asAlex = { kind: "admin", id: alex.id };
  return { store, alex, dana, people, recordEvent, asAlex };
}

const adminEvents = (store: any) =>
  store.db.prepare("SELECT * FROM access_events WHERE type IN ('user_disabled','user_enabled','role_changed') ORDER BY id").all() as any[];

test("disable, enable, promote and demote change the person and record one trail entry each", () => {
  const { store, alex, dana, people, recordEvent, asAlex } = setup();
  const capability = "POST /api/admin/people/:id/status";
  let r = people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "  left the team  ", capability, recordEvent });
  assert.equal(r.person.status, "disabled");
  r = people.changeStatus({ actor: asAlex, targetId: dana.id, status: "active", note: "", capability, recordEvent });
  assert.equal(r.person.status, "active");
  r = people.changeRole({ actor: asAlex, targetId: dana.id, role: "admin", capability, recordEvent });
  assert.equal(r.person.role, "admin");
  r = people.changeRole({ actor: asAlex, targetId: dana.id, role: "user", note: "temporary only", capability, recordEvent });
  assert.equal(r.person.role, "user");

  const rows = adminEvents(store);
  assert.deepEqual(rows.map((e) => e.type), ["user_disabled", "user_enabled", "role_changed", "role_changed"]);
  for (const e of rows) {
    assert.equal(e.user_id, dana.id);
    assert.equal(e.actor, `user:${alex.id}`);
    assert.equal(e.outcome, "ok");
    assert.equal(e.reason, null);
    assert.equal(e.capability, capability);
  }
  assert.deepEqual(rows.map((e) => JSON.parse(e.detail)), [
    { from: "active", to: "disabled", note: "left the team" },
    { from: "disabled", to: "active" },
    { from: "user", to: "admin" },
    { from: "admin", to: "user", note: "temporary only" },
  ]);
  store.close();
});

test("a reason is required to disable or demote, limited to 500 characters; nothing is recorded", () => {
  const { store, alex, dana, people, recordEvent, asAlex } = setup();
  person(store, "sam", "admin");
  for (const note of [undefined, "", "   "]) {
    assert.throws(() => people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note, recordEvent }), (e: any) => e instanceof AdminInvalid && e.code === "reason_required");
  }
  const sam = store.users.findByEmail("sam@storymotion.local")[0];
  assert.throws(() => people.changeRole({ actor: asAlex, targetId: sam.id, role: "user", note: " ", recordEvent }), (e: any) => e.code === "reason_required");
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "x".repeat(501), recordEvent }), (e: any) => e.code === "reason_too_long");
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: dana.id, status: "gone", note: "x", recordEvent }), (e: any) => e.code === "invalid_status");
  assert.throws(() => people.changeRole({ actor: asAlex, targetId: dana.id, role: "owner", recordEvent }), (e: any) => e.code === "invalid_role");
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: "nobody", status: "active", recordEvent }), (e: any) => e instanceof NotFound);
  assert.ok(people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "x".repeat(500), recordEvent }).person);
  assert.equal(adminEvents(store).length, 1);
  assert.equal(store.users.getById(alex.id).status, "active");
  store.close();
});

test("asking for the state a person is already in changes and records nothing", () => {
  const { store, dana, people, recordEvent, asAlex } = setup();
  const r = people.changeStatus({ actor: asAlex, targetId: dana.id, status: "active", recordEvent });
  assert.equal(r.unchanged, true);
  assert.equal(people.changeRole({ actor: asAlex, targetId: dana.id, role: "user", note: "x", recordEvent }).unchanged, true);
  assert.equal(adminEvents(store).length, 0);
  store.close();
});

test("an admin cannot disable or demote themselves; the refusal is recorded", () => {
  const { store, alex, people, recordEvent, asAlex } = setup();
  person(store, "sam", "admin"); // so the last-admin rule is not what refuses
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: alex.id, status: "disabled", note: "x", recordEvent }), (e: any) => e instanceof AdminRefused && e.code === "self");
  assert.throws(() => people.changeRole({ actor: asAlex, targetId: alex.id, role: "user", note: "x", recordEvent }), (e: any) => e.code === "self");
  const rows = adminEvents(store);
  assert.deepEqual(rows.map((e) => [e.type, e.outcome, e.reason, e.user_id]), [
    ["user_disabled", "refused", "self", alex.id],
    ["role_changed", "refused", "self", alex.id],
  ]);
  assert.equal(JSON.parse(rows[1].detail).to, "user");
  const after = store.users.getById(alex.id);
  assert.deepEqual([after.role, after.status], ["admin", "active"]);
  store.close();
});

test("the last active admin cannot be disabled or demoted (also by the CLI); a disabled admin does not count", () => {
  const { store, alex, people, recordEvent } = setup();
  const cli = { kind: "cli", name: "khalil" };
  const sam = person(store, "sam", "admin");
  people.changeStatus({ actor: cli, targetId: sam.id, status: "disabled", recordEvent }); // sam is now a disabled admin
  assert.throws(() => people.changeRole({ actor: cli, targetId: alex.id, role: "user", recordEvent }), (e: any) => e instanceof AdminRefused && e.code === "last_admin");
  assert.throws(() => people.changeStatus({ actor: cli, targetId: alex.id, status: "disabled", recordEvent }), (e: any) => e.code === "last_admin");
  const rows = adminEvents(store);
  assert.deepEqual(rows.map((e) => [e.type, e.outcome, e.reason]), [
    ["user_disabled", "ok", null],
    ["role_changed", "refused", "last_admin"],
    ["user_disabled", "refused", "last_admin"],
  ]);
  assert.ok(rows.every((e) => e.actor === "cli:khalil"), "CLI actor");
  // The CLI has no self rule and needs no reason; demoting a disabled admin is allowed.
  assert.equal(people.changeRole({ actor: cli, targetId: sam.id, role: "user", recordEvent }).person.role, "user");
  assert.equal(store.admin.countActiveAdmins({}), 1);
  store.close();
});

test("an admin who lost the role a moment earlier is refused 'forbidden', recorded, target unchanged", () => {
  const { store, alex, dana, people, recordEvent, asAlex } = setup();
  person(store, "sam", "admin");
  store.users.setRole(alex.id, "user"); // after the router's role check, before the write
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "x", recordEvent }), (e: any) => e instanceof AdminRefused && e.code === "forbidden");
  store.users.setRole(alex.id, "admin");
  store.users.setStatus(alex.id, "disabled");
  assert.throws(() => people.changeRole({ actor: asAlex, targetId: dana.id, role: "admin", recordEvent }), (e: any) => e.code === "forbidden");
  const rows = adminEvents(store);
  assert.deepEqual(rows.map((e) => [e.type, e.outcome, e.reason, e.user_id]), [
    ["user_disabled", "refused", "forbidden", dana.id],
    ["role_changed", "refused", "forbidden", dana.id],
  ]);
  const d = store.users.getById(dana.id);
  assert.deepEqual([d.role, d.status], ["user", "active"]);
  store.close();
});

test("if the trail entry cannot be written, the change is rolled back", () => {
  const { store, dana, people, asAlex } = setup();
  const failing = () => {
    throw new AuditUnavailable(new Error("disk full"));
  };
  assert.throws(() => people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "x", recordEvent: failing }), AuditUnavailable);
  assert.equal(store.users.getById(dana.id).status, "active");
  store.close();
});

test("disable and role changes never touch the person's presentations", () => {
  const { store, dana, people, recordEvent, asAlex } = setup();
  store.decks.create(dana.id, { clientRef: "r1", cause: "created", at: T0, ...stored(deckContent("Plan")) });
  const snapshot = () =>
    JSON.stringify([
      store.db.prepare("SELECT id, revision, updated_at, deleted_at, content FROM decks ORDER BY id").all(),
      store.db.prepare("SELECT count(*) AS n FROM deck_versions").get(),
      store.db.prepare("SELECT count(*) AS n FROM deck_assets").get(),
    ]);
  const before = snapshot();
  people.changeStatus({ actor: asAlex, targetId: dana.id, status: "disabled", note: "x", recordEvent });
  people.changeRole({ actor: asAlex, targetId: dana.id, role: "admin", recordEvent });
  people.changeStatus({ actor: asAlex, targetId: dana.id, status: "active", recordEvent });
  assert.equal(snapshot(), before);
  store.close();
});

test("sequential race on one database (SC-006): two admins demoting or disabling each other leave one active admin", () => {
  for (const firstIsDisable of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), "sm-race-"));
    const s1 = openStore({ dataDir: dir, blobDir: join(dir, "blobs") });
    const s2 = openStore({ dataDir: dir, blobDir: join(dir, "blobs") });
    try {
      const a = person(s1, "a", "admin");
      const b = person(s1, "b", "admin");
      // node:sqlite is synchronous, so the two transactions serialise: this proves each one
      // re-reads the actor and the admin count inside its write, not true parallelism.
      const p1 = createPeopleAdmin({ store: s1 });
      const p2 = createPeopleAdmin({ store: s2 });
      if (firstIsDisable) p1.changeStatus({ actor: { kind: "admin", id: a.id }, targetId: b.id, status: "disabled", note: "x", recordEvent: recorderFor(s1) });
      else p1.changeRole({ actor: { kind: "admin", id: a.id }, targetId: b.id, role: "user", note: "x", recordEvent: recorderFor(s1) });
      assert.throws(
        () => p2.changeRole({ actor: { kind: "admin", id: b.id }, targetId: a.id, role: "user", note: "x", recordEvent: recorderFor(s2) }),
        (e: any) => e instanceof AdminRefused && e.code === "forbidden",
      );
      assert.equal(s2.admin.countActiveAdmins({}), 1);
      assert.equal(s2.users.getById(a.id).role, "admin");
    } finally {
      s1.close();
      s2.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
