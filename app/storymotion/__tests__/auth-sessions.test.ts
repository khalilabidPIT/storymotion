import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";

const MIN = 60000;

test("idle expiry: after the inactivity limit the session ends with session_expired", async () => {
  const h = await startApp({ STORYMOTION_SESSION_IDLE_MINUTES: "30" });
  try {
    const { cookie } = await h.signInAs("dev-user");
    h.clock.now += 20 * MIN;
    assert.equal((await h.request("GET", "/api/auth/me", { cookie })).status, 200, "activity within the limit");
    h.clock.now += 20 * MIN; // 20 min since last activity: still fine (activity refreshed the session)
    assert.equal((await h.request("GET", "/api/auth/me", { cookie })).status, 200, "idle timer restarts on activity");
    h.clock.now += 31 * MIN;
    const r = await h.request("GET", "/api/auth/me", { cookie });
    assert.equal(r.status, 401);
    assert.equal(r.json.error, "session_expired");
    assert.match(String(r.headers["set-cookie"]), /Max-Age=0/, "cookie cleared");
    const e = h.store.events.listRecent(1)[0];
    assert.equal(e.type, "session_expired");
    assert.equal(h.store.events.listRecent(50).filter((x: any) => x.type === "session_expired").length, 1, "recorded once");
    assert.equal((await h.request("GET", "/api/auth/me", { cookie })).json.error, "not_signed_in", "session is gone");
  } finally {
    await h.close();
  }
});

test("absolute expiry: the maximum session length ends even an active session", async () => {
  const h = await startApp({ STORYMOTION_SESSION_MAX_HOURS: "2" });
  try {
    const { cookie } = await h.signInAs("dev-user");
    for (let i = 0; i < 2; i++) {
      h.clock.now += 50 * MIN; // active every 50 min: never idle
      assert.equal((await h.request("GET", "/api/auth/me", { cookie })).status, 200);
    }
    h.clock.now += 30 * MIN; // 130 min since sign-in > 2 h maximum
    const r = await h.request("GET", "/api/auth/me", { cookie });
    assert.equal(r.status, 401);
    assert.equal(r.json.error, "session_expired");
  } finally {
    await h.close();
  }
});

test("a disabled person is refused at sign-in and their open session ends (FR-022)", async () => {
  const h = await startApp();
  try {
    const { cookie, json } = await h.signInAs("dev-user");
    h.store.users.setStatus(json.user.id, "disabled");
    const r = await h.request("POST", "/api/rich/slide", { cookie, body: {} });
    assert.equal(r.status, 401);
    assert.equal(r.json.error, "disabled");
    let e = h.store.events.listRecent(1)[0];
    assert.deepEqual([e.type, e.reason], ["access_denied", "disabled"]);
    assert.equal(h.store.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(json.user.id).n, 0, "sessions deleted");

    const again = await h.signInAs("dev-user");
    assert.equal(again.status, 403);
    assert.equal(again.json.error, "disabled");
    assert.equal(again.cookie, null);
    e = h.store.events.listRecent(1)[0];
    assert.deepEqual([e.type, e.reason], ["sign_in_refused", "disabled"]);

    h.store.users.setStatus(json.user.id, "active");
    assert.equal((await h.signInAs("dev-user")).status, 200, "re-enabled person can sign in");
  } finally {
    await h.close();
  }
});

test("a role change applies on the next request without signing in again (FR-021)", async () => {
  const h = await startApp();
  try {
    const { cookie, json } = await h.signInAs("dev-user");
    assert.equal((await h.request("GET", "/api/admin/access-events", { cookie })).status, 403);
    h.store.users.setRole(json.user.id, "admin");
    assert.equal((await h.request("GET", "/api/admin/access-events", { cookie })).status, 200);
    assert.equal((await h.request("GET", "/api/auth/me", { cookie })).json.user.role, "admin");
  } finally {
    await h.close();
  }
});

test("two sessions for one person are independent; sign-out ends only its own", async () => {
  const h = await startApp();
  try {
    const a = (await h.signInAs("dev-user")).cookie;
    const b = (await h.signInAs("dev-user")).cookie;
    await h.request("POST", "/api/auth/sign-out", { cookie: a });
    assert.equal((await h.request("GET", "/api/auth/me", { cookie: a })).status, 401);
    assert.equal((await h.request("GET", "/api/auth/me", { cookie: b })).status, 200);
  } finally {
    await h.close();
  }
});
