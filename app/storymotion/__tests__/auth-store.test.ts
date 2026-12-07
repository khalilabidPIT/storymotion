import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { openStore } = require("../../../server/store/index.cjs");
const { migrate, MIGRATIONS } = require("../../../server/store/migrations.cjs");

const AT = "2026-11-11T10:00:00.000Z";
const identity = (n: string) => ({ subject: `local:${n}`, displayName: `Person ${n}`, email: `${n}@storymotion.local` });

test("migrations create every table and are idempotent", () => {
  const store = openStore({ memory: true });
  try {
    const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r: any) => r.name);
    for (const t of ["access_events", "schema_migrations", "sessions", "users"]) assert.ok(tables.includes(t), `missing table ${t}`);
    migrate(store.db, AT); // second run is a no-op
    const versions = store.db.prepare("SELECT version FROM schema_migrations").all().map((r: any) => r.version);
    assert.deepEqual(versions, MIGRATIONS.map((m: any) => m.version));
  } finally {
    store.close();
  }
});

test("a file database survives reopening (migrations are not re-applied)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sm-store-"));
  try {
    const a = openStore({ dataDir: dir });
    a.users.createFromIdentity({ provider: "local", identity: identity("a"), role: "user", at: AT });
    a.close();
    const b = openStore({ dataDir: dir });
    assert.equal(b.users.list().length, 1);
    assert.equal(String(b.db.prepare("PRAGMA journal_mode").get().journal_mode).toLowerCase(), "wal");
    b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("people are unique on (provider, subject), not on email", () => {
  const store = openStore({ memory: true });
  try {
    const u = store.users.createFromIdentity({ provider: "local", identity: identity("a"), role: "admin", at: AT });
    assert.equal(u.role, "admin");
    assert.equal(u.status, "active");
    assert.equal(u.email, "a@storymotion.local");
    assert.equal(store.users.findBySubject("local", "local:a")?.id, u.id);
    assert.throws(() => store.users.createFromIdentity({ provider: "local", identity: identity("a"), role: "user", at: AT }));
    // same email, other subject → a separate person
    const other = store.users.createFromIdentity({ provider: "local", identity: { ...identity("b"), email: "a@storymotion.local" }, role: "user", at: AT });
    assert.notEqual(other.id, u.id);
    assert.equal(store.users.findByEmail("A@storymotion.local").length, 2, "email lookup is case-insensitive");
    assert.throws(() => store.users.setRole(u.id, "owner"), "role is restricted to user/admin");
  } finally {
    store.close();
  }
});

test("access events are append-only", () => {
  const store = openStore({ memory: true });
  try {
    const id = store.events.append({ at: AT, type: "sign_in", outcome: "ok" });
    assert.equal(typeof store.events.update, "undefined");
    assert.equal(typeof store.events.delete, "undefined");
    assert.throws(() => store.db.prepare("UPDATE access_events SET outcome = 'refused' WHERE id = ?").run(id), /append-only/);
    assert.throws(() => store.db.prepare("DELETE FROM access_events WHERE id = ?").run(id), /append-only/);
    assert.throws(() => store.events.append({ at: AT, type: "made_up", outcome: "ok" }), "unknown event types are rejected");
    assert.equal(store.events.listRecent(10).length, 1);
  } finally {
    store.close();
  }
});

test("sessions are stored by hash and removed with their person", () => {
  const store = openStore({ memory: true });
  try {
    const u = store.users.createFromIdentity({ provider: "local", identity: identity("a"), role: "user", at: AT });
    store.sessions.create({ idHash: "h1", userId: u.id, at: AT, expiresAt: AT, userAgent: "x".repeat(500) });
    const s = store.sessions.getByHash("h1");
    assert.equal(s.userId, u.id);
    assert.equal(s.userAgent.length, 200, "user agent truncated");
    store.sessions.deleteForUser(u.id);
    assert.equal(store.sessions.getByHash("h1"), null);
  } finally {
    store.close();
  }
});

test("no password or secret is stored anywhere (FR-010)", () => {
  const store = openStore({ memory: true });
  try {
    const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r: any) => r.name);
    for (const t of tables) {
      for (const col of store.db.prepare(`PRAGMA table_info(${t})`).all() as any[]) {
        const name = String(col.name);
        if (t === "sessions" && name === "id_hash") continue;
        assert.doesNotMatch(name, /pass|secret|hash|token/i, `${t}.${name} looks like a credential column`);
      }
    }
  } finally {
    store.close();
  }
});
