# Contract: Storage additions (004-admin)

Extends the storage interface (`server/store/index.cjs`, Constitution II). Feature code calls
only these functions, never SQL. A hosted database later implements the same shape.

## `store.activity` — AI requests and exports (best-effort)

```js
store.activity.record({ userId, kind, outcome, durationMs, slideCount = 0, at }) // → boolean
// kind: "deck" | "slide" | "edit" | "interview" | "export"
// outcome: "succeeded" | "failed" | "abandoned". Returns false and logs
// "activity_call_failed" if the row cannot be written; never throws.
store.activity.recordingSince()  // → ISO time migration 3 was applied (history cut-over, R5)
```

## `store.admin` — read-only admin queries

All functions are read-only, take the time window as UTC ISO bounds, and never return deck
titles, deck content or deck ids.

```js
store.admin.listPeople({ q, role, status, sort, page, pageSize })
  // → { people: PersonRow[], total }
store.admin.getPerson(id)                         // → PersonRow | null
store.admin.countActiveAdmins({ excludeId })      // → number
store.admin.eventTimes({ from, to })
  // → { access: [{ at, type, outcome, userId }], usage: [{ at, type, userId }],
  //     calls: [{ at, kind, outcome, userId }] }   (both windows fetched in one call; bucketing is done by the stats module)
store.admin.generatedCount(userId, { from, to })  // → number
store.admin.recentActivity(userId, limit = 20)    // → ActivityItem[]
store.admin.listActions({ admin, target, action, before, limit })
  // → { rows: [{ id, at, type, userId, actor, outcome, reason, detail }], next }
```

## People-admin service (`server/admin/people.cjs`) — not storage, but the only writer

```js
const people = createPeopleAdmin({ store, now, recordEvent });
people.changeStatus({ actor, targetId, status, note, capability })
people.changeRole({ actor, targetId, role, note, capability })
// actor: { kind: "admin", id } | { kind: "cli", name }
// → { person, unchanged?: true }
// throws AdminRefused(code)  // "self" | "last_admin" | "forbidden" — after rollback, then recording the refusal
// throws AdminInvalid(code)  // "reason_required" | "reason_too_long" | "invalid_status" | "invalid_role"
// throws NotFound
```

It runs inside `store.transaction` (`BEGIN IMMEDIATE`) and uses `store.users.setStatus` /
`setRole` together with `recordEvent`. When the actor is an admin it uses `auth.recordEvent`
(record-or-refuse, 503); the CLI passes its own recorder, which throws on failure the same
way.

## Stats module (`server/admin/stats.cjs`) — pure

```js
window({ days, timeZone, nowMs })          // → Window (data-model.md)
figures(window, previousWindow, rows, { recordingSince })  // → Figure[] (12, in contract order)
```

These are pure functions with no I/O, unit-tested with fixed clocks across daylight-saving
changes.
