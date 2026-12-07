import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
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
