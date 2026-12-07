# Contract: Admin HTTP API (004-admin)

Every route has access level `admin` (001-auth route table). Signed-out → `401
not_signed_in`; a disabled person → `401 disabled`; role `user` → `403 forbidden`, recorded
as `access_denied` (the existing SC-002 test iterates every `admin` route automatically).
State-changing requests need `X-StoryMotion-Request: 1` and an allowed origin (`403 csrf`).
Ids in paths: `[A-Za-z0-9_-]{1,64}`; an unknown person id → `404 not_found`.
Errors: `{ "error": "<code>", "message"?: "<text for people>" }`.

**No response contains a presentation title, content, picture, prompt or deck id (FR-003).**

## Types

```ts
type PersonRef = { id: string; displayName: string; email: string };
type PersonRow = PersonRef & {
  role: "user" | "admin"; status: "active" | "disabled";
  firstSignInAt: string; lastSignInAt: string | null; lastSeenAt: string | null;
  presentations: number;            // saved now (not in Recently deleted)
};
type Figure = {
  key: "active_people" | "sign_ins" | "generated" | "generation_failures" | "failure_rate"
     | "ai_failures" | "created" | "exported" | "deleted" | "restored"
     | "sign_ins_refused" | "access_denied";   // 12 figures, in this order
  value: number | null;             // failure_rate: 0–1, or null when there were no deck generations
  previous: number | null;          // same figure for the previous window
  daily: (number | null)[];         // one value per day, oldest first, length = days
};
type ActivityItem = { at: string; type: string; outcome: "ok" | "refused"; reason?: string };
type AdminAction = {
  id: number; at: string;
  action: "disable" | "enable" | "promote" | "demote";
  admin: PersonRef | { label: string };        // "CLI (dev)" or "Unknown person"
  target: PersonRef | { label: string };
  outcome: "ok" | "refused";
  refusal?: "self" | "last_admin" | "forbidden";
  note?: string;                               // the admin's written reason
};
```

## Dashboard

| Method & path | Query | Success |
|---|---|---|
| `GET /api/admin/stats` | `days=7\|30\|90` (default 30) | `200 { days, timeZone, start, end, dayStarts: string[], figures: Figure[] }` |

`400 invalid_days`. Figure sources: research R5 (including the per-day cut-over for days
before migration 3). A figure with no events → `value: 0`, `daily` all zeros (failure rate:
`null`).

## People

| Method & path | Query / body | Success | Errors |
|---|---|---|---|
| `GET /api/admin/people` | `q`, `role`, `status`, `sort=name\|last_seen\|presentations`, `page` | `200 { people: PersonRow[], total, page, pageSize: 50 }` | `400 invalid_query\|invalid_sort` |
| `GET /api/admin/people/:id` | `days=7\|30\|90` (default 30) | `200 { person: PersonRow, generated: number, days, recent: ActivityItem[] /* ≤ 20, newest first */, isSelf: boolean, isLastActiveAdmin: boolean }` | `404` |
| `POST /api/admin/people/:id/status` | `{ status: "active"\|"disabled", reason?: string }` | `200 { person: PersonRow, unchanged?: true }` | `400 invalid_status\|reason_required\|reason_too_long`, `403 forbidden`, `404`, `409 self`, `409 last_admin` |
| `POST /api/admin/people/:id/role` | `{ role: "user"\|"admin", reason?: string }` | `200 { person: PersonRow, unchanged?: true }` | `400 invalid_role\|reason_required\|reason_too_long`, `403 forbidden`, `404`, `409 self`, `409 last_admin` |

- `reason` is required (non-empty after trimming) for `status: "disabled"` and
  `role: "user"`; at most 500 characters.
- `409 self` and `409 last_admin` are recorded in the trail as refused actions; `400`
  errors and `unchanged` are not recorded (nothing was attempted).
- If the trail entry cannot be written → `503 audit_unavailable`, and nothing changes.
- Inside the write, the service re-checks that the acting admin is still an active admin; if
  another admin demoted or disabled them a moment earlier → `403 forbidden`, recorded with
  the attempted action's type, `outcome: refused`, `reason: forbidden`.
- The change applies to the target from their next request. A disabled target's next
  request → `401 disabled` and their sessions are deleted (research R3).
- `isSelf` and `isLastActiveAdmin` let the UI explain in advance why an action is
  unavailable; the server enforces the rules either way.

`recent` merges the person's `access_events` (any type) and `usage_events`, plus
`activity_calls` as type `<kind>_<outcome>` (e.g. `deck_failed`, `export_succeeded`); `deck_id` and `detail` are never
returned.

## Admin activity trail

| Method & path | Query | Success | Errors |
|---|---|---|---|
| `GET /api/admin/actions` | `admin=<id>\|cli`, `target=<id>`, `action=disable\|enable\|promote\|demote`, `before=<id>`, `limit=1–200` (default 50) | `200 { actions: AdminAction[], next: number \| null }` | `400 invalid_action` |

Newest first (by id). `next` is the `before` value for the following page, or `null` at the
end. Filters combine with AND.

## Unchanged

`GET /api/admin/access-events` (001-auth FR-015) stays exactly as it is.

## Changed (not admin): AI request and export recording

`POST /api/rich/generate`, `/api/rich/slide`, `/api/rich/edit-slide`, `/api/interview` and
`/api/rich/export-pptx` keep the same requests and responses. When each request ends, the
server appends one `activity_calls` row for the signed-in person, with the kind and the
outcome rules from research R4. This is best-effort and invisible to the client.
`/api/rich/open-pptx` is not recorded.
