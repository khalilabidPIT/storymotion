/*
 * Detached launcher for the StoryMotion AI sidecar.
 *
 * Running the sidecar directly as a tracked background job on Windows is fragile:
 * when the launcher's stdin/stdout pipes close, Node exits (code 1). This wrapper
 * spawns the real server as a FULLY DETACHED child with stdio redirected to a log
 * file, then exits immediately — so the server keeps running on its own, decoupled
 * from whatever launched this script.
 *
 * Usage:  node server/start-sidecar.cjs   (or: npm run api:detached)
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const serverPath = path.join(__dirname, "storymotion-api.cjs");
const logPath = path.join(os.tmpdir(), "storymotion-api.log");
const out = fs.openSync(logPath, "a");

const child = spawn(process.execPath, [serverPath], {
  detached: true,
  stdio: ["ignore", out, out],
  windowsHide: true,
  env: process.env,
});
child.unref();

console.log(`StoryMotion AI sidecar launched detached (pid ${child.pid}).`);
console.log(`Logs: ${logPath}`);
