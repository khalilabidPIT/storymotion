/*
 * Optional non-Claude LLM backends.
 *
 *   STORYMOTION_LLM=copilot  GitHub Copilot CLI (uses its local sign-in).
 *   STORYMOTION_LLM=ollama   Ollama native API (/api/chat) — recommended for local/VPS.
 *                          Lets us set num_ctx (Ollama's default 4096 would truncate
 *                          the style-reference prompts) and turn off "thinking".
 *   STORYMOTION_LLM=openai   Any OpenAI-compatible /v1/chat/completions server
 *                          (OpenRouter, Gemini's OpenAI endpoint, llama.cpp, vLLM, ...).
 *   unset / "claude"       Use the local `claude` CLI (default).
 *
 * Env:
 *   STORYMOTION_COPILOT_CMD    CLI executable (default: copilot)
 *   STORYMOTION_COPILOT_MODEL  Copilot model (default: auto)
 *   STORYMOTION_COPILOT_HOME   Copilot data directory (default: ~/.copilot)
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
const { spawn } = require("node:child_process");
const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const PROVIDER = String(env("LLM") || "claude").toLowerCase();
const COPILOT_PROMPT_LIMIT = 24000;

const enabled = () => PROVIDER === "copilot" || PROVIDER === "ollama" || PROVIDER === "openai";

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
  if (PROVIDER === "copilot") return getCopilotRunner()(prompt, { timeoutMs, signal, images });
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

function killCopilotTree(child, spawnImpl) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnImpl("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true })
      .on("error", () => {});
  } else {
    child.kill("SIGKILL");
  }
}

function docxOf(text) {
  const AdmZip = require("adm-zip");
  const xml = (value) => value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, " ")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const paragraphs = text.split(/\r?\n/).map((line) => line
    ? `<w:p><w:r><w:t xml:space="preserve">${xml(line)}</w:t></w:r></w:p>`
    : "<w:p/>").join("");
  const zip = new AdmZip();
  zip.addFile("[Content_Types].xml", Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  ));
  zip.addFile("_rels/.rels", Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  ));
  zip.addFile("word/document.xml", Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>`,
  ));
  return zip.toBuffer();
}

function resolveCopilotLaunch(command, args, {
  platform = process.platform,
  pathValue = process.env.PATH || "",
  nodePath = process.execPath,
  exists = fsSync.existsSync,
} = {}) {
  if (platform !== "win32") return [command, args];

  const winPath = path.win32;
  const ext = winPath.extname(command).toLowerCase();
  if (ext && ext !== ".cmd") return [command, args];
  const base = winPath.basename(command, ext).toLowerCase();
  if (base !== "copilot") return [command, args];

  const explicitPath = winPath.isAbsolute(command) || command.includes("\\") || command.includes("/");
  const directories = explicitPath ? [winPath.dirname(command)] : pathValue.split(winPath.delimiter);
  for (const directory of directories) {
    const cmdPath = explicitPath && ext === ".cmd"
      ? command
      : winPath.join(directory, "copilot.cmd");
    const loaderPath = winPath.join(winPath.dirname(cmdPath), "node_modules", "@github", "copilot", "npm-loader.js");
    if (exists(cmdPath) && exists(loaderPath)) return [nodePath, [loaderPath, ...args]];
  }
  if (ext === ".cmd") {
    throw new Error("On Windows, STORYMOTION_COPILOT_CMD must be the npm Copilot CLI shim or an executable");
  }

  for (const directory of directories) {
    const executablePath = winPath.join(directory, "copilot.exe");
    if (exists(executablePath)) return [executablePath, args];
  }
  return [command, args];
}

function createCopilotRunner(spawnImpl = spawn, readEnv = env) {
  return async function run(prompt, { timeoutMs, signal, images } = {}) {
    if (signal && signal.aborted) throw new LlmAbort();
    const pictures = Array.isArray(images) ? images : [];
    const needsTemp = prompt.length > COPILOT_PROMPT_LIMIT || pictures.length > 0;
    const tempDir = needsTemp ? await fs.mkdtemp(path.join(os.tmpdir(), "storymotion-copilot-")) : null;
    try {
      const args = [
        "--prompt",
        prompt.length > COPILOT_PROMPT_LIMIT
          ? "Follow the attached request document and return only the requested content."
          : prompt,
        "--model", readEnv("COPILOT_MODEL") || "auto",
        "--available-tools=__storymotion_no_tools__",
        "--disable-builtin-mcps",
        "--no-custom-instructions",
        "--no-ask-user",
        "--no-auto-update",
        "--silent",
        "--no-color",
      ];
      if (prompt.length > COPILOT_PROMPT_LIMIT) {
        const requestPath = path.join(tempDir, "request.docx");
        await fs.writeFile(requestPath, docxOf(prompt));
        args.push("--attachment", requestPath);
      }
      for (let i = 0; i < pictures.length; i++) {
        const image = pictures[i];
        const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[image.mediaType];
        if (!ext) throw new Error(`Copilot does not support image type ${image.mediaType}`);
        const imagePath = path.join(tempDir, `image-${i + 1}.${ext}`);
        await fs.writeFile(imagePath, Buffer.from(image.data, "base64"));
        args.push("--attachment", imagePath);
      }
      return await new Promise((resolve, reject) => {
        if (signal && signal.aborted) return reject(new LlmAbort());
        const command = readEnv("COPILOT_CMD") || "copilot";
        const [executable, launchArgs] = resolveCopilotLaunch(command, args);
        const child = spawnImpl(executable, launchArgs, {
          cwd: tempDir || os.tmpdir(),
          env: { ...process.env, COPILOT_HOME: readEnv("COPILOT_HOME") || path.join(os.homedir(), ".copilot") },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        let out = "";
        let err = "";
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (signal) signal.removeEventListener("abort", onAbort);
          fn(value);
        };
        const onAbort = () => {
          killCopilotTree(child, spawnImpl);
          finish(reject, new LlmAbort());
        };
        const timer = setTimeout(
          () => {
            killCopilotTree(child, spawnImpl);
            finish(reject, new Error("Copilot CLI timed out"));
          },
          timeoutMs || 300000,
        );
        if (signal) signal.addEventListener("abort", onAbort);
        child.stdout.on("data", (chunk) => { out += chunk.toString(); });
        child.stderr.on("data", (chunk) => { err += chunk.toString(); });
        child.on("error", (error) => finish(reject, new Error(`failed to launch ${command}: ${error.message}`)));
        child.on("close", (code) => {
          if (code !== 0) return finish(reject, new Error(`Copilot CLI exited ${code}: ${err.trim().slice(0, 300)}`));
          if (!out.trim()) return finish(reject, new Error("Copilot CLI returned an empty answer"));
          finish(resolve, out.trim());
        });
      });
    } finally {
      if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
    }
  };
}

let copilotRunner;
function getCopilotRunner() {
  if (!copilotRunner) copilotRunner = createCopilotRunner();
  return copilotRunner;
}

module.exports = {
  enabled,
  runLlmText,
  createCopilotRunner,
  resolveCopilotLaunch,
  LlmAbort,
  stripThinking,
  buildRequest,
  deltaOf,
};
