import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../../server/config.cjs");

test("development defaults", () => {
  const c = loadConfig({});
  assert.equal(c.env, "development");
  assert.equal(c.isProduction, false);
  assert.equal(c.authProvider, "local");
  assert.equal(c.session.idleMs, 8 * 60 * 60 * 1000);
  assert.equal(c.session.maxMs, 7 * 24 * 60 * 60 * 1000);
  assert.ok(c.allowedOrigins.includes("http://127.0.0.1:3018"));
  assert.ok(c.allowedOrigins.includes("http://localhost:3016"));
  assert.ok(c.dataDir.endsWith(join("ipresent", "data")) || c.dataDir.endsWith("data"));
  assert.equal(c.signInRatePerMinute, 10);
  assert.equal(c.apiPort, 3019);
  assert.deepEqual(c.localAccounts.map((a: any) => [a.id, a.role]), [["dev-user", "user"], ["dev-admin", "admin"]]);
  assert.equal(typeof c.now(), "number");
});

test("production detection ignores NODE_ENV but honours STORYMOTION_ENV and Azure markers", () => {
  assert.equal(loadConfig({ NODE_ENV: "production" }).isProduction, false);
  assert.equal(loadConfig({ STORYMOTION_ENV: "production" }).isProduction, true);
  assert.equal(loadConfig({ WEBSITE_SITE_NAME: "storymotion" }).isProduction, true);
  assert.equal(loadConfig({ CONTAINER_APP_NAME: "storymotion" }).isProduction, true);
  assert.equal(loadConfig({ STORYMOTION_ENV: "production" }).env, "production");
});

test("production has no default sign-in method", () => {
  assert.equal(loadConfig({ STORYMOTION_ENV: "production" }).authProvider, "");
  assert.equal(loadConfig({ STORYMOTION_ENV: "production", STORYMOTION_AUTH_PROVIDER: "entra" }).authProvider, "entra");
});

test("overrides: sessions, origins, accounts, port 0, data dir", () => {
  const c = loadConfig({
    STORYMOTION_SESSION_IDLE_MINUTES: "1",
    STORYMOTION_SESSION_MAX_HOURS: "2",
    STORYMOTION_ALLOWED_ORIGINS: "http://a.test, http://b.test",
    STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([{ id: "x", displayName: "X", email: "X@Test.local", role: "admin" }]),
    STORYMOTION_API_PORT: "0",
    STORYMOTION_DATA_DIR: "/tmp/sm",
  });
  assert.equal(c.session.idleMs, 60000);
  assert.equal(c.session.maxMs, 2 * 3600000);
  assert.deepEqual(c.allowedOrigins, ["http://a.test", "http://b.test"]);
  assert.deepEqual(c.localAccounts, [{ id: "x", displayName: "X", email: "x@test.local", role: "admin" }]);
  assert.equal(c.apiPort, 0);
  assert.ok(c.dataDir.replace(/\\/g, "/").endsWith("/tmp/sm"));
});

test("invalid local accounts are rejected", () => {
  assert.throws(() => loadConfig({ STORYMOTION_LOCAL_ACCOUNTS: "not json" }), /STORYMOTION_LOCAL_ACCOUNTS/);
  assert.throws(() => loadConfig({ STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([{ id: "x", displayName: "X", email: "x@t", role: "owner" }]) }), /role/);
  assert.throws(() => loadConfig({ STORYMOTION_LOCAL_ACCOUNTS: JSON.stringify([{ id: "x", displayName: "X", email: "x@t", role: "user" }, { id: "x", displayName: "Y", email: "y@t", role: "user" }]) }), /duplicate/);
});

test("saved presentation limits: defaults and overrides (002-workspace)", () => {
  const MB = 1024 * 1024;
  const d = loadConfig({}).decks;
  assert.equal(d.assetMaxBytes, 25 * MB);
  assert.equal(d.deckMaxBytes, 200 * MB);
  assert.equal(d.contentMaxBytes, 20 * MB);
  assert.equal(d.trashDays, 30);
  assert.equal(d.versionKeep, 50);
  assert.equal(d.versionKeepDays, 30);
  assert.equal(d.versionEveryMs, 600000);
  const o = loadConfig({ STORYMOTION_ASSET_MAX_MB: "1", STORYMOTION_DECK_MAX_MB: "2", STORYMOTION_TRASH_DAYS: "0" }).decks;
  assert.deepEqual([o.assetMaxBytes, o.deckMaxBytes, o.trashDays], [MB, 2 * MB, 0]);
  assert.throws(() => loadConfig({ STORYMOTION_TRASH_DAYS: "-1" }), /STORYMOTION_TRASH_DAYS/);
});

test("product time zone: default, override, invalid (004-admin)", () => {
  assert.equal(loadConfig({}).timeZone, "Europe/Paris");
  assert.equal(loadConfig({ STORYMOTION_TIME_ZONE: "America/New_York" }).timeZone, "America/New_York");
  assert.throws(() => loadConfig({ STORYMOTION_TIME_ZONE: "Mars/Olympus" }), /STORYMOTION_TIME_ZONE must be an IANA time zone \(got "Mars\/Olympus"\)/);
});
