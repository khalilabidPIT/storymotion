import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { openStore } = require("../../../server/store/index.cjs");
const cli = fileURLToPath(new URL("../../../server/cli/users.cjs", import.meta.url));

let dir: string;
let store: any; // held open the whole time, like a running server (WAL + busy timeout)
let dana: any;
const AT = "2026-11-11T10:00:00.000Z";

function run(...args: string[]) {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(STORYMOTION_|STORYLINE_)/.test(k)) env[k] = v;
  const r = spawnSync(process.execPath, [cli, ...args], { env: { ...env, STORYMOTION_DATA_DIR: dir }, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), "sm-cli-"));
  store = openStore({ dataDir: dir });
  dana = store.users.createFromIdentity({ provider: "local", identity: { subject: "local:dev-user", displayName: "Dana Developer", email: "dana.user@storymotion.local" }, role: "user", at: AT });
  store.users.createFromIdentity({ provider: "local", identity: { subject: "local:twin-a", displayName: "Twin A", email: "twin@storymotion.local" }, role: "user", at: AT });
  store.users.createFromIdentity({ provider: "local", identity: { subject: "local:twin-b", displayName: "Twin B", email: "twin@storymotion.local" }, role: "user", at: AT });
  store.sessions.create({ idHash: "h-dana", userId: dana.id, at: AT, expiresAt: "2099-01-01T00:00:00.000Z" });
});
after(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const actor = `cli:${userInfo().username}`;
const lastEvent = () => store.events.listRecent(1)[0];

test("list shows every person", () => {
  const r = run("list");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /dana\.user@storymotion\.local/);
  assert.match(r.out, /Dana Developer/);
  assert.match(r.out, /active/);
});

test("disable (by email, any case) is recorded with the CLI actor; idempotent", () => {
  const before = store.events.listRecent(500).length;
  const r = run("disable", "DANA.USER@storymotion.local");
  assert.equal(r.code, 0, r.err);
  assert.equal(store.users.getById(dana.id).status, "disabled");
  // Sessions stay until the next request, so the server can answer "disabled" (auth-sessions.test.ts).
  assert.ok(store.sessions.getByHash("h-dana"), "session kept for the server to refuse with reason disabled");
  assert.deepEqual([lastEvent().type, lastEvent().actor, lastEvent().user?.id], ["user_disabled", actor, dana.id]);
  assert.equal(run("disable", dana.id).code, 0, "disabling again succeeds");
  assert.equal(store.events.listRecent(500).length, before + 1, "no second event");
});

test("enable restores access", () => {
  assert.equal(run("enable", dana.id).code, 0);
  assert.equal(store.users.getById(dana.id).status, "active");
  assert.equal(lastEvent().type, "user_enabled");
});

test("role changes the role and records from/to", () => {
  assert.equal(run("role", "dana.user@storymotion.local", "admin").code, 0);
  assert.equal(store.users.getById(dana.id).role, "admin");
  assert.equal(lastEvent().type, "role_changed");
  assert.deepEqual(lastEvent().detail, { from: "user", to: "admin" });
  assert.equal(run("role", dana.id, "owner").code, 2, "unknown role is a usage error");
});

test("an email shared by two people is refused (use the id)", () => {
  const r = run("disable", "twin@storymotion.local");
  assert.equal(r.code, 1);
  assert.match(r.err, /more than one/i);
});

test("unknown person → exit 1; bad usage → exit 2", () => {
  assert.equal(run("disable", "nobody@storymotion.local").code, 1);
  assert.equal(run().code, 2);
  assert.equal(run("explode").code, 2);
  assert.equal(run("disable").code, 2);
});

test("events prints recent access events", () => {
  const r = run("events", "--limit", "3");
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /role_changed/);
  assert.equal(r.out.trim().split("\n").filter((l) => /^\d{4}-/.test(l)).length, 3);
});

test("--reason is kept as the note, and the last active admin cannot be demoted or disabled (004-admin)", () => {
  const boss = store.users.createFromIdentity({ provider: "local", identity: { subject: "local:boss", displayName: "Boss", email: "boss@storymotion.local" }, role: "admin", at: AT });
  // Dana may still be an admin from an earlier test: make Boss the only active admin.
  for (const u of store.users.list()) if (u.id !== boss.id && u.role === "admin") store.users.setRole(u.id, "user");
  let r = run("role", boss.id, "user", "--reason", "rotation");
  assert.equal(r.code, 1);
  assert.match(r.err, /at least one active admin/);
  assert.equal(store.users.getById(boss.id).role, "admin");
  assert.deepEqual([lastEvent().outcome, lastEvent().reason, lastEvent().actor], ["refused", "last_admin", actor]);
  r = run("disable", boss.id);
  assert.equal(r.code, 1);
  assert.equal(store.users.getById(boss.id).status, "active");
  r = run("disable", dana.id, "--reason", "left the team");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(lastEvent().detail, { from: "active", to: "disabled", note: "left the team" });
  assert.equal(run("enable", dana.id, "--reason").code, 2, "--reason without text is a usage error");
  assert.equal(run("enable", dana.id).code, 0);
});
