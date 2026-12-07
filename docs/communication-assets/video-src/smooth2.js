// Frame-exact capture of one slide of a StoryMotion HTML deck using an in-page manual clock.
// usage: node smooth2.js <file> <slideNumber1based> <seconds> <outDir> [fps]
const puppeteer = require("D:/ipresent/node_modules/puppeteer-core");
const fs = require("fs"), path = require("path");
const [,, file, slide, secs, outDir, fpsArg] = process.argv;
const fps = +(fpsArg || 30);

const INSTALL = `(() => {
  if (window.__fakeInstalled) return; window.__fakeInstalled = true;
  let T = 0; const base = Date.now();
  const rafs = []; let rid = 1; const timers = []; let tid = 1;
  window.requestAnimationFrame = cb => { const id = rid++; rafs.push({ id, cb }); return id; };
  window.cancelAnimationFrame = id => { const i = rafs.findIndex(r => r.id === id); if (i >= 0) rafs.splice(i, 1); };
  const sT = (cb, ms, a) => { const id = tid++; timers.push({ id, at: T + (ms || 0), cb, a, rep: null }); return id; };
  window.setTimeout = (cb, ms, ...a) => sT(cb, ms, a);
  window.setInterval = (cb, ms, ...a) => { const id = sT(cb, ms, a); timers.find(t => t.id === id).rep = ms || 1; return id; };
  window.clearTimeout = window.clearInterval = id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); };
  performance.now = () => T; Date.now = () => base + T;
  window.__advance = dt => {
    T += dt; let guard = 0;
    for (;;) {
      const due = timers.filter(t => t.at <= T).sort((a, b) => a.at - b.at)[0];
      if (!due || guard++ > 2000) break;
      if (due.rep != null) due.at += due.rep; else timers.splice(timers.indexOf(due), 1);
      try { due.cb(...due.a); } catch (e) {}
    }
    const run = rafs.splice(0);
    run.forEach(r => { try { r.cb(T); } catch (e) { console.error(e); } });
    document.getAnimations().forEach(a => { if (a.__t0 === undefined) a.__t0 = T; a.pause(); a.currentTime = T - a.__t0; });
    return T;
  };
})();`;

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const b = await puppeteer.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: "new",
    args: ["--no-sandbox"],
  });
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
  await p.goto("file:///" + file, { waitUntil: "load" });
  await new Promise(r => setTimeout(r, 2500));
  const idx = +slide - 1;
  await p.evaluate(i => document.querySelectorAll(".ipx-dots button")[i].click(), Math.max(0, idx - 2));
  await new Promise(r => setTimeout(r, 2500));
  await p.addStyleTag({ content: ".ipx-slide:not(.is-active){visibility:hidden!important;opacity:0!important;transition:none!important}" });
  await p.evaluate(INSTALL);
  await p.evaluate(i => document.querySelectorAll(".ipx-dots button")[i].click(), idx);
  await new Promise(r => setTimeout(r, 200));
  const n = Math.round(secs * fps), step = 1000 / fps;
  const t0 = Date.now();
  for (let f = 0; f < n; f++) {
    await p.evaluate(dt => window.__advance(dt), step);
    await p.screenshot({ path: path.join(outDir, String(f).padStart(4, "0") + ".jpg"), type: "jpeg", quality: 92 });
  }
  console.log("frames", n, "took", ((Date.now() - t0) / 1000).toFixed(1) + "s");
  await b.close();
})();
