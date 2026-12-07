import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";

test("providers lists the two default test accounts and nothing secret", async () => {
  const h = await startApp();
  try {
    const r = await h.request("GET", "/api/auth/providers");
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.provider, { id: "local", kind: "picker", label: "Local development sign-in" });
    assert.deepEqual(
      r.json.accounts.map((a: any) => [a.id, a.displayName, a.role]),
      [["dev-user", "Dana Developer", "user"], ["dev-admin", "Alex Admin", "admin"]],
    );
    for (const a of r.json.accounts) assert.deepEqual(Object.keys(a).sort(), ["displayName", "email", "id", "role"]);
  } finally {
    await h.close();
  }
});

test("signing in sets an HttpOnly, SameSite=Lax session cookie and returns the person", async () => {
  const h = await startApp();
  try {
    const r = await h.signInAs("dev-admin");
    assert.equal(r.status, 200);
    assert.equal(r.json.user.displayName, "Alex Admin");
    assert.equal(r.json.user.role, "admin");
    const raw = ([] as string[]).concat(r.headers["set-cookie"] || [])[0];
    assert.match(raw, /^sm_session=[A-Za-z0-9_-]{43};/);
    assert.match(raw, /HttpOnly/);
    assert.match(raw, /SameSite=Lax/);
    assert.match(raw, /Path=\//);
    assert.doesNotMatch(raw, /Secure/, "plain http on localhost");
    const token = r.cookie!.split("=")[1];
    const stored = h.store.db.prepare("SELECT id_hash FROM sessions").all().map((s: any) => s.id_hash);
    assert.ok(!stored.includes(token), "raw token must not be stored");
    const events = h.store.events.listRecent(10).map((e: any) => e.type);
    assert.deepEqual(events.slice(0, 2), ["sign_in", "user_created"]);
  } finally {
    await h.close();
  }
});

test("unknown account → 400 unknown_account, recorded as sign_in_refused", async () => {
  const h = await startApp();
  try {
    const r = await h.signInAs("nobody");
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "unknown_account");
    assert.equal(r.cookie, null);
    const e = h.store.events.listRecent(1)[0];
    assert.equal(e.type, "sign_in_refused");
    assert.equal(e.reason, "unknown_account");
  } finally {
    await h.close();
  }
});

test("local sign-in refuses non-loopback origins, even when they are allowed for the API", async () => {
  const h = await startApp({ STORYMOTION_ALLOWED_ORIGINS: "http://127.0.0.1:3018,https://demo.trycloudflare.com" });
  try {
    const r = await h.signInAs("dev-admin", { headers: { origin: "https://demo.trycloudflare.com" } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, "forbidden_origin");
    assert.equal(r.cookie, null);
  } finally {
    await h.close();
  }
});

test("the 11th sign-in attempt within a minute is rate limited (FR-027)", async () => {
  const h = await startApp();
  try {
    for (let i = 0; i < 10; i++) assert.notEqual((await h.signInAs("nobody")).status, 429, `attempt ${i + 1}`);
    const r = await h.signInAs("dev-user");
    assert.equal(r.status, 429);
    assert.equal(r.json.error, "rate_limited");
    assert.ok(Number(r.headers["retry-after"]) >= 1);
    h.clock.now += 61000;
    assert.equal((await h.signInAs("dev-user")).status, 200, "allowed again after the window");
  } finally {
    await h.close();
  }
});

test("STORYMOTION_LOCAL_ACCOUNTS overrides the defaults; a removed account can no longer sign in", async () => {
  const store = (await import("node:module")).createRequire(import.meta.url)("../../../server/store/index.cjs").openStore({ memory: true });
  const a = await startApp({}, { store });
  const first = await a.signInAs("dev-user");
  assert.equal(first.status, 200);
  await a.close();
  const b = await startApp({ STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([{ id: "qa", displayName: "Quinn QA", email: "qa@storymotion.local", role: "user" }]) }, { store });
  try {
    const providers = await b.request("GET", "/api/auth/providers");
    assert.deepEqual(providers.json.accounts.map((x: any) => x.id), ["qa"]);
    const removed = await b.signInAs("dev-user");
    assert.equal(removed.status, 400);
    assert.equal(removed.json.error, "unknown_account");
    assert.ok(store.users.findBySubject("local", "local:dev-user"), "the removed account's profile remains");
    assert.equal((await b.signInAs("qa")).status, 200);
  } finally {
    await b.close();
    store.close();
  }
});

test("sign-out ends the session; the old cookie no longer works (FR-019)", async () => {
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-user");
    assert.equal((await h.request("GET", "/api/auth/me", { cookie })).status, 200);
    const out = await h.request("POST", "/api/auth/sign-out", { cookie });
    assert.equal(out.status, 204);
    assert.match(String(out.headers["set-cookie"]), /sm_session=;.*Max-Age=0/);
    assert.equal(h.store.events.listRecent(1)[0].type, "sign_out");
    const after = await h.request("GET", "/api/auth/me", { cookie });
    assert.equal(after.status, 401);
    assert.equal((await h.request("POST", "/api/auth/sign-out")).status, 204, "signing out twice is fine");
  } finally {
    await h.close();
  }
});

