/**
 * Test harness for the StoryMotion API (not a *.test file).
 * Starts createApp() on an ephemeral port with an in-memory database.
 */
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../../../server/config.cjs");
const { openStore, quietSqliteWarning } = require("../../../../server/store/index.cjs");
const { createApp } = require("../../../../server/app.cjs");
const { loadProvider } = require("../../../../server/auth/index.cjs");
const log = require("../../../../server/log.cjs");

export const APP_ORIGIN = "http://127.0.0.1:3018";
export const csrfHeaders = { "x-storymotion-request": "1", origin: APP_ORIGIN };

export interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  json: any;
  text: string;
  /** "sm_session=…" from Set-Cookie, if any. */
  cookie: string | null;
}

export interface RequestOptions {
  body?: unknown;
  rawBody?: string | Buffer;
  cookie?: string | null;
  headers?: Record<string, string>;
  /** Add the CSRF header + app Origin to non-GET requests (default true). */
  csrf?: boolean;
}

export interface Harness {
  url: string;
  config: any;
  store: any;
  app: any;
  /** Mutable clock (ms) used by config.now(). */
  clock: { now: number };
  request(method: string, path: string, opts?: RequestOptions): Promise<Reply>;
  signInAs(accountId: string, opts?: RequestOptions): Promise<Reply>;
  close(): Promise<void>;
}

log.setSilent(true);
quietSqliteWarning();

/** Start the app. `env` feeds loadConfig; `overrides` patch the resulting config. */
export async function startApp(env: Record<string, string> = {}, overrides: Record<string, unknown> = {}): Promise<Harness> {
  const clock = { now: Date.now() };
  const config = { ...loadConfig({ STORYMOTION_ENV: "development", ...env }), now: () => clock.now, ...overrides };
  const store = (overrides.store as any) ?? openStore({ memory: true });
  const provider = (overrides.provider as any) ?? loadProvider(config);
  // Tests never start a real browser for templates unless they pass one (templatesImpl.browser).
  // 012: no layout library build (AI, renderer) unless a test asks for one.
  const templatesImpl = { browser: null, layouts: { auto: false }, ...((overrides.templatesImpl as any) || {}) };
  const app = createApp({ config, store, provider, thumbnailer: overrides.thumbnailer, aiImpl: overrides.aiImpl, templatesImpl });
  const server = http.createServer(app.handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;

  function request(method: string, path: string, opts: RequestOptions = {}): Promise<Reply> {
    const { body, rawBody, cookie, headers = {}, csrf = true } = opts;
    const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    const h: Record<string, string> = { ...headers };
    if (csrf && method !== "GET") Object.assign(h, csrfHeaders, headers);
    if (payload !== undefined && !h["content-type"]) h["content-type"] = "application/json";
    // Node only frames a DELETE body when its length is given (browsers always send it).
    if (payload !== undefined && !h["content-length"]) h["content-length"] = String(Buffer.byteLength(payload));
    if (cookie) h.cookie = cookie;
    return new Promise((resolve, reject) => {
      const req = http.request(url + path, { method, headers: h, agent: false }, (res) => {
        res.on("error", reject);
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json: any = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            /* not JSON */
          }
          const setCookie = ([] as string[]).concat(res.headers["set-cookie"] || []);
          const sm = setCookie.find((c) => c.startsWith("sm_session=") && !c.startsWith("sm_session=;"));
          resolve({ status: res.statusCode || 0, headers: res.headers, json, text, cookie: sm ? sm.split(";")[0] : null });
        });
      });
      // Never hang: a connection error fails the request (the test then reports it).
      req.setTimeout(10000, () => req.destroy(new Error(`request timed out: ${method} ${path}`)));
      req.on("error", reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  return {
    url,
    config,
    store,
    app,
    clock,
    request,
    signInAs: (accountId, opts = {}) => request("POST", "/api/auth/local/sign-in", { ...opts, body: { accountId } }),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
        if (!overrides.store) store.close();
      }),
  };
}
