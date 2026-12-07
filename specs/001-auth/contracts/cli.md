# Contract: Developer maintenance CLI (001-auth, FR-023)

`npm run users -- <command> [args]` → `node server/cli/users.cjs`. Uses the same database
(`STORYMOTION_DATA_DIR`) and storage interface as the server. Exit code 0 on success,
1 on error (message on stderr), 2 on usage error.

| Command | Effect | Records |
|---------|--------|---------|
| `list` | Table of people: id, email, display name, role, status, last sign-in | — |
| `disable <email\|id>` | status → disabled; the person's next request is refused with `disabled` and their sessions end then | `user_disabled` |
| `enable <email\|id>` | status → active | `user_enabled` |
| `role <email\|id> <user\|admin>` | changes role (applies on next request) | `role_changed` `{from,to}` |
| `events [--limit N]` | most recent access events, newest first (default 50) | — |

- `<email>` matching is case-insensitive; if more than one profile has that email the
  command refuses and asks for the id.
- Actor recorded as `cli:<os username>`.
- Commands are idempotent (disabling a disabled person succeeds without a new event).
