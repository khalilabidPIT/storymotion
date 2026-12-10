import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** Start a mock LLM server; `handler` gets the parsed request body. */
function mock(handler: (req: http.IncomingMessage, body: any, res: http.ServerResponse) => void): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => handler(req, JSON.parse(raw || "{}"), res));
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

/** llm.cjs reads its env at require time, so load a fresh copy per scenario. */
function loadLlm(env: Record<string, string>) {
  const path = require.resolve("../../../server/llm.cjs");
  delete require.cache[path];
  for (const k of Object.keys(process.env)) if (k.startsWith("STORYMOTION_") || k.startsWith("STORYLINE_")) delete process.env[k];
  Object.assign(process.env, env);
  return require(path);
}

test("disabled by default (claude CLI stays the backend)", () => {
  assert.equal(loadLlm({}).enabled(), false);
});

test("ollama: streams NDJSON, sends num_ctx, think:false and picks the vision model for images", async () => {
  const seen: any[] = [];
  const srv = await mock((req, body, res) => {
    seen.push({ url: req.url, body });
    res.write(JSON.stringify({ message: { content: "<think>hmm</think>Hel" } }) + "\n");
    res.write(JSON.stringify({ message: { content: "lo" }, done: true }) + "\n");
    res.end();
  });
  try {
    const llm = loadLlm({ STORYMOTION_LLM: "ollama", STORYMOTION_LLM_URL: srv.url, STORYMOTION_LLM_MODEL: "text-m", STORYMOTION_VISION_MODEL: "vision-m" });
    assert.equal(await llm.runLlmText("hi"), "Hello");
    assert.equal(await llm.runLlmText("look", { images: [{ mediaType: "image/png", data: "AAAA" }] }), "Hello");
    assert.equal(seen[0].url, "/api/chat");
    assert.equal(seen[0].body.model, "text-m");
    assert.equal(seen[0].body.think, false);
    assert.equal(seen[0].body.options.num_ctx, 16384);
    assert.equal(seen[1].body.model, "vision-m");
    assert.deepEqual(seen[1].body.messages[0].images, ["AAAA"]);
  } finally {
    srv.close();
  }
});

test("openai: SSE stream, bearer key and image_url data URIs", async () => {
  let seen: any;
  let auth = "";
  const srv = await mock((req, body, res) => {
    seen = body;
    auth = String(req.headers.authorization);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "A" } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "B" } }] })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });
  try {
    const llm = loadLlm({ STORYMOTION_LLM: "openai", STORYMOTION_LLM_URL: srv.url, STORYMOTION_LLM_MODEL: "m", STORYMOTION_LLM_API_KEY: "k" });
    assert.equal(await llm.runLlmText("q", { images: [{ mediaType: "image/png", data: "QQ" }] }), "AB");
    assert.equal(auth, "Bearer k");
    assert.equal(seen.messages[0].content[0].image_url.url, "data:image/png;base64,QQ");
  } finally {
    srv.close();
  }
});

test("copilot: uses isolated sessions with no tools and passes image blobs", async () => {
  const llm = loadLlm({ STORYMOTION_LLM: "copilot" });
  assert.equal(llm.enabled(), true);
  let command = "";
  let args: string[] = [];
  let options: any;
  const runner = llm.createCopilotRunner((cmd: string, argv: string[], opts: unknown) => {
    command = cmd;
    args = argv;
    options = opts;
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.pid = 123;
    child.kill = () => {};
    const attachment = argv[argv.indexOf("--attachment") + 1];
    assert.deepEqual(fs.readFileSync(attachment), Buffer.from("AAAA", "base64"));
    process.nextTick(() => {
      child.stdout.end("Copilot answer\n");
      child.exitCode = 0;
      child.emit("close", 0);
    });
    return child;
  }, (name: string) => ({
    COPILOT_CMD: "copilot",
    COPILOT_HOME: "copilot-home",
    COPILOT_MODEL: "test-model",
  } as Record<string, string>)[name]);
  assert.equal(
    await runner("make a slide", { images: [{ mediaType: "image/png", data: "AAAA" }] }),
    "Copilot answer",
  );
  const launchArgs = process.platform === "win32" && command === process.execPath ? args.slice(1) : args;
  assert.ok(command === "copilot" || command === process.execPath);
  assert.equal(launchArgs[0], "--prompt");
  assert.equal(launchArgs[1], "make a slide");
  assert.ok(launchArgs.includes("--available-tools=__storymotion_no_tools__"));
  assert.ok(launchArgs.includes("--disable-builtin-mcps"));
  assert.equal(options.env.COPILOT_HOME, "copilot-home");
  assert.ok(options.cwd.startsWith(os.tmpdir()));
  assert.equal(fs.existsSync(args[args.indexOf("--attachment") + 1]), false, "temporary image is removed");
});

