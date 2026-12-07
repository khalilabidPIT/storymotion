import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startApp, type Harness } from "./helpers/auth-harness.ts";

let h: Harness;
before(async () => {
  h = await startApp();
});
after(() => h.close());

const PUBLIC_ROUTES = ["GET /api/health", "GET /api/auth/providers", "POST /api/auth/local/sign-in", "POST /api/auth/sign-out"];

test("the public allow-list is exactly health, providers, local sign-in and sign-out (FR-003)", () => {
  const publicKeys = h.app.routes.filter((r: any) => r.access === "public").map((r: any) => r.key).sort();
  assert.deepEqual(publicKeys, [...PUBLIC_ROUTES].sort());
});

test("every non-public route refuses a signed-out request with 401 not_signed_in (SC-001)", async () => {
  const protectedRoutes = h.app.routes.filter((r: any) => r.access !== "public");
  assert.ok(protectedRoutes.length >= 8, "expected the AI, me and admin routes");
  for (const r of protectedRoutes) {
    // Path parameters (002-workspace) get a sample value; a literal ":id" would just be 404.
    const path = r.path.replace(/:[A-Za-z]+/g, "sample1");
    const reply = await h.request(r.method, path, { body: r.method === "GET" || r.method === "DELETE" ? undefined : {} });
    assert.equal(reply.status, 401, `${r.key} returned ${reply.status}`);
    assert.equal(reply.json?.error, "not_signed_in", `${r.key} error`);
  }
});

test("each refusal is recorded once as access_denied", async () => {
  const before = h.store.events.listRecent(500).length;
  await h.request("POST", "/api/rich/slide", { body: {} });
  const events = h.store.events.listRecent(500);
  assert.equal(events.length, before + 1);
  assert.equal(events[0].type, "access_denied");
  assert.equal(events[0].reason, "not_signed_in");
  assert.equal(events[0].capability, "POST /api/rich/slide");
});

test("an unknown or garbage session cookie is treated as signed out", async () => {
  const reply = await h.request("GET", "/api/auth/me", { cookie: "sm_session=not-a-real-token" });
  assert.equal(reply.status, 401);
  assert.equal(reply.json.error, "not_signed_in");
});

test("CSRF: non-GET requests need the StoryMotion header and an allowed Origin", async () => {
  const noHeader = await h.request("POST", "/api/rich/slide", { body: {}, csrf: false, headers: { origin: "http://127.0.0.1:3018" } });
  assert.equal(noHeader.status, 403);
  assert.equal(noHeader.json.error, "csrf");
  const foreign = await h.request("POST", "/api/rich/slide", { body: {}, csrf: false, headers: { "x-storymotion-request": "1", origin: "https://evil.example" } });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.json.error, "csrf");
  const noOrigin = await h.request("POST", "/api/rich/slide", { body: {}, csrf: false, headers: { "x-storymotion-request": "1" } });
  assert.equal(noOrigin.status, 403);
});

test("a large anonymous upload is refused before its body is read", async () => {
  const started = Date.now();
  const reply = await h.request("POST", "/api/rich/open-pptx", { rawBody: Buffer.alloc(8 * 1024 * 1024, 97) });
  assert.equal(reply.status, 401);
  assert.ok(Date.now() - started < 5000, "refusal should be quick");
});

test("health reveals nothing; no CORS headers; unknown paths are 404", async () => {
  const health = await h.request("GET", "/api/health");
  assert.deepEqual(health.json, { ok: true });
  assert.equal(health.headers["access-control-allow-origin"], undefined);
  const missing = await h.request("GET", "/api/nope");
  assert.equal(missing.status, 404);
  const options = await h.request("OPTIONS", "/api/rich/slide", { csrf: false });
  assert.equal(options.headers["access-control-allow-origin"], undefined);
});

test("a signed-in person gets their profile from /api/auth/me, fast", async () => {
  const signIn = await h.signInAs("dev-user");
  assert.equal(signIn.status, 200);
  const me = await h.request("GET", "/api/auth/me", { cookie: signIn.cookie });
  assert.equal(me.status, 200);
  assert.deepEqual(Object.keys(me.json.user).sort(), ["displayName", "email", "id", "role"]);
  assert.equal(me.json.user.displayName, "Dana Developer");
  assert.equal(me.json.user.role, "user");

  const started = performance.now();
  for (let i = 0; i < 50; i++) await h.request("GET", "/api/auth/me", { cookie: signIn.cookie });
  const mean = (performance.now() - started) / 50;
  assert.ok(mean < 20, `mean /api/auth/me took ${mean.toFixed(1)} ms`);
});

test("a signed-in person reaches the AI routes (the handler runs, not the gate)", async () => {
  const signIn = await h.signInAs("dev-user");
  const reply = await h.request("POST", "/api/interview", { cookie: signIn.cookie, body: {} });
  // The handler itself rejects the empty idea: proves the request passed the gate.
  assert.equal(reply.status, 502);
  assert.equal(reply.json.error, "missing idea");
});
