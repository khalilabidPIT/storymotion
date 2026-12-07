import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import http from "node:http";
import { createRequire } from "node:module";
import { csrfHeaders } from "./helpers/auth-harness.ts";

const require = createRequire(import.meta.url);
const { createRouter, sendJson } = require("../../../server/router.cjs");
const log = require("../../../server/log.cjs");
log.setSilent(true);

// A router with a stub auth: a "sid=ok" cookie is a signed-in user, anything else is signed out.
const recorded: any[] = [];
const auth = {
  recordEvent: (e: any) => recorded.push(e),
  resolveRequest: (req: http.IncomingMessage) =>
    /sid=ok/.test(req.headers.cookie || "") ? { user: { id: "u1", role: "user" }, session: {} } : { reason: "not_signed_in" },
};
const config = { allowedOrigins: [csrfHeaders.origin] };
let reads = 0;
const router = createRouter({
  auth,
  config,
  routes: [
    { method: "GET", path: "/api/x/list", handler: ({ res }: any) => sendJson(res, 200, { exact: true }) },
    { method: "GET", path: "/api/x/:id", handler: ({ res, params }: any) => sendJson(res, 200, { params }) },
    { method: "GET", path: "/api/x/:id/y/:sub", handler: ({ res, params }: any) => sendJson(res, 200, { params }) },
    {
      method: "PUT",
      path: "/api/x/:id/raw",
      body: "raw",
      bodyLimit: 1000,
      handler: ({ res, body, params }: any) => {
        reads++;
        sendJson(res, 200, { isBuffer: Buffer.isBuffer(body), length: body.length, first: body[0], id: params.id });
      },
    },
    { method: "POST", path: "/api/x/big", bodyLimit: 50000000, handler: ({ res }: any) => sendJson(res, 200, {}) },
  ],
});

let url = "";
let server: http.Server;
before(async () => {
  server = http.createServer((req, res) => router.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => new Promise<void>((r) => (server.closeAllConnections?.(), server.close(() => r()))));

function call(method: string, path: string, { body, headers = {} }: { body?: Buffer; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const req = http.request(url + path, { method, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const t = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode || 0, json: t ? JSON.parse(t) : null });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
const signedIn = { cookie: "sid=ok" };

test("path parameters are matched segment by segment and passed to the handler", async () => {
  assert.deepEqual((await call("GET", "/api/x/abc-1_2", { headers: signedIn })).json, { params: { id: "abc-1_2" } });
  assert.deepEqual((await call("GET", "/api/x/a/y/b", { headers: signedIn })).json, { params: { id: "a", sub: "b" } });
});

test("exact routes win over parameter routes", async () => {
  assert.deepEqual((await call("GET", "/api/x/list", { headers: signedIn })).json, { exact: true });
});

test("parameters outside [A-Za-z0-9_-]{1,64} are not found", async () => {
  assert.equal((await call("GET", "/api/x/a.b", { headers: signedIn })).status, 404);
  assert.equal((await call("GET", `/api/x/${"a".repeat(65)}`, { headers: signedIn })).status, 404);
  assert.equal((await call("GET", "/api/x/%2e%2e", { headers: signedIn })).status, 404);
  assert.equal((await call("GET", "/api/x/a/y", { headers: signedIn })).status, 404);
});

test("a large upload to an unknown path gets its 404, not a reset connection", async () => {
  // A newer app posting a big file to a route an older server lacks (seen as "Failed to fetch").
  const r = await call("POST", "/api/x/missing/upload", { body: Buffer.alloc(20000000, 65), headers: { ...signedIn, ...csrfHeaders } });
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: "not found" });
});

test("a raw route receives the bytes as a Buffer", async () => {
  const r = await call("PUT", "/api/x/k1/raw", { body: Buffer.from([7, 8, 9]), headers: { ...signedIn, ...csrfHeaders, "content-type": "image/png" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { isBuffer: true, length: 3, first: 7, id: "k1" });
});

test("a raw route enforces its own body limit", async () => {
  const r = await call("PUT", "/api/x/k1/raw", { body: Buffer.alloc(5000), headers: { ...signedIn, ...csrfHeaders } });
  assert.equal(r.status, 413);
});

test("signed-out and CSRF refusals on parameter and raw routes happen before the body is read", async () => {
  const before = reads;
  assert.equal((await call("PUT", "/api/x/k1/raw", { body: Buffer.alloc(10), headers: csrfHeaders })).status, 401);
  assert.equal((await call("PUT", "/api/x/k1/raw", { body: Buffer.alloc(10), headers: signedIn })).status, 403);
  assert.equal((await call("GET", "/api/x/k1")).status, 401);
  assert.equal(reads, before, "handler ran for a refused request");
});
