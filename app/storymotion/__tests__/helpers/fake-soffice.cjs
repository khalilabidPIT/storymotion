#!/usr/bin/env node
/**
 * A stand-in for LibreOffice's `soffice` in tests (007-keep-original-slides, T022).
 * Called like: fake-soffice.cjs -env:UserInstallation=file:///… --headless --norestore
 *   --nologo --convert-to pdf --outdir <dir> <file.pptx>
 *
 * FAKE_SOFFICE_MODE picks the behaviour:
 *   ok (default)  write <dir>/<name>.pdf with FAKE_SOFFICE_PAGES pages (default 3)
 *   fail          exit 1 without output
 *   empty         exit 0 without output
 *   hang          never finish (for timeouts and aborts)
 * FAKE_SOFFICE_LOG, when set, receives one JSON line per run: the arguments, the pid,
 * and whether the profile settings file existed.
 */
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");

const args = process.argv.slice(2);
const mode = process.env.FAKE_SOFFICE_MODE || "ok";
const pages = Number(process.env.FAKE_SOFFICE_PAGES || 3);

const profileArg = args.find((a) => a.startsWith("-env:UserInstallation="));
const profileUrl = profileArg ? profileArg.slice("-env:UserInstallation=".length) : "";
let profileXcu = null;
try {
  const dir = fileURLToPath(profileUrl);
  profileXcu = fs.readFileSync(path.join(dir, "user", "registrymodifications.xcu"), "utf8");
} catch {
  profileXcu = null;
}
if (process.env.FAKE_SOFFICE_LOG) {
  fs.appendFileSync(process.env.FAKE_SOFFICE_LOG, JSON.stringify({ pid: process.pid, args, profileUrl, profileXcu, at: Date.now() }) + "\n");
}

/** A minimal valid PDF with `n` blank landscape pages. */
function pdf(n) {
  const objs = [];
  const kids = [];
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(null); // pages, filled below
  for (let i = 0; i < n; i++) {
    kids.push(`${3 + i} 0 R`);
    objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] >>");
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${n} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

module.exports = { pdf };

if (require.main !== module) {
  // Required by a test for pdf(): do nothing else.
} else if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "fail") {
  process.exit(1);
} else if (mode === "empty") {
  process.exit(0);
} else {
  const outdir = args[args.indexOf("--outdir") + 1];
  // Every input after the output folder (009: several files in one run). FAKE_SOFFICE_SKIP names
  // input files (by base name) that produce no PDF.
  const skip = (process.env.FAKE_SOFFICE_SKIP || "").split(",").filter(Boolean);
  for (const input of args.slice(args.indexOf("--outdir") + 2)) {
    if (skip.includes(path.basename(input))) continue;
    fs.writeFileSync(path.join(outdir, path.basename(input).replace(/\.[^.]+$/, "") + ".pdf"), pdf(pages));
  }
  if (process.env.FAKE_SOFFICE_DELAY_MS) setTimeout(() => process.exit(0), Number(process.env.FAKE_SOFFICE_DELAY_MS));
}