test("copilot: launches the npm command shim through Node on Windows", () => {
  const llm = loadLlm({ STORYMOTION_LLM: "copilot" });
  const winPath = require("node:path").win32;
  const shim = winPath.join("C:\\tools", "copilot.cmd");
  const loader = winPath.join("C:\\tools", "node_modules", "@github", "copilot", "npm-loader.js");
  const files = new Set([shim, loader]);
  assert.deepEqual(
    llm.resolveCopilotLaunch("copilot", ["--prompt", "test"], {
      platform: "win32",
      pathValue: "C:\\tools",
      nodePath: "C:\\node.exe",
      exists: (file: string) => files.has(file),
    }),
    ["C:\\node.exe", [loader, "--prompt", "test"]],
  );
});

test("copilot: aborts in-flight generation when its signal is cancelled", async () => {
  const llm = loadLlm({ STORYMOTION_LLM: "copilot" });
  let aborted = false;
  const runner = llm.createCopilotRunner((command: string) => {
    if (command === "taskkill") {
      const killer = new EventEmitter();
      process.nextTick(() => killer.emit("close", 0));
      return killer;
    }
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.pid = 123;
    child.kill = () => { aborted = true; };
    return child;
  }, () => "copilot");
  const controller = new AbortController();
  const request = runner("make a slide", { signal: controller.signal });
  await new Promise<void>((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(request, (error: Error) => error.name === "AbortError");
  assert.equal(aborted, process.platform !== "win32");
});

test("copilot: moves large prompts into a temporary Word attachment", async () => {
  const llm = loadLlm({ STORYMOTION_LLM: "copilot" });
  const prompt = "Long prompt ".repeat(2500);
  let attachedText = "";
  const runner = llm.createCopilotRunner((_command: string, args: string[]) => {
    const attachment = args[args.indexOf("--attachment") + 1];
    const zip = new (require("adm-zip"))(fs.readFileSync(attachment));
    attachedText = zip.readAsText("word/document.xml");
    const child: any = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.pid = 123;
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.end("Copilot answer");
      child.exitCode = 0;
      child.emit("close", 0);
    });
    return child;
  }, () => "copilot");
  assert.equal(await runner(prompt), "Copilot answer");
  assert.match(attachedText, /Long prompt/);
  assert.ok(attachedText.includes("Long prompt ".repeat(100)));
});

test("errors: HTTP failure, missing model, abort", async () => {
  const srv = await mock((_req, _body, res) => { res.statusCode = 500; res.end("boom"); });
  try {
    const llm = loadLlm({ STORYMOTION_LLM: "ollama", STORYMOTION_LLM_URL: srv.url, STORYMOTION_LLM_MODEL: "m" });
    await assert.rejects(llm.runLlmText("x"), /HTTP 500/);
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(llm.runLlmText("x", { signal: ac.signal }), (e: Error) => e.name === "AbortError");
    const noModel = loadLlm({ STORYMOTION_LLM: "ollama" });
    await assert.rejects(noModel.runLlmText("x"), /STORYMOTION_LLM_MODEL/);
  } finally {
    srv.close();
  }
});

test("legacy STORYLINE_* settings still work, STORYMOTION_* wins", () => {
  const { env } = require("../../../server/env.cjs");
  const saved = { ...process.env };
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = (m: string) => warnings.push(m);
  try {
    for (const k of Object.keys(process.env)) if (k.startsWith("STORYMOTION_") || k.startsWith("STORYLINE_")) delete process.env[k];
    assert.equal(env("TEST_ONLY"), undefined);
    process.env.STORYLINE_TEST_ONLY = "old";
    assert.equal(env("TEST_ONLY"), "old");
    assert.equal(env("TEST_ONLY"), "old");
    assert.equal(warnings.length, 1, "warns once per setting");
    assert.match(warnings[0], /STORYMOTION_TEST_ONLY/);
    process.env.STORYMOTION_TEST_ONLY = "new";
    assert.equal(env("TEST_ONLY"), "new");
    assert.equal(loadLlm({ STORYLINE_LLM: "ollama" }).enabled(), true, "legacy provider name honoured");
  } finally {
    console.warn = warn;
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});
