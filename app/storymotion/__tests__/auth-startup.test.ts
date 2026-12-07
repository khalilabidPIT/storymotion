import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../../../server/storymotion-api.cjs", import.meta.url));

/** A clean environment: no inherited StoryMotion settings or hosting markers. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(STORYMOTION_|STORYLINE_)/.test(k) || k === "WEBSITE_SITE_NAME" || k === "CONTAINER_APP_NAME") continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

/** Start the real server; resolve with its exit code, or with the port once it listens. */
function start(extra: Record<string, string>): Promise<{ code: number | null; output: string; port?: number; kill: () => void }> {
  const dataDir = mkdtempSync(join(tmpdir(), "sm-start-"));
  const child = spawn(process.execPath, [entry], {
    env: cleanEnv({ STORYMOTION_API_PORT: "0", STORYMOTION_DATA_DIR: dataDir, ...extra }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  const kill = () => {
    child.kill();
    setTimeout(() => rmSync(dataDir, { recursive: true, force: true }), 300);
  };
  return new Promise((resolve) => {
    const timer = setTimeout(() => (kill(), resolve({ code: null, output, kill })), 15000);
    const onData = (d: Buffer) => {
      output += d.toString();
      for (const line of output.split("\n")) {
        try {
          const j = JSON.parse(line);
          if (j.event === "server_started") {
            clearTimeout(timer);
            resolve({ code: null, output, port: j.port, kill });
          }
        } catch {
          /* not a JSON line */
        }
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      rmSync(dataDir, { recursive: true, force: true });
      resolve({ code, output, kill: () => {} });
    });
  });
}

test("production + local sign-in: refuses to start (FR-009, SC-004)", async () => {
  const r = await start({ STORYMOTION_ENV: "production", STORYMOTION_AUTH_PROVIDER: "local" });
  assert.notEqual(r.code, null, "server started in production with local sign-in");
  assert.notEqual(r.code, 0);
  assert.match(r.output, /startup_refused/);
  assert.match(r.output, /local development sign-in/i);
});

test("an Azure hosting marker counts as production", async () => {
  const r = await start({ CONTAINER_APP_NAME: "storymotion", STORYMOTION_AUTH_PROVIDER: "local" });
  assert.notEqual(r.code, null);
  assert.notEqual(r.code, 0);
});

test("production with no sign-in method, or an unknown one: refuses to start", async () => {
  const none = await start({ STORYMOTION_ENV: "production" });
  assert.notEqual(none.code, null);
  assert.match(none.output, /No sign-in method/);
  const unknown = await start({ STORYMOTION_ENV: "production", STORYMOTION_AUTH_PROVIDER: "nope" });
  assert.notEqual(unknown.code, null);
  assert.match(unknown.output, /Unknown sign-in method/);
});

test("development starts (even with NODE_ENV=production) and answers health", async () => {
  const r = await start({ NODE_ENV: "production" });
  try {
    assert.ok(r.port, `server did not start: ${r.output}`);
    const res = await fetch(`http://127.0.0.1:${r.port}/api/health`);
    assert.deepEqual(await res.json(), { ok: true });
    assert.doesNotMatch(r.output, /ExperimentalWarning/, "logs stay JSON lines");
  } finally {
    r.kill();
  }
});