// --- US3: profiles (FR-011..013) ---

test("first sign-in creates the profile; later sign-ins reuse it and update last sign-in", async () => {
  const h = await startApp();
  try {
    const first = await h.signInAs("dev-admin");
    const created = h.store.users.getById(first.json.user.id);
    assert.equal(created.role, "admin", "role from the provider's admin flag at creation");
    assert.equal(created.status, "active");
    assert.equal(created.provider, "local");
    assert.equal(created.subject, "local:dev-admin");
    assert.equal(created.createdAt, created.lastSignInAt);
    assert.equal(h.store.events.listRecent(5).filter((e: any) => e.type === "user_created").length, 1);

    h.clock.now += 3600000;
    const second = await h.signInAs("dev-admin");
    assert.equal(second.json.user.id, first.json.user.id, "same profile");
    const again = h.store.users.getById(first.json.user.id);
    assert.ok(Date.parse(again.lastSignInAt) > Date.parse(again.createdAt), "last sign-in updated");
    assert.equal(h.store.users.list().length, 1);
    assert.equal(h.store.events.listRecent(10).filter((e: any) => e.type === "user_created").length, 1, "no second user_created");
  } finally {
    await h.close();
  }
});

test("a changed display name or email for the same person updates the profile", async () => {
  const store = (await import("node:module")).createRequire(import.meta.url)("../../../server/store/index.cjs").openStore({ memory: true });
  const a = await startApp({}, { store });
  const id = (await a.signInAs("dev-user")).json.user.id;
  await a.close();
  const b = await startApp({ STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([{ id: "dev-user", displayName: "Dana D. Developer", email: "Dana.New@storymotion.local", role: "user" }]) }, { store });
  try {
    const r = await b.signInAs("dev-user");
    assert.equal(r.json.user.id, id);
    assert.equal(r.json.user.displayName, "Dana D. Developer");
    assert.equal(r.json.user.email, "dana.new@storymotion.local");
  } finally {
    await b.close();
    store.close();
  }
});

test("a role changed after creation is kept on the next sign-in (not reset by the provider)", async () => {
  const h = await startApp();
  try {
    const id = (await h.signInAs("dev-user")).json.user.id;
    h.store.users.setRole(id, "admin");
    assert.equal((await h.signInAs("dev-user")).json.user.role, "admin");
    const adminId = (await h.signInAs("dev-admin")).json.user.id;
    h.store.users.setRole(adminId, "user");
    assert.equal((await h.signInAs("dev-admin")).json.user.role, "user", "provider admin flag ignored after creation");
  } finally {
    await h.close();
  }
});

test("a new identity with an existing email is a separate person", async () => {
  const h = await startApp({
    STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([
      { id: "a", displayName: "A", email: "same@storymotion.local", role: "user" },
      { id: "b", displayName: "B", email: "same@storymotion.local", role: "user" },
    ]),
  });
  try {
    const a = await h.signInAs("a");
    const b = await h.signInAs("b");
    assert.notEqual(a.json.user.id, b.json.user.id);
  } finally {
    await h.close();
  }
});
