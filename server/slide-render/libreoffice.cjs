"use strict";
/**
 * PowerPoint → PDF with LibreOffice, headless (007-keep-original-slides, research R1/R2).
 *
 * Each conversion: its own temp folder (the file and the PDF) and its own profile
 * (profile.cjs), a time limit after which the converter is killed, killed too when
 * the person goes away, and the folder always deleted. At most MAX_RUNNING at once;
 * more wait their turn. The file never leaves this server.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { writeProfile } = require("./profile.cjs");

class RenderUnavailable extends Error {
  constructor(message = "slide pictures are not available on this server") {
    super(message);
    this.name = "RenderUnavailable";
  }
}
class RenderFailed extends Error {
  constructor(message = "the slides could not be drawn") {
    super(message);
    this.name = "RenderFailed";
  }
}
class RenderTimeout extends Error {
  constructor(message = "drawing the slides took too long") {
    super(message);
    this.name = "RenderTimeout";
  }
}
class RenderAborted extends Error {
  constructor() {
    super("stopped");
    this.name = "AbortError";
  }
}

const TIMEOUT_MS = 180000;
const MAX_RUNNING = 2;

/** Where LibreOffice usually is when STORYMOTION_SOFFICE is not set. */
function findSoffice() {
  if (process.platform === "win32") {
    const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], "C:\\Program Files"].filter(Boolean);
    for (const root of roots) {
      const p = path.join(root, "LibreOffice", "program", "soffice.exe");
      if (fs.existsSync(p)) return p;
    }
    return "";
  }
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const name of ["soffice", "libreoffice"]) {
    for (const dir of [...dirs, "/usr/bin", "/usr/local/bin", "/opt/libreoffice/program", "/Applications/LibreOffice.app/Contents/MacOS"]) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return "";
}

/** Kill the converter and anything it started (LibreOffice runs soffice.bin as a child). */
function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
  }
}

/** A LibreOffice page SVG narrowed to its drawing (BoundingBox rectangles), or null when it has none. */
function croppedSvg(svg) {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  const num = (tag, name) => {
    const m = tag.match(new RegExp(" " + name + "=\"(-?[0-9.]+)\""));
    return m ? Number(m[1]) : NaN;
  };
  for (const m of svg.matchAll(/<rect\b[^>]*class="BoundingBox"[^>]*>/g)) {
    const x = num(m[0], "x"), y = num(m[0], "y"), w = num(m[0], "width"), h = num(m[0], "height");
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
    l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x + w); b = Math.max(b, y + h);
  }
  if (!(r > l && b > t)) return null;
  const root = (svg.match(/<svg\b[^>]*>/) || [])[0];
  if (!root) return null;
  const narrowed = root.replace(/\s(width|height|viewBox)="[^"]*"/g, "").replace(/^<svg\b/, '<svg viewBox="' + l + " " + t + " " + (r - l) + " " + (b - t) + '"');
  return svg.replace(root, narrowed).replace(/<!DOCTYPE[^>]*>/, "");
}

/**
 * Remove a work folder. On Windows LibreOffice can hold a file a moment after it exits; a
 * folder that cannot be removed then must not throw the finished result away. A leftover is
 * retried once, a little later.
 */
function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left for the OS temp cleanup */ } }, 5000).unref();
  }
}

/** A small queue: at most `limit` tasks run at once. */
function limiter(limit) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= limit || !waiting.length) return;
    running++;
    const { task, resolve, reject } = waiting.shift();
    task().then(resolve, reject).finally(() => { running--; next(); });
  };
  return (task) => new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); next(); });
}

/**
 * @param {{ soffice?: string }} config  `soffice`: the binary; empty = look in the usual places
 * @param {{ prefixArgs?: string[], env?: object, tmpRoot?: string, timeoutMs?: number }} [opts]  tests only
 */
