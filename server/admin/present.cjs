/**
 * Admin trail rows (access_events subset) → AdminAction for the activity trail
 * (004-admin, data-model "Admin action record", contracts/http-api.md).
 */

/** disable / enable / promote / demote, from the event type and detail.to. */
function actionOf(type, detail) {
  if (type === "user_disabled") return "disable";
  if (type === "user_enabled") return "enable";
  if (type === "role_changed") return detail && detail.to === "user" ? "demote" : "promote";
  return null;
}

const ref = (p) => ({ id: p.id, displayName: p.displayName, email: p.email });

/**
 * `people` maps person id → { id, displayName, email }. A person who no longer resolves is
 * shown as "Unknown person"; the CLI as "CLI (<os user>)".
 */
function toAdminAction(row, people) {
  const detail = row.detail ? JSON.parse(row.detail) : null;
  let admin;
  if (row.actor && row.actor.startsWith("cli:")) admin = { label: `CLI (${row.actor.slice(4)})` };
  else if (row.actor && row.actor.startsWith("user:") && people.has(row.actor.slice(5))) admin = ref(people.get(row.actor.slice(5)));
  else admin = { label: "Unknown person" };
  const target = row.user_id && people.has(row.user_id) ? ref(people.get(row.user_id)) : { label: "Unknown person" };
  if (row.src === "template") return toTemplateAction(row, detail, admin);
  return {
    id: row.id,
    subject: "person",
    at: row.at,
    action: actionOf(row.type, detail),
    admin,
    target,
    outcome: row.outcome,
    ...(row.outcome === "refused" && row.reason ? { refusal: row.reason } : {}),
    ...(detail && typeof detail.note === "string" && detail.note ? { note: detail.note } : {}),
  };
}

/**
 * A template change (005-admin-templates): the template as `target: { id, name }` (its name
 * when the change was made), never the guide or file content (detail holds neither).
 */
function toTemplateAction(row, detail, admin) {
  return {
    id: row.id,
    subject: "template",
    at: row.at,
    action: row.action,
    admin,
    target: { id: row.template_id, name: (detail && typeof detail.name === "string" && detail.name) || row.template_id },
    outcome: row.outcome,
    ...(row.outcome === "refused" && row.reason ? { refusal: row.reason } : {}),
    ...(detail && Number.isInteger(detail.version) ? { version: detail.version } : {}),
  };
}

/** The person ids a page of trail rows refers to (admins and targets). */
function idsIn(rows) {
  const ids = new Set();
  for (const r of rows) {
    if (r.user_id && r.src !== "template") ids.add(r.user_id);
    if (r.actor && r.actor.startsWith("user:")) ids.add(r.actor.slice(5));
  }
  return [...ids];
}

module.exports = { toAdminAction, actionOf, idsIn };
