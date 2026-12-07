// Drive the StoryMotion app in headless Chrome / Edge (puppeteer-core, already a dependency).
// Import from a script anywhere: import { launch, signedIn, ... } from "<repo>/.claude/skills/storymotion-run/drive.mjs";
//
// Env: SM_APP (default http://127.0.0.1:3028), SM_OUT (screenshot folder, default the OS temp dir).
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const repoRequire = createRequire(fileURLToPath(new URL("../../../package.json", import.meta.url)));
const puppeteer = repoRequire("puppeteer-core");
const { findBrowser } = repoRequire("./server/pptx-export.cjs");

export const APP = process.env.SM_APP || "http://127.0.0.1:3028";
export const OUT = (process.env.SM_OUT || tmpdir()).replace(/\\/g, "/");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function launch() {
  return puppeteer.launch({ executablePath: findBrowser(), headless: true, args: ["--window-size=1440,1000"], defaultViewport: { width: 1440, height: 1000 } });
}

/** A fresh incognito context signed in with a local test account ("dev-admin" or "dev-user"). */
export async function signedIn(browser, account) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${account} page error]`, e.message));
  page.on("console", (m) => m.type() === "error" && !/401 \(Unauthorized\)/.test(m.text()) && console.log(`[${account} console]`, m.text().slice(0, 200)));
  await page.goto(APP, { waitUntil: "networkidle2" });
  await clickText(page, "button", account === "dev-admin" ? "Alex Admin" : "Dana Developer");
  await page.waitForFunction(() => !document.querySelector(".sm-signin-account"), { timeout: 20000 });
  await sleep(800);
  return page;
}

/** Click the first visible, enabled element matching `selector` whose text includes `text`. */
export async function clickText(page, selector, text, { timeout = 15000 } = {}) {
  const handle = await page.waitForFunction(
    (sel, t) => [...document.querySelectorAll(sel)].find((el) => el.offsetParent !== null && !el.disabled && (el.textContent || "").includes(t)),
    { timeout },
    selector,
    text,
  );
  await handle.asElement().click();
}

export const hasText = (page, text) => page.evaluate((t) => document.body.innerText.includes(t), text);
export const waitText = (page, text, timeout = 15000) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text);

/** Screenshot the viewport (the back-office scrolls inside a panel: screenshot elements for long pages). */
export async function shot(page, name) {
  const path = `${OUT}/${name}.png`;
  await page.screenshot({ path });
  console.log(`screenshot ${path}`);
  return path;
}

/** Screenshot one element (e.g. a fieldset, a slide iframe). */
export async function shotOf(handle, name) {
  const path = `${OUT}/${name}.png`;
  await handle.scrollIntoView();
  await handle.screenshot({ path });
  console.log(`screenshot ${path}`);
  return path;
}

/** Open the back-office (admins only) and, optionally, a tab: "Overview", "People", "Templates", "Activity trail". */
export async function openBackOffice(page, tab) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("storymotion:open-admin")));
  await waitText(page, "Back-office");
  if (tab) {
    await clickText(page, '[role="tab"]', tab);
    await sleep(800);
  }
}

/** Put a file into the hidden file input whose `accept` contains `acceptPart` (e.g. ".pptx"). */
export async function upload(page, acceptPart, file) {
  const input = await page.waitForSelector(`input[type=file][accept*="${acceptPart}"]`, { timeout: 10000 });
  await input.uploadFile(file);
}

/** Replace the text of a React-controlled input or textarea. */
export async function typeInto(page, selector, value) {
  await page.$eval(selector, (el) => el.scrollIntoView({ block: "center" }));
  await page.click(selector, { clickCount: 3 });
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyA");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  await page.type(selector, value);
}

/** The deck runtime inside a page (editor stage or a sample iframe): the first frame with window.ipx. */
export async function deckFrame(page) {
  for (const f of page.frames()) {
    if (f !== page.mainFrame() && (await f.evaluate(() => !!window.ipx).catch(() => false))) return f;
  }
  return null;
}

/** Go to slide n in a deck frame and read its look: --accent, display font, whether the logo shows. */
export async function slideLook(frame, n) {
  await frame.evaluate((i) => window.ipx.go(i), n);
  await sleep(700);
  return frame.evaluate(() => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
    font: getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim().split(",")[0],
    logo: !document.querySelector(".ipx-logo").hidden,
  }));
}

/** fetch() as the signed-in person, from inside the page (cookie + CSRF header). */
export const apiAs = (page, path, init = {}) =>
  page.evaluate(
    async (p, i) => {
      const res = await fetch(p, { ...i, headers: { "X-StoryMotion-Request": "1", ...(i.body ? { "content-type": "application/json" } : {}), ...(i.headers || {}) } });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text };
    },
    path,
    init,
  );

/** Wait until a deck generation is over (the editor's Stop button goes away). */
export async function waitGenerated(page, timeout = 1500000) {
  // Polled from Node: one long in-page wait fails after puppeteer's 180 s protocol timeout.
  const running = () => page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim().endsWith("Stop")));
  const end = Date.now() + timeout;
  for (let i = 0; i < 60 && !(await running()); i++) await sleep(1000);
  while (await running()) {
    if (Date.now() > end) throw new Error("generation did not finish in time");
    await sleep(3000);
  }
}