function libreOfficeRenderer(config = {}, opts = {}) {
  // An explicit path is used as is (a wrong one means "not available", not a silent search).
  const binary = config.soffice ? (fs.existsSync(config.soffice) ? config.soffice : "") : findSoffice();
  const timeoutMs = opts.timeoutMs || TIMEOUT_MS;
  const tmpRoot = opts.tmpRoot || os.tmpdir();
  const queue = limiter(MAX_RUNNING);

  /**
   * PowerPoints → PDFs in ONE LibreOffice run (009: the slides and their artwork copy). The
   * first file must convert; a later one that does not comes back as null.
   */
  async function convert(buffers, signal) {
    if (signal && signal.aborted) throw new RenderAborted();
    const dir = fs.mkdtempSync(path.join(tmpRoot, "storymotion-render-"));
    try {
      const inputs = buffers.map((buffer, i) => {
        const input = path.join(dir, i === 0 ? "in.pptx" : `in${i}.pptx`);
        fs.writeFileSync(input, buffer);
        return input;
      });
      const profile = writeProfile(path.join(dir, "profile"));
      const args = [
        ...(opts.prefixArgs || []),
        `-env:UserInstallation=${profile}`,
        "--headless", "--norestore", "--nologo", "--nodefault", "--nolockcheck",
        "--convert-to", "pdf", "--outdir", dir, ...inputs,
      ];
      const child = spawn(binary, args, {
        cwd: dir,
        env: opts.env || process.env,
        stdio: "ignore",
        windowsHide: true,
        detached: process.platform !== "win32", // own process group, so the whole tree can be killed
      });
      let reason = null;
      const stop = (why) => { if (!reason) { reason = why; killTree(child); } };
      const timer = setTimeout(() => stop("timeout"), timeoutMs);
      const onAbort = () => stop("abort");
      signal && signal.addEventListener("abort", onAbort, { once: true });
      const code = await new Promise((resolve) => {
        child.on("error", () => resolve(-1));
        child.on("close", (c) => resolve(c));
      });
      clearTimeout(timer);
      signal && signal.removeEventListener("abort", onAbort);
      if (reason === "abort") throw new RenderAborted();
      if (reason === "timeout") throw new RenderTimeout();
      const read = (input) => {
        const output = input.slice(0, -".pptx".length) + ".pdf";
        if (!fs.existsSync(output)) return null;
        const pdf = fs.readFileSync(output);
        return pdf.subarray(0, 5).toString("latin1") === "%PDF-" ? pdf : null;
      };
      const pdfs = inputs.map(read);
      if (code !== 0 || !pdfs[0]) throw new RenderFailed();
      return pdfs;
    } finally {
      removeDir(dir);
    }
  }

  /**
   * Vector pictures (EMF / WMF) as SVG, in one LibreOffice run: Map name → SVG Buffer. LibreOffice
   * puts the drawing on a whole page; the SVG's viewBox is narrowed to the drawing (the union of
   * its BoundingBox rectangles), so it stays vector, sharp and transparent.
   */
  async function draw(list, signal) {
    if (signal && signal.aborted) throw new RenderAborted();
    const dir = fs.mkdtempSync(path.join(tmpRoot, "storymotion-pictures-"));
    try {
      const inputs = list.map((p, i) => {
        const ext = /\.wmf$/i.test(p.name) ? "wmf" : "emf";
        const file = path.join(dir, `p${i}.${ext}`);
        fs.writeFileSync(file, p.data);
        return file;
      });
      const profile = writeProfile(path.join(dir, "profile"));
      const child = spawn(binary, [
        ...(opts.prefixArgs || []),
        `-env:UserInstallation=${profile}`,
        "--headless", "--norestore", "--nologo", "--nodefault", "--nolockcheck",
        "--convert-to", "svg", "--outdir", dir, ...inputs,
      ], { cwd: dir, env: opts.env || process.env, stdio: "ignore", windowsHide: true, detached: process.platform !== "win32" });
      let reason = null;
      const stop = (why) => { if (!reason) { reason = why; killTree(child); } };
      const timer = setTimeout(() => stop("timeout"), timeoutMs);
      const onAbort = () => stop("abort");
      signal && signal.addEventListener("abort", onAbort, { once: true });
      await new Promise((resolve) => { child.on("error", resolve); child.on("close", resolve); });
      clearTimeout(timer);
      signal && signal.removeEventListener("abort", onAbort);
      if (reason === "abort") throw new RenderAborted();
      if (reason === "timeout") throw new RenderTimeout();
      const out = new Map();
      list.forEach((p, i) => {
        const file = path.join(dir, `p${i}.svg`);
        if (!fs.existsSync(file)) return;
        const svg = croppedSvg(fs.readFileSync(file, "utf8"));
        if (svg) out.set(p.name, Buffer.from(svg, "utf8"));
      });
      return out;
    } finally {
      removeDir(dir);
    }
  }

  return {
    available: () => !!binary,
    /** EMF / WMF pictures as PNG ([{ name, data }] → Map name → PNG); a picture that fails is missing. */
    drawPictures(list, { signal } = {}) {
      if (!binary) return Promise.reject(new RenderUnavailable());
      if (!list.length) return Promise.resolve(new Map());
      return queue(() => draw(list, signal));
    },
    /** The PowerPoint as a PDF (one page per visible slide). */
    toPdf(buffer, { signal } = {}) {
      if (!binary) return Promise.reject(new RenderUnavailable());
      return queue(() => convert([buffer], signal)).then((pdfs) => pdfs[0]);
    },
    /** Several PowerPoints as PDFs in one run (009): [first PDF, then each other PDF or null]. */
    toPdfs(buffers, { signal } = {}) {
      if (!binary) return Promise.reject(new RenderUnavailable());
      if (!buffers.length) return Promise.resolve([]);
      return queue(() => convert(buffers, signal));
    },
  };
}

module.exports = { libreOfficeRenderer, croppedSvg, findSoffice, RenderUnavailable, RenderFailed, RenderTimeout, RenderAborted, TIMEOUT_MS, MAX_RUNNING };
