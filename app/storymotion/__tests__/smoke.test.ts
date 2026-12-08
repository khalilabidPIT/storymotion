import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

/**
 * Render smoke test.
 *
 * node --test strips TS types but NOT JSX, so we can't import the React
 * components directly. Instead we esbuild-bundle the smoke harness (which imports
 * the REAL components) into a self-contained ESM module, run it in a fresh Node
 * process, and assert every surface renders to non-empty HTML without throwing.
 *
 * This catches the "renders blank / black screen" class of bug — missing hook
 * imports, bad prop access — that a plain build does NOT,
 * because those only fail when the component function actually executes.
 */

const harness = fileURLToPath(new URL("./smoke-harness.tsx", import.meta.url));
const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** Bundle the harness + a runner into one ESM file, execute it, return stdout. */
function runHarness(exportName: string): string {
  // Emit into the project tree (not the OS temp dir) so that Node can resolve the
  // `external` react/react-dom imports from the project's node_modules.
  const dir = mkdtempSync(join(projectRoot, "node_modules", ".sl-smoke-"));
  try {
    const entry = join(dir, "entry.mjs");
    writeFileSync(
      entry,
      `import * as H from ${JSON.stringify(harness.replace(/\\/g, "/"))};\n` +
        `process.stdout.write(H.${exportName}());\n`,
    );
    const bundle = join(dir, "bundle.mjs");
    buildSync({
      entryPoints: [entry],
      bundle: true,
      format: "esm",
      platform: "node",
      jsx: "automatic",
      outfile: bundle,
      logLevel: "silent",
      // Keep React out of the bundle — let Node resolve them from node_modules so
      // react-dom/server's CJS internals aren't mangled by the ESM bundler.
      // pdf.js loads lazily, in the browser only (its worker comes through Vite's `?url`).
      external: ["react", "react-dom", "react/*", "react-dom/*", "pdfjs-dist", "pdfjs-dist/*"],
    });
    return execFileSync(process.execPath, [bundle], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the rich editor renders: screens rail, stage, AI chat, statuses", () => {
  const html = runHarness("renderEditor");
  assert.ok(html.includes("StoryMotion"), "editor did not render the StoryMotion brand");
  assert.ok(html.includes("sl-rail"), "editor did not render the screens rail");
  assert.ok(html.includes("sl-stage-frame"), "editor did not render the deck stage");
  assert.ok(html.includes("AI chat") && html.includes("Brand"), "editor did not render the right panel tabs");
  for (const title of ["Opening", "Results", "Ask"]) assert.ok(html.includes(title), `rail missing slide: ${title}`);
  assert.ok(html.includes("sl-rail-status-pending") && html.includes("sl-rail-status-error"), "rail missing slide statuses");
  assert.ok(html.includes("Generate this slide again"), "failed slide has no retry action");
  assert.ok(html.includes("Open deck"), "editor has no Open deck action");
  assert.ok(html.includes("Attach images") && html.includes("paste or drop images") && html.includes("sl-rich-chat-actions"), "AI chat cannot take screenshots");
  assert.ok(html.includes("Original pictures on this slide") && html.includes("image25.png"), "figure panel missing for a slide with pictures");
  for (const label of ["Redraw", "Keep original", "Drop"]) assert.ok(html.includes(label), `figure panel missing: ${label}`);
  assert.ok(html.includes("Shown as original"), "figure panel does not detect the original picture on the slide");
  assert.ok(html.includes("Connections (1)") && html.includes("InputDir → pre-importer"), "figure panel missing the traced connections");
  assert.ok(html.includes("sl-rail-review") && html.includes("Check this slide"), "slide needing a check is not flagged");
});

test("the home / landing page renders without throwing", () => {
  const html = runHarness("renderHome");
  assert.ok(html.includes("sl-home"), "home did not render the landing container");
  assert.ok(html.includes("Start from an idea"), "home did not render the primary action");
  assert.ok(html.includes("Open an exported deck"), "home has no entry point to reopen an exported file");
  assert.ok(html.includes("My dashboard"), "home has no way to the dashboard");
  assert.ok(!html.includes("sm-decks"), "saved presentations belong on the dashboard, not the landing page");
});

test("after sign-in a person lands on their dashboard", () => {
  const html = runHarness("renderLanding");
  assert.ok(html.includes("Welcome back, Dana") && html.includes("sm-dash"), "signed-in landing is not the dashboard");
  assert.ok(!html.includes("sl-home-hero"), "signed-in landing shows the marketing home page");
});

test("the dashboard shows the saved presentations, quick actions and a summary", () => {
  const html = runHarness("renderDashboard");
  for (const text of ["Welcome back, Dana", "My dashboard", "aria-current=\"page\"", "New from an idea", "Import PowerPoint or PDF", "Open an exported deck", "Presentations", ">13<", "Last edited", "My presentations", "Customer pitch", "Budget 2027"]) {
    assert.ok(html.includes(text), `dashboard missing: ${text}`);
  }
});

test("the wizard (template step) renders without throwing — guards the black-screen bug", () => {
  const html = runHarness("renderWizard");
  assert.ok(html.includes("Choose a template"), "wizard template step did not render");
  for (const name of ["Executive", "Technical", "Commercial", "Neutral"]) {
    assert.ok(html.includes(name), `wizard missing template: ${name}`);
  }
});

test("signed out: only the sign-in screen, with the local test accounts (US1, US2)", () => {
  const html = runHarness("renderSignedOut");
  assert.ok(html.includes("Sign in to StoryMotion"), "no sign-in screen");
  assert.ok(html.includes("Dana Developer") && html.includes("Alex Admin"), "test accounts not offered");
  assert.ok(html.includes("Local development sign-in"), "local method not labelled");
  assert.ok(!html.includes("sl-home") && !html.includes("Start from an idea"), "app content visible while signed out");
});

test("signed in: the app shows who is signed in and a sign-out action (FR-005)", () => {
  const html = runHarness("renderSignedIn");
  assert.ok(html.includes("sl-home"), "app not rendered");
  assert.ok(html.includes("sm-user") && html.includes("Dana Developer") && html.includes("Sign out"), "user menu missing");
  assert.ok(!html.includes("Sign in to StoryMotion"), "sign-in screen shown to a signed-in person");
});

test("session expired: the editor stays mounted under the sign-in overlay (US5-AS2)", () => {
  const html = runHarness("renderExpired");
  assert.ok(html.includes("sl-stage-frame"), "editor was unmounted");
  assert.ok(html.includes("sm-signin-overlay") && html.includes("session expired"), "no sign-in overlay with the expiry message");
});

test("admins see an Access log entry; regular users do not (FR-016)", () => {
  assert.ok(runHarness("renderAdmin").includes("Access log"), "admin has no access log entry");
  assert.ok(!runHarness("renderSignedIn").includes("Access log"), "access log offered to a regular user");
});

test("the back-office is offered to admins only and shows its three tabs (004-admin)", () => {
  assert.ok(runHarness("renderAdmin").includes("Back-office"), "admin has no back-office entry");
  assert.ok(!runHarness("renderSignedIn").includes("Back-office"), "back-office offered to a regular user");
  const html = runHarness("renderAdminConsole");
  for (const label of ["Overview", "People", "Activity trail"]) assert.ok(html.includes(label), `missing tab ${label}`);
  assert.ok(html.includes('role="tablist"') && html.includes("tab:overview"), "tab panel missing");
});

test("the Overview shows 12 figure cards in three groups with sparklines (004-admin US2)", () => {
  const html = runHarness("renderAdminOverview");
  assert.equal((html.match(/data-figure="/g) || []).length, 12, "12 figure cards");
  for (const g of ["People", "Presentations", "Problems"]) assert.ok(html.includes(g), `group ${g}`);
  assert.ok(html.includes("Days in Europe/Paris"), "time zone not shown");
  assert.ok(html.includes("25%") && html.includes("−25 pts vs previous"), "failure rate or its change missing");
  assert.ok(html.includes("+2 vs previous"), "count change missing");
  assert.equal((html.match(/class="sm-spark"/g) || []).length, 12, "a sparkline per card");
  assert.ok(html.includes('aria-label="Sign-ins, 7 days: total'), "sparkline has no summary");
});

test("the back-office has a Decks tab between Overview and People", () => {
  const html = runHarness("renderAdminConsole");
  assert.ok(html.indexOf(">Overview<") < html.indexOf(">Decks<") && html.indexOf(">Decks<") < html.indexOf(">People<"), "Decks tab missing or out of place");
});

test("the Decks tab leads with three big figures, then six more, the daily chart by template, the template charts and people", () => {
  const [full, empty] = runHarness("renderAdminDeckStats").split("<!--empty-->");
  const kpis = [...full.matchAll(/class="sm-kpi" data-figure="([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(kpis, ["hours_saved", "slides_generated", "decks_generated"], "headline figures");
  assert.ok(full.includes("≈ 22 h") && full.includes("66 slides generated × 20 min to make one slide by hand"), "time saved or its basis missing");
  assert.ok(full.includes("+12 h vs previous"), "time saved change missing");
  assert.ok(full.includes("<b>41</b> decks") && full.includes("≈ 127 h"), "all-time totals missing");
  assert.equal((full.match(/data-figure="/g) || []).length, 9, "three headline figures and six figure cards");
  assert.ok(full.includes("2 min 30 s") && full.includes("−15 s vs previous"), "generation time missing");
  assert.ok(full.includes("8.3") && full.includes("no previous data"), "average or missing previous");
  // Daily columns, stacked by template colour, with a legend and the split in the summary.
  assert.equal((full.match(/class="sm-cols-slot/g) || []).length, 7, "one column per day");
  assert.equal((full.match(/class="sm-cols-seg" data-slot="/g) || []).length, 6, "one segment per template and day with slides");
  assert.ok(full.includes('aria-label="Slides generated per day, 7 days: 66 in total') && full.includes("By template: Executive 42, Capgemini Group 24"), "chart has no summary");
  assert.ok(/<ul class="sm-legend" aria-label="Templates"><li data-slot="0">.*?Executive<\/li><li data-slot="1">.*?Capgemini Group<\/li>/.test(full), "legend missing or out of order");
  assert.ok(full.includes("Show table"), "no table view");
  // Donut: two templates, 8 decks in the middle, shares that add up.
  assert.equal((full.match(/class="sm-donut-seg/g) || []).length, 2, "one donut segment per template");
  assert.ok(full.includes("<b>8</b><span>decks</span>") && full.includes("63%") && full.includes("37%"), "donut total or shares missing");
  // This period beside the one before, per template.
  assert.equal((full.match(/class="sm-pair-group"/g) || []).length, 2, "one pair of columns per template");
  assert.ok(full.includes("Last 7 days</li>") && full.includes("The 7 days before") && full.includes("Executive: 5 now, 3 before"), "comparison missing");
  // People: one bar each, split by template.
  assert.equal((full.match(/class="sm-people-bar"/g) || []).length, 2, "one bar per person");
  assert.ok(full.includes("Dana Developer") && full.includes("≈ 16.7 h") && full.includes("By template: Executive 34, Capgemini Group 16"), "people bars missing");
  assert.ok(full.includes('value="20"'), "minutes per slide not shown");
  assert.ok(empty.includes("Slides generated per day, 7 days: none"), "empty chart summary");
  assert.equal((empty.match(/No decks were generated in this period/g) || []).length, 3, "empty donut, comparison and people");
  assert.ok(empty.includes("≈ 0 h"), "empty time saved");
});

test("a person's activity shows generations in the period and readable recent events (004-admin US3)", () => {
  const html = runHarness("renderPersonActivity");
  assert.ok(html.includes("Generated in the last 30 days") && html.includes(">4<"), "generated in period missing");
  for (const label of ["Exported to PowerPoint", "Generation failed", "Access denied", "Admins only"]) assert.ok(html.includes(label), `missing ${label}`);
  assert.ok(html.includes("No activity yet."), "empty state missing");
});

test("the activity trail reads as sentences with notes and refusals (004-admin US4)", () => {
  const html = runHarness("renderActivityTrail");
  assert.ok(html.includes("Alex Admin disabled Dana Developer"), "disable sentence missing");
  assert.ok(html.includes("left the team"), "note missing");
  assert.ok(html.includes("Alex Admin tried to remove the admin role from Alex Admin") && html.includes('data-reason="self"'), "refused entry missing");
  assert.ok(html.includes("CLI (khalil) made an admin: Alex Admin"), "CLI entry missing");
  assert.ok(html.includes("Load more") && html.includes("Command line (CLI)"), "paging or CLI filter missing");
});

test("the People tab lists people; the Disable dialog needs a reason (004-admin US1)", () => {
  const html = runHarness("renderAdminPeople");
  assert.ok(html.includes("Dana Developer") && html.includes("dana.user@storymotion.local"), "Dana not listed");
  assert.ok(html.includes("Disabled") && html.includes("never") && html.includes("2 people"), "status, last seen or total missing");
  const dialog = runHarness("renderConfirmDisable");
  assert.ok(dialog.includes("Disable this person?") && dialog.includes("(required)"), "reason not required");
  assert.match(dialog, /<button type="submit"[^>]*disabled=""[^>]*data-confirm="disable"/, "confirm enabled without a reason");
});

test("the access log lists events with outcome and reason (US4-AS2)", () => {
  const html = runHarness("renderAccessLog");
  assert.ok(html.includes("Access log") && html.includes("sm-log"), "no table");
  assert.ok(html.includes("Access denied") && html.includes("Refused") && html.includes('data-reason="forbidden"'), "refusal row missing");
  assert.ok(html.includes("Signed in") && html.includes("Dana Developer"), "sign-in row missing");
});

test("save status and sync banners render (002-workspace FR-003/006/007)", () => {
  const html = runHarness("renderSaveStates");
  for (const text of ["Saving…", "Saved", "Not saved — retrying", "changed in another tab", "Load latest", "Keep mine as a copy", "was deleted", "Restore it", "not in your account", "too large"]) {
    assert.ok(html.includes(text), `missing "${text}"`);
  }
});

test("My presentations renders cards, placeholder, empty state and error (002-workspace US2)", () => {
  const html = runHarness("renderMyPresentations");
  for (const text of ["My presentations", "Customer pitch", "Edited 5 min ago · 12 slides", "Budget 2027", "yesterday · 1 slide", "sm-deck-placeholder", "/api/decks/d1/thumbnail", ">Open<", "Search by title", "saved automatically", "Start from an idea", "Could not load your presentations."]) {
    assert.ok(html.includes(text), `missing "${text}"`);
  }
});

test("deck management renders: card menu, rename, delete confirmation, undo, Recently deleted (002-workspace US4)", () => {
  const html = runHarness("renderDeckManagement");
  for (const text of ["Actions for Customer pitch", "Rename presentation", 'value="Customer pitch"', "Delete presentation?", "restore it for 30 days", "Undo", "Recently deleted", "Old plan", "Deleted 3 days ago · removed in 27 days", "Restore"]) {
    assert.ok(html.includes(text), `missing "${text}"`);
  }
});

test("version history renders: versions newest first, labels, preview, current marker (002-workspace US5)", () => {
  const html = runHarness("renderHistory");
  for (const text of ["History", "Restored from", "Before a restore", "AI generation", "Created", "Current", "8 slides", "Version preview", "This is the current version."]) {
    assert.ok(html.includes(text), `missing "${text}"`);
  }
  assert.ok(html.indexOf("Restored from") < html.indexOf("AI generation"), "newest first");
});

// ---------------------------------------------------------------- 005-admin-templates

test("the back-office has a Templates tab (005-admin-templates)", () => {
  const html = runHarness("renderAdminConsole");
  assert.ok(html.includes(">Templates<"), "Templates tab missing");
});

test("the Templates tab lists uploaded and built-in templates; built-ins can only be hidden or shown (US1, US4)", () => {
  const html = runHarness("renderTemplatesList");
  assert.ok(html.includes("Upload a template…") && html.includes("up to 50 MB"), "upload missing");
  assert.ok(html.includes("Acme") && html.includes('data-status="published"') && html.includes("Changes pending"), "uploaded row missing");
  assert.ok(html.includes("Unpublish") && html.includes("Download source"), "row actions missing");
  assert.ok(html.includes("Hide in picker") && html.includes("Show in picker") && html.includes('data-hidden="true"'), "built-in toggles missing");
  const builtinPart = html.slice(html.indexOf(">Built-in<"));
  assert.ok(!builtinPart.includes(">Edit<") && !/delete/i.test(builtinPart), "built-ins must not be editable or deletable");
  const confirm = runHarness("renderTemplatesUnpublish");
  assert.ok(confirm.includes("Hide this template from everyone&#x27;s picker? Existing decks are not affected."), "unpublish confirmation missing");
  assert.match(confirm, /data-cancel="[^"]*"[^>]*>Cancel</, "cancel button missing");
});

test("the template editor shows guessed values, substitute fonts, pictures, the guide and the sample (US1)", () => {
  const html = runHarness("renderTemplateEditor");
  assert.ok(html.includes('data-substitute="display"') && html.includes("Substitute for Arial"), "substitute hint missing");
  assert.ok(html.includes('data-guessed="palette"') && html.includes('data-guessed="context"'), "guessed hints missing");
  assert.ok(html.includes("No theme colours were found in this file"), "analysis note missing");
  assert.ok(html.includes("From PowerPoint “acme.pptx”"), "source kind missing");
  assert.ok(html.includes("People see the published version until you publish changes."), "draft banner missing");
  assert.ok(html.includes("Publish changes") && html.includes("Discard changes") && html.includes("Replace source file…"), "actions missing");
  assert.ok(html.includes("Title and closing slides") && html.includes("Every slide, small in the corner") && html.includes("Nowhere"), "logo placement missing");
  assert.ok(html.includes('title="Fixed sample"') && html.includes('sandbox="allow-scripts"'), "sample iframe missing");
  assert.ok(html.includes("Try it with AI") && html.includes("Use as previews"), "AI sample missing");
  assert.ok(html.includes("Arimo") && !/<option value="Arial">/.test(html), "system fonts must not be template fonts");
});

test("the editor's conflict and confirmation dialogs (US1, US4)", () => {
  const [conflict, discard, replace] = runHarness("renderTemplateDialogs").split("<!--split-->");
  assert.ok(conflict.includes("Changed by someone else") && conflict.includes("Load the latest version"), "conflict dialog missing");
  assert.ok(discard.includes("Discard your unpublished changes? Users keep the published version.") && discard.includes("data-cancel"), "discard confirmation missing");
  assert.ok(replace.includes("Name, description and audience stay.") && replace.includes("data-cancel"), "replace confirmation missing");
});

test("the trail shows template changes and template refusals (US4)", () => {
  const html = runHarness("renderActivityTrail");
  assert.ok(html.includes("Alex Admin: Published changes — Acme (version 2)"), "template entry missing");
  assert.ok(html.includes("Alex Admin tried to unpublish — Acme"), "refused template entry wording");
  assert.ok(html.includes('data-reason="last_template"') && html.includes("at least one template must stay available"), "template refusal missing");
  assert.ok(html.includes(">Templates<") && html.includes(">Replaced source file<"), "template filters missing");
});
