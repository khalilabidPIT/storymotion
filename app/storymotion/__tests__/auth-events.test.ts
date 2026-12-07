import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startApp } from "./helpers/auth-harness.ts";

const require = createRequire(import.meta.url);
const { openStore } = require("../../../server/store/index.cjs");
const log = require("../../../server/log.cjs");
const cli = fileURLToPath(new URL("../../../server/cli/users.cjs", import.meta.url));

function countByType(store: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of store.events.listRecent(500)) out[e.type] = (out[e.type] || 0) + 1;
  return out;
}

/** Run `action` and return how many events of each type it added. */
async function delta(store: any, action: () => Promise<unknown> | unknown): Promise<Record<string, number>> {
  const before = countByType(store);
  await action();
  const after = countByType(store);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(after)) if (v !== (before[k] || 0)) out[k] = v - (before[k] || 0);
  return out;
}

test("each access action records exactly one event of its type (SC-006); no secrets in events or logs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sm-events-"));
  const store = openStore({ dataDir: dir });
  const h = await startApp({ STORYMOTION_SESSION_IDLE_MINUTES: "10" }, { store });
  const lines: string[] = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (s: string) => lines.push(String(s));
  log.setSilent(false);
  const cookies: string[] = [];
  const cliEnv = { ...process.env, STORYMOTION_DATA_DIR: dir };
  try {
    let cookie: string | null = null;
    assert.deepEqual(await delta(store, async () => (cookie = (await h.signInAs("dev-user")).cookie)), { sign_in: 1, user_created: 1 });
    cookies.push(cookie!);
    assert.deepEqual(await delta(store, () => h.signInAs("dev-user").then((r) => cookies.push(r.cookie!))), { sign_in: 1 });
    assert.deepEqual(await delta(store, () => h.signInAs("nobody")), { sign_in_refused: 1 });
    assert.deepEqual(await delta(store, () => h.request("POST", "/api/rich/slide", { body: { html: "<h1>secret deck</h1>" } })), { access_denied: 1 });
    assert.deepEqual(await delta(store, () => h.request("GET", "/api/admin/access-events", { cookie })), { access_denied: 1 });
    assert.deepEqual(await delta(store, () => h.request("POST", "/api/auth/sign-out", { cookie })), { sign_out: 1 });

    const second = cookies[1];
    h.clock.now += 11 * 60000;
    assert.deepEqual(await delta(store, () => h.request("GET", "/api/auth/me", { cookie: second })), { session_expired: 1 });

    const id = store.users.findBySubject("local", "local:dev-user").id;
    const runCli = (...a: string[]) => spawnSync(process.execPath, [cli, ...a], { env: cliEnv, encoding: "utf8" });
    assert.deepEqual(await delta(store, () => runCli("disable", id)), { user_disabled: 1 });
    assert.deepEqual(await delta(store, () => runCli("enable", id)), { user_enabled: 1 });
    assert.deepEqual(await delta(store, () => runCli("role", id, "admin")), { role_changed: 1 });

    const tokens = cookies.map((c) => c.split("=")[1]);
    const stored = JSON.stringify(store.events.listRecent(500));
    for (const t of tokens) {
      assert.ok(!stored.includes(t), "a session token is in the events");
      assert.ok(!lines.join("\n").includes(t), "a session token is in the logs");
    }
    assert.ok(!stored.includes("secret deck") && !lines.join("\n").includes("secret deck"), "request content leaked");
    assert.ok(!/sm_session/.test(lines.join("\n")), "cookie leaked to logs");
    assert.ok(lines.length > 0 && lines.every((l) => l.startsWith("{")), "logs are JSON lines");
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    log.setSilent(true);
    await h.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("if an event cannot be recorded, the action does not happen (FR-026)", async () => {
  const store = openStore({ memory: true });
  let failing = false;
  const append = store.events.append;
  const flaky = { ...store, events: { ...store.events, append: (e: unknown) => (failing ? (() => { throw new Error("disk full"); })() : append(e)) } };
  const h = await startApp({}, { store: flaky });
  try {
    failing = true;
    const signIn = await h.signInAs("dev-user");
    assert.equal(signIn.status, 503);
    assert.equal(signIn.json.error, "audit_unavailable");
    assert.equal(signIn.cookie, null, "not signed in");
    assert.equal(store.users.list().length, 0, "profile rolled back");
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0, "session rolled back");

    const refused = await h.request("POST", "/api/rich/slide", { body: {} });
    assert.equal(refused.status, 503, "a refusal that cannot be recorded is still refused");

    failing = false;
    assert.equal((await h.signInAs("dev-user")).status, 200, "works again once recording works");
  } finally {
    await h.close();
    store.close();
  }
});
