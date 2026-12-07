import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";

test("dashboard and people list answer in under 2 s with 100 people and 100,000 events (SC-004)", async () => {
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-admin");
    const db = h.store.db;
    const now = h.clock.now;
    const DAY = 86400000;
    const ids: string[] = [];
    db.exec("BEGIN");
    const user = db.prepare("INSERT INTO users VALUES (?, 'local', ?, ?, ?, 'user', 'active', ?, ?)");
    for (let i = 0; i < 100; i++) {
      const id = `perf-${i}`;
      ids.push(id);
      const at = new Date(now - (i % 120) * DAY).toISOString();
      user.run(id, `local:${id}`, `${id}@example.test`, `Person ${i}`, at, at);
    }
    const access = db.prepare("INSERT INTO access_events (at, type, user_id, outcome, reason) VALUES (?, ?, ?, ?, ?)");
    const usage = db.prepare("INSERT INTO usage_events (at, type, user_id) VALUES (?, ?, ?)");
    const call = db.prepare("INSERT INTO activity_calls (at, user_id, kind, outcome, duration_ms, slide_count) VALUES (?, ?, ?, ?, 1000, 5)");
    const accessTypes = [["sign_in", "ok", null], ["sign_in_refused", "refused", "disabled"], ["access_denied", "refused", "forbidden"], ["sign_out", "ok", null]];
    const usageTypes = ["deck_created", "deck_imported", "deck_duplicated", "deck_generated", "deck_deleted", "deck_restored", "version_restored", "deck_purged"];
    const kinds = ["deck", "slide", "edit", "interview", "export"];
    const outcomes = ["succeeded", "succeeded", "succeeded", "failed", "abandoned"];
    for (let i = 0; i < 100000; i++) {
      const at = new Date(now - ((i * 7919) % (120 * DAY))).toISOString();
      const who = ids[i % 100];
      const pick = i % 3;
      if (pick === 0) {
        const [type, outcome, reason] = accessTypes[i % accessTypes.length];
        access.run(at, type, who, outcome, reason);
      } else if (pick === 1) usage.run(at, usageTypes[i % usageTypes.length], who);
      else call.run(at, who, kinds[i % kinds.length], outcomes[i % outcomes.length]);
    }
    db.exec("COMMIT");

    for (const path of ["/api/admin/stats?days=90", "/api/admin/people?sort=last_seen", "/api/admin/people?sort=presentations", "/api/admin/actions"]) {
      const t0 = performance.now();
      const r = await h.request("GET", path, { cookie });
      const ms = performance.now() - t0;
      assert.equal(r.status, 200, path);
      assert.ok(ms < 2000, `${path} took ${Math.round(ms)} ms`);
    }
  } finally {
    await h.close();
  }
});

// 005-admin-templates (plan.md performance goals): the picker list and reading a big file.
test("GET /api/templates answers in under 200 ms with 50 published templates; a 20 MB .pptx is read in under 15 s", async () => {
  const { makePptx } = await import("./helpers/template-fixtures.ts");
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { readPptx } = require("../../../server/templates/read-pptx.cjs");
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-user");
    const at = new Date(h.clock.now).toISOString();
    h.store.transaction(() => {
      for (let i = 0; i < 50; i++) {
        const look = {
          name: `Template ${i}`,
          description: "A look",
          context: "mixed",
          palette: { bg: "#ffffff", fg: "#111111", accent: "#0058ab", accent2: "#1db8f2" },
          fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
          logo: null,
          previews: [],
        };
        h.store.templates.create({ id: `t-perf-${i}`, look, analysis: { sourceKind: "pptx", guessed: [], candidates: { previews: [], logos: [] }, notes: [], slideCount: 1 }, sourceSha: "0".repeat(64), by: "u", at });
        h.store.templates.publish(`t-perf-${i}`, { baseRevision: 1, by: "u", at });
      }
    });
    await h.request("GET", "/api/templates", { cookie }); // warm up
    const started = performance.now();
    const r = await h.request("GET", "/api/templates", { cookie });
    const ms = performance.now() - started;
    assert.equal(r.status, 200);
    assert.equal(r.json.templates.length, 55);
    assert.ok(ms < 200, `GET /api/templates took ${Math.round(ms)} ms`);

    // Random bytes do not compress: the file really is over 20 MB.
    const { randomBytes } = await import("node:crypto");
    const big = makePptx({ title: "Big", repeatedPicture: randomBytes(20 * 1024 * 1024) });
    assert.ok(big.length > 20 * 1024 * 1024, `fixture is ${big.length} bytes`);
    const t0 = performance.now();
    const read = readPptx(big, { fileName: "big.pptx" });
    assert.ok(performance.now() - t0 < 15000, "reading took too long");
    assert.equal(read.analysis.slideCount, 2);
  } finally {
    await h.close();
  }
});
