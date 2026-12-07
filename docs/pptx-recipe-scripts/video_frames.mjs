// Seek a video (e.g. from ppt_video.ps1) in headless Chrome and save a PNG per time:
//   node video_frames.mjs <video.mp4> <out prefix> <seconds…>   (run with the repo's node_modules at D:/ipresent)
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire("d:/ipresent/package.json");
const puppeteer = require("puppeteer-core");
const { findBrowser } = require("d:/ipresent/server/pptx-export.cjs");

const [video, prefix, ...times] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, defaultViewport: { width: 1280, height: 720 } });
try {
  const p = await browser.newPage();
  const fs = await import("node:fs");
  const page = video.replace(/\.mp4$/, "-view.html");
  fs.writeFileSync(page, `<body style="margin:0;background:#000"><video id="v" src="${video.split(/[\/]/).pop()}" muted style="width:1280px;height:720px"></video><canvas id="c" width="320" height="180"></canvas></body>`);
  await p.goto(pathToFileURL(page).href);
  await p.waitForFunction(() => document.getElementById("v").readyState >= 1, { timeout: 30000 });
  const frames = [];
  for (const t of times.map(Number)) {
    const data = await p.evaluate(async (time) => {
      const v = document.getElementById("v");
      await new Promise((r) => { v.onseeked = r; v.currentTime = time; });
      return [];
    }, t);
    frames.push(data);
    const el = await p.$("#v");
    await el.screenshot({ path: `${prefix}-${t}.png` });
  }
} finally {
  await browser.close();
}
