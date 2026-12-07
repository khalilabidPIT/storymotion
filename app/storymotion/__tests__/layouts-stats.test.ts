import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "./helpers/auth-harness.ts";
import { deckContent } from "./helpers/workspace-fixtures.ts";

// 012-template-layouts, US1 T027 (research R9): which layouts generated decks use, and who chose them.

test("deck_generated counts layouts and who chose them; the admin sees counts per template, no deck names", async () => {
  const h = await startApp();
  try {
    const { cookie } = await h.signInAs("dev-user");
    const generate = async (title: string, picks: Array<[string, "ai" | "person"] | null>, templateId = "t-lib") => {
      const content: any = { ...deckContent(title, picks.length), templateId };
      picks.forEach((p, i) => {
        if (p) Object.assign(content.slides[i], { layoutId: p[0], layoutBy: p[1] });
      });
      const created = await h.request("POST", "/api/decks", { cookie: cookie!, body: { clientRef: `lay-ref-${title.length}-${templateId}-${Date.now()}`, title, content, cause: "created" } });
      const id = created.json.deck.id;
      const put = await h.request("PUT", `/api/decks/${id}`, { cookie: cookie!, body: { baseRevision: 1, content, checkpoint: "generated" } });
      assert.equal(put.status, 200);
      const row = h.store.db.prepare("SELECT detail FROM usage_events WHERE deck_id = ? AND type = 'deck_generated'").get(id) as any;
      return JSON.parse(row.detail);
    };
    const one = await generate("Secret deck one", [["Lcover", "ai"], ["Ltext", "ai"], ["Ltext", "person"], ["Lend", "ai"]]);
    assert.deepEqual(one.layouts, { Lcover: 1, Ltext: 2, Lend: 1 });
    assert.deepEqual(one.chosenBy, { ai: 3, person: 1 });
    assert.equal(one.templateId, "t-lib");
    await generate("Secret deck two", [["Lcover", "ai"], ["Ltwo", "person"], null]);
    await generate("Other template", [["Lcover", "ai"]], "t-other");
    const plain = await generate("Built-in", [null, null], "executive");
    assert.equal(plain.layouts, undefined, "no layouts: no layout detail");
    assert.equal(plain.chosenBy, undefined);

    const admin = (await h.signInAs("dev-admin")).cookie!;
    const r = await h.request("GET", "/api/admin/templates/t-lib/layout-usage", { cookie: admin });
    assert.equal(r.status, 200);
    assert.equal(r.json.decks, 2);
    assert.deepEqual(r.json.chosenBy, { ai: 4, person: 2 });
    assert.deepEqual(
      Object.fromEntries(r.json.layouts.map((l: any) => [l.id, l.count])),
      { Lcover: 2, Ltext: 2, Lend: 1, Ltwo: 1 },
    );
    assert.equal(r.json.layouts[0].count, 2, "most used first");
    assert.doesNotMatch(JSON.stringify(r.json), /Secret|deck_|"s\d"/, "counts only: no deck names or ids");
    const user = await h.request("GET", "/api/admin/templates/t-lib/layout-usage", { cookie: cookie! });
    assert.equal(user.status, 403);
  } finally {
    await h.close();
  }
});
