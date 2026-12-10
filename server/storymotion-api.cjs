/*
 * StoryMotion API server (entry point).
 *
 * Serves the StoryMotion API on 127.0.0.1. Every capability requires a signed-in
 * person (see server/router.cjs and specs/001-auth). The AI capabilities shell out to
 * the user's LOCAL Claude CLI (their ~/.claude login — no API keys) or another LLM
 * backend (server/llm.cjs). Vite dev (3018) and preview (3016) proxy /api here.
 *
 * Run:  node server/storymotion-api.cjs            (defaults to port 3019)
 * Env:  STORYMOTION_API_PORT   override port (0 = any free port)
 *       STORYMOTION_ENV        development (default) | production
 *       STORYMOTION_AUTH_PROVIDER  sign-in method (default "local"; refused in production)
 *       STORYMOTION_DATA_DIR   local database folder (default data/)
 *       STORYMOTION_CLAUDE_CMD override CLI binary (default: "claude")
 *       STORYMOTION_CLAUDE_MODEL model for rich-deck calls (e.g. "sonnet")
 *       STORYMOTION_RICH_CONCURRENCY parallel slide generations (default 4, max 8)
 *       STORYMOTION_LLM      copilot | ollama | openai to use an alternate provider instead
 *                            of Claude (provider settings are in server/llm.cjs)
 *       STORYMOTION_COPILOT_CMD, _MODEL, _HOME customize the Copilot CLI (see llm.cjs)
 *       STORYMOTION_BROWSER  Chrome / Edge binary for PowerPoint export (auto-detected)
 *       … all settings are listed in .env.example
 *
 * Logs are JSON lines on stdout/stderr. Routes: server/routes/*.cjs.
 */
const http = require("node:http");
const log = require("./log.cjs");
const { loadConfig } = require("./config.cjs");
const { loadProvider } = require("./auth/index.cjs");
const { openStore, quietSqliteWarning } = require("./store/index.cjs");

function refuseToStart(reason) {
  log.error("startup_refused", { reason });
  process.exit(1);
}

let config;
try {
  config = loadConfig();
} catch (e) {
  refuseToStart(e.message);
}

// A sign-in method must exist, and it must accept this environment (FR-009).
if (config.isProduction && !config.authProvider) {
  refuseToStart("No sign-in method is configured for production (STORYMOTION_AUTH_PROVIDER).");
}
let provider;
try {
  provider = loadProvider(config);
  provider.validate(config);
} catch (e) {
  refuseToStart(e.message);
}

quietSqliteWarning();
let store;
try {
  store = openStore({ dataDir: config.dataDir, deckLimits: config.decks });
} catch (e) {
  refuseToStart(e.message);
}

const { createApp } = require("./app.cjs");
const { CLAUDE_CMD } = require("./routes/ai.cjs");
const { handler, slideRenderer } = createApp({ config, store, provider });
const server = http.createServer(handler);

server.listen(config.apiPort, "127.0.0.1", () => {
  const { port } = server.address();
  log.info("server_started", {
    port,
    env: config.env,
    signIn: provider.id,
    database: store.file,
    claudeCmd: CLAUDE_CMD,
    // Keep original slides (007): whether PowerPoint slides can be drawn as pictures here.
    slidePictures: slideRenderer.available(),
    message: `StoryMotion API on 127.0.0.1:${port}`,
  });
  // Recently deleted decks older than STORYMOTION_TRASH_DAYS, and unused picture files (002-workspace).
  require("./decks/purge.cjs").startPurgeTimer({ store, config });
});
server.on("error", (e) => refuseToStart(e.message));

// --- keep the process alive as a long-running server ---
// When launched as a tracked background job, stdin can be closed, which would
// otherwise let Node exit once the event loop looks idle. Hold it open and
// swallow stdin end/errors so the server keeps serving until explicitly killed.
try {
  process.stdin.resume();
  process.stdin.on("end", () => {});
  process.stdin.on("error", () => {});
} catch (_) { /* stdin may be unavailable; ignore */ }

// Never crash the whole server on an unexpected error in one request handler.
process.on("uncaughtException", (err) => {
  log.error("uncaught_exception", { error: err });
});
process.on("unhandledRejection", (err) => {
  log.error("unhandled_rejection", { error: err });
});
