#!/usr/bin/env node
/**
 * Developer maintenance for people (FR-023, contracts/cli.md). Uses the same database as
 * the server (STORYMOTION_DATA_DIR) and can run while the server is running. Changes go
 * through the same people service as the admin back-office (004-admin): the same trail
 * format, and the last active admin can never be disabled or demoted.
 *
 *   npm run users -- list
 *   npm run users -- disable <email|id> [--reason "<text>"]
 *   npm run users -- enable  <email|id> [--reason "<text>"]
 *   npm run users -- role    <email|id> <user|admin> [--reason "<text>"]
 *   npm run users -- events  [--limit N]
 *
 * Exit codes: 0 ok, 1 error, 2 usage error.
 */
const os = require("node:os");
const { loadConfig } = require("../config.cjs");
const { openStore, quietSqliteWarning } = require("../store/index.cjs");
const { createPeopleAdmin, AdminRefused, AdminInvalid } = require("../admin/people.cjs");

const USAGE = `Usage: npm run users -- <command>
  list                          people with role, status and last sign-in
  disable <email|id>            block a person (their next request is refused)
  enable  <email|id>            allow a disabled person again
  role    <email|id> <user|admin>  change a person's role
  events  [--limit N]           most recent access events (default 50)
Options for disable, enable and role:
  --reason "<text>"             why (shown in the admin activity trail, at most 500 characters)
The last active admin cannot be disabled or demoted.`;

class UsageError extends Error {}

function actorName() {
  try {
    return os.userInfo().username || "unknown";
  } catch {
    return "unknown";
  }
}

/** Remove `--reason <text>` from the arguments; returns [args, reason]. */
function takeReason(args) {
  const i = args.indexOf("--reason");
  if (i < 0) return [args, undefined];
  if (i + 1 >= args.length) throw new UsageError("--reason needs a text");
  return [[...args.slice(0, i), ...args.slice(i + 2)], args[i + 1]];
}

const REFUSALS = { last_admin: "Refused: StoryMotion needs at least one active admin." };

function findPerson(store, ref) {
  if (!ref) throw new UsageError("missing <email|id>");
  const byId = store.users.getById(ref);
  if (byId) return byId;
  const byEmail = store.users.findByEmail(ref);
  if (byEmail.length === 1) return byEmail[0];
  if (byEmail.length > 1) throw new Error(`More than one person has the email ${ref}; use the id (see "list").`);
  throw new Error(`No person found for "${ref}".`);
}

function pad(s, n) {
  s = String(s ?? "");
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

function main(argv) {
  const [command, ...args] = argv;
  if (!command) throw new UsageError("missing command");
  const config = loadConfig();
  quietSqliteWarning();
  const store = openStore({ dataDir: config.dataDir });
  const people = createPeopleAdmin({ store });
  const actor = { kind: "cli", name: actorName() };
  // Record-or-refuse, like the server: if the entry cannot be written, nothing changes.
  const recordEvent = (event) => store.events.append({ at: new Date().toISOString(), ...event });
  const apply = (fn) => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof AdminRefused) throw new Error(REFUSALS[e.code] || `Refused: ${e.code}`);
      if (e instanceof AdminInvalid) throw new UsageError(e.code === "reason_too_long" ? "--reason must be at most 500 characters" : e.code);
      throw e;
    }
  };
  try {
    switch (command) {
      case "list": {
        const list = store.users.list();
        console.log([pad("ID", 36), pad("EMAIL", 34), pad("NAME", 24), pad("ROLE", 6), pad("STATUS", 9), "LAST SIGN-IN"].join("  "));
        for (const u of list) {
          console.log([pad(u.id, 36), pad(u.email, 34), pad(u.displayName, 24), pad(u.role, 6), pad(u.status, 9), u.lastSignInAt || "-"].join("  "));
        }
        if (!list.length) console.log("(nobody has signed in yet)");
        return;
      }
      case "disable":
      case "enable": {
        const [rest, reason] = takeReason(args);
        const person = findPerson(store, rest[0]);
        const status = command === "disable" ? "disabled" : "active";
        // Sessions are kept on purpose: the server refuses them on the person's next request
        // (status is checked every time), ends them, and tells them their access is disabled.
        const r = apply(() => people.changeStatus({ actor, targetId: person.id, status, note: reason, recordEvent }));
        console.log(r.unchanged ? `${person.email} is already ${status}.` : `${person.email} is now ${status}.`);
        return;
      }
      case "role": {
        const [rest, reason] = takeReason(args);
        const role = rest[1];
        if (role !== "user" && role !== "admin") throw new UsageError("role must be user or admin");
        const person = findPerson(store, rest[0]);
        const r = apply(() => people.changeRole({ actor, targetId: person.id, role, note: reason, recordEvent }));
        console.log(r.unchanged ? `${person.email} is already ${role}.` : `${person.email} is now ${role} (applies on their next request).`);
        return;
      }
      case "events": {
        let limit = 50;
        const i = args.indexOf("--limit");
        if (i >= 0) {
          limit = Number(args[i + 1]);
          if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new UsageError("--limit must be 1-500");
        }
        for (const e of store.events.listRecent(limit)) {
          const who = e.user ? e.user.email : e.actor || "-";
          const outcome = e.outcome === "ok" ? "ok" : `refused${e.reason ? ` (${e.reason})` : ""}`;
          console.log([e.at, pad(e.type, 16), pad(who, 34), pad(outcome, 26), e.capability || ""].join("  ").trimEnd());
        }
        return;
      }
      default:
        throw new UsageError(`unknown command "${command}"`);
    }
  } finally {
    store.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError) {
    console.error(`${e.message}\n\n${USAGE}`);
    process.exit(2);
  }
  console.error(e.message);
  process.exit(1);
}
