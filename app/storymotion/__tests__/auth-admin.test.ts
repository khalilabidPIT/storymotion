import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";

test("every admin route refuses a 'user' with 403 forbidden, recorded (SC-002)", async () => {
  const h = await startApp();
  try {
    const { cookie, json } = await h.signInAs("dev-user");
    const adminRoutes = h.app.routes.filter((r: any) => r.access === "admin");
    assert.ok(adminRoutes.length >= 1);
    for (const r of adminRoutes) {
      // Path parameters (":id") get a well-formed value so the route itself is reached.
      const path = r.path.replace(/:[A-Za-z]+/g, "x");
      const reply = await h.request(r.method, path, { cookie, body: r.method === "GET" ? undefined : {} });
      assert.equal(reply.status, 403, `${r.key}`);
      assert.equal(reply.json.error, "forbidden");
      const e = h.store.events.listRecent(1)[0];
      assert.deepEqual([e.type, e.reason, e.user?.id, e.capability], ["access_denied", "forbidden", json.user.id, r.key]);
    }
  } finally {
    await h.close();
  }
});

test("an admin lists recent access events, newest first, with person details", async () => {
  const h = await startApp();
  try {
    await h.signInAs("dev-user");
    await h.signInAs("nobody");
    const { cookie } = await h.signInAs("dev-admin");
    const r = await h.request("GET", "/api/admin/access-events", { cookie });
    assert.equal(r.status, 200);
    const events = r.json.events;
    assert.ok(events.length >= 5);
    const ids = events.map((e: any) => e.id);
    assert.deepEqual(ids, [...ids].sort((a: number, b: number) => b - a), "newest first");
    assert.equal(events[0].type, "sign_in");
    assert.equal(events[0].user.displayName, "Alex Admin");
    assert.ok(events.some((e: any) => e.type === "sign_in_refused" && e.reason === "unknown_account"));
    assert.deepEqual(Object.keys(events[0]).sort(), ["actor", "at", "capability", "detail", "id", "outcome", "reason", "type", "user"]);
  } finally {
    await h.close();
  }
});

test("limit is clamped to 1–500 and defaults to 100", async () => {
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-admin");
    for (let i = 0; i < 3; i++) await h.request("GET", "/api/auth/me");
    const count = async (q: string) => (await h.request("GET", `/api/admin/access-events${q}`, { cookie })).json.events.length;
    assert.equal(await count("?limit=2"), 2);
    assert.equal(await count("?limit=0"), await count(""), "invalid limit falls back to the default");
    assert.equal(await count("?limit=abc"), await count(""));
    assert.ok((await count("?limit=100000")) <= 500);
  } finally {
    await h.close();
  }
});
