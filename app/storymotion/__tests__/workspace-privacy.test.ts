import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startApp, type Harness } from "./helpers/auth-harness.ts";
import { deckContent, picture } from "./helpers/workspace-fixtures.ts";

/**
 * US3 / SC-006 / FR-019–021: nobody but the owner can list, read, change or delete a deck —
 * for every role. The route list comes from the app itself, so a new deck route cannot be
 * forgotten here.
 */
const ACCOUNTS = JSON.stringify([
  { id: "dev-user", displayName: "Dana Developer", email: "dana.user@storymotion.local", role: "user" },
  { id: "dev-admin", displayName: "Alex Admin", email: "alex.admin@storymotion.local", role: "admin" },
  { id: "dev-other", displayName: "Olivia Other", email: "olivia.other@storymotion.local", role: "user" },
]);

let h: Harness;
let dana: string;
let alex: string;
let olivia: string;
let deckId: string;
let versionId: string;
const pic = picture("privacy");

before(async () => {
  h = await startApp({ STORYMOTION_LOCAL_ACCOUNTS: ACCOUNTS });
  dana = (await h.signInAs("dev-user")).cookie!;
  alex = (await h.signInAs("dev-admin")).cookie!;
  olivia = (await h.signInAs("dev-other")).cookie!;
  const created = await h.request("POST", "/api/decks", { cookie: dana, body: { clientRef: "privacy-ref-1", content: deckContent("Dana's secret plan", 2, [pic]) } });
  deckId = created.json.deck.id;
  await h.request("PUT", `/api/decks/${deckId}/assets/${pic.sha256}`, { cookie: dana, rawBody: pic.bytes, headers: { "content-type": pic.mediaType } });
  versionId = h.store.db.prepare("SELECT id FROM deck_versions WHERE deck_id = ?").get(deckId).id;
});
after(() => h.close());

const deckRoutes = () => h.app.routes.filter((r: any) => r.path.startsWith("/api/decks"));

/** A request body that would succeed for the owner, so only ownership can refuse it. */
function bodyFor(method: string, path: string): { body?: unknown; rawBody?: Buffer; headers?: Record<string, string> } {
  if (path.endsWith("/assets/:sha") && method === "PUT") return { rawBody: pic.bytes, headers: { "content-type": pic.mediaType } };
  if (method === "GET" || method === "DELETE") return {};
  if (path === "/api/decks/:id" && method === "PUT") return { body: { baseRevision: 1, content: deckContent("Hijacked") } };
  if (path === "/api/decks/:id" && method === "PATCH") return { body: { title: "Hijacked" } };
  if (path.endsWith("/thumbnail")) return { body: { html: "<html>x</html>" } };
  if (path.endsWith("/duplicate")) return { body: { clientRef: "privacy-dup-1" } };
  if (path.endsWith("/restore") && path.includes("versions")) return { body: { baseRevision: 1 } };
  if (path.endsWith("/checkpoint")) return { body: { cause: "edits" } };
  return { body: {} };
}

const fill = (path: string) => path.replace(":id", deckId).replace(":versionId", versionId).replace(":sha", pic.sha256);

function snapshot() {
  const d = h.store.db.prepare("SELECT revision, title, deleted_at, thumbnail_sha FROM decks WHERE id = ?").get(deckId);
  const versions = h.store.db.prepare("SELECT count(*) AS n FROM deck_versions WHERE deck_id = ?").get(deckId).n;
  const assets = h.store.db.prepare("SELECT count(*) AS n FROM deck_assets WHERE deck_id = ?").get(deckId).n;
  return { ...d, versions, assets };
}

test("every deck route on Dana's deck answers 404 to Alex (admin) and to another user, and changes nothing", async () => {
  const routes = deckRoutes().filter((r: any) => r.path.includes(":id"));
  assert.ok(routes.length >= 5, "expected the deck routes to be registered");
  const before = snapshot();
  for (const [who, cookie] of [
    ["Alex (admin)", alex],
    ["Olivia (user)", olivia],
  ] as const) {
    for (const r of routes) {
      const reply = await h.request(r.method, fill(r.path), { cookie, ...bodyFor(r.method, r.path) });
      assert.equal(reply.status, 404, `${who}: ${r.key} returned ${reply.status} ${reply.text}`);
      assert.equal(reply.json?.error, "not_found", `${who}: ${r.key} error`);
    }
  }
  assert.deepEqual(snapshot(), before, "Dana's deck changed");
});

test("nobody else's list or search contains Dana's deck", async () => {
  for (const cookie of [alex, olivia]) {
    for (const q of ["", "?q=secret", "?deleted=1"]) {
      const r = await h.request("GET", `/api/decks${q}`, { cookie });
      assert.equal(r.status, 200);
      assert.ok(!r.json.decks.some((d: any) => d.id === deckId), `listed for another person (${q || "all"})`);
    }
  }
  const mine = await h.request("GET", "/api/decks", { cookie: dana });
  assert.ok(mine.json.decks.some((d: any) => d.id === deckId), "the owner still sees it");
});

test("a picture stored by Dana cannot be read through another person's deck", async () => {
  const other = (await h.request("POST", "/api/decks", { cookie: alex, body: { clientRef: "privacy-ref-2", content: deckContent("Alex deck") } })).json.deck.id;
  const r = await h.request("GET", `/api/decks/${other}/assets/${pic.sha256}`, { cookie: alex });
  assert.equal(r.status, 404, "knowing the hash is not enough");
  // Creating a deck that references Dana's picture does not link it either.
  const sneaky = await h.request("POST", "/api/decks", { cookie: alex, body: { clientRef: "privacy-ref-3", content: deckContent("Sneaky", 1, [pic]) } });
  assert.deepEqual(sneaky.json.missing, [pic.sha256], "the picture must be uploaded by Alex himself");
  assert.equal((await h.request("GET", `/api/decks/${sneaky.json.deck.id}/assets/${pic.sha256}`, { cookie: alex })).status, 404);
});

test("signed out: every deck route refuses with 401", async () => {
  for (const r of deckRoutes()) {
    const reply = await h.request(r.method, fill(r.path), { ...bodyFor(r.method, r.path) });
    assert.equal(reply.status, 401, `${r.key} returned ${reply.status}`);
  }
});
