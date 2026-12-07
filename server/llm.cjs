/*
 * Optional non-Claude LLM backend (free / self-hosted).
 *
 *   STORYMOTION_LLM=ollama   Ollama native API (/api/chat) — recommended for local/VPS.
 *                          Lets us set num_ctx (Ollama's default 4096 would truncate
 *                          the style-reference prompts) and turn off "thinking".
 *   STORYMOTION_LLM=openai   Any OpenAI-compatible /v1/chat/completions server
 *                          (OpenRouter, Gemini's OpenAI endpoint, llama.cpp, vLLM, ...).
 *   unset / "claude"       Use the local `claude` CLI (default, unchanged).
 *
 * Env:
 *   STORYMOTION_LLM_URL          base URL (ollama default http://127.0.0.1:11434;
 *                              openai e.g. https://openrouter.ai/api/v1)
 *   STORYMOTION_LLM_MODEL        text model (e.g. qwen3-coder:30b)
 *   STORYMOTION_VISION_MODEL     model used when a call has images (e.g. qwen2.5vl:7b);
 *                              falls back to STORYMOTION_LLM_MODEL
 *   STORYMOTION_LLM_API_KEY      bearer key (openai mode)
 *   STORYMOTION_LLM_NUM_CTX      ollama context window (default 16384)
 *   STORYMOTION_LLM_TIMEOUT_MS   per-call timeout (default: 4x the caller's, for CPU speed)
 *   STORYMOTION_LLM_THINK        "1" to let reasoning models think (default off)
 *   STORYMOTION_LLM_MAX_TOKENS   output cap (default 8192)
 *
 * Responses are streamed so slow CPU generations never hit an idle/headers timeout.
 */
const { env } = require("./env.cjs");

const PROVIDER = String(env("LLM") || "claude").toLowerCase();

const enabled = () => PROVIDER === "ollama" || PROVIDER === "openai";

class LlmAbort extends Error {
  constructor() { super("generation cancelled"); this.name = "AbortError"; }
}

function settings() {
  const ollama = PROVIDER === "ollama";
  const base = (env("LLM_URL") || (ollama ? "http://127.0.0.1:11434" : "")).replace(/\/+$/, "");
  if (!base) throw new Error("STORYMOTION_LLM=openai needs STORYMOTION_LLM_URL");
  const model = env("LLM_MODEL");
  if (!model) throw new Error(`STORYMOTION_LLM=${PROVIDER} needs STORYMOTION_LLM_MODEL`);
  return {
    ollama,
    base,
    model,
    visionModel: env("VISION_MODEL") || model,
    apiKey: env("LLM_API_KEY") || "",
    numCtx: Number(env("LLM_NUM_CTX")) || 16384,
    maxTokens: Number(env("LLM_MAX_TOKENS")) || 8192,
    think: env("LLM_THINK") === "1",
  };
}

/** Build the request for the configured provider. */
function buildRequest(cfg, prompt, images) {
  const hasImages = Array.isArray(images) && images.length > 0;
  const model = hasImages ? cfg.visionModel : cfg.model;
  const headers = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  if (cfg.ollama) {
    const message = { role: "user", content: prompt };
    if (hasImages) message.images = images.map((i) => i.data);
    return {
      url: `${cfg.base}/api/chat`,
      headers,
      body: {
        model,
        messages: [message],
        stream: true,
        think: cfg.think,
        options: { num_ctx: cfg.numCtx, num_predict: cfg.maxTokens, temperature: 0.4 },
      },
    };
  }
  const content = hasImages
    ? [
        ...images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } })),
        { type: "text", text: prompt },
      ]
    : prompt;
  return {
    url: `${cfg.base}/chat/completions`,
    headers,
    body: { model, messages: [{ role: "user", content }], stream: true, max_tokens: cfg.maxTokens, temperature: 0.4 },
  };
}

/** Pull the text delta out of one streamed line (Ollama NDJSON or OpenAI SSE). */
function deltaOf(line, ollama) {
  let s = line.trim();
  if (!s) return "";
  if (!ollama) {
    if (!s.startsWith("data:")) return "";
    s = s.slice(5).trim();
    if (s === "[DONE]") return "";
  }
  let ev;
  try { ev = JSON.parse(s); } catch (_) { return ""; }
  if (ev.error) throw new Error(`llm error: ${typeof ev.error === "string" ? ev.error : JSON.stringify(ev.error)}`.slice(0, 300));
  return ollama ? (ev.message && ev.message.content) || "" : (ev.choices && ev.choices[0] && ev.choices[0].delta && ev.choices[0].delta.content) || "";
}

/** Some reasoning models inline <think>…</think>; the callers want only the answer. */
function stripThinking(text) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^[\s\S]*?<\/think>/, "").trim();
}

/** Same contract as the Claude runners: resolve with the text answer. */
async function runLlmText(prompt, { timeoutMs, signal, images } = {}) {
  if (signal && signal.aborted) throw new LlmAbort();
  const cfg = settings();
  const req = buildRequest(cfg, prompt, images);
  const limit = Number(env("LLM_TIMEOUT_MS")) || (timeoutMs || 300000) * 4;
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, limit);
  const onAbort = () => ctl.abort();
  if (signal) signal.addEventListener("abort", onAbort);
  try {
    let res;
    try {
      res = await fetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal: ctl.signal });
    } catch (e) {
      if (signal && signal.aborted) throw new LlmAbort();
      if (timedOut) throw new Error("llm timed out");
      throw new Error(`failed to reach ${req.url}: ${e.cause ? e.cause.message : e.message}`);
    }
    if (!res.ok) throw new Error(`llm HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const decoder = new TextDecoder();
    let buf = "";
    let out = "";
    try {
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          out += deltaOf(buf.slice(0, nl), cfg.ollama);
          buf = buf.slice(nl + 1);
        }
      }
    } catch (e) {
      if (signal && signal.aborted) throw new LlmAbort();
      if (timedOut) throw new Error("llm timed out");
      throw e;
    }
    out += deltaOf(buf, cfg.ollama);
    out = stripThinking(out);
    if (!out) throw new Error("llm returned an empty answer");
    return out;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

module.exports = { enabled, runLlmText, LlmAbort, stripThinking, buildRequest, deltaOf };
