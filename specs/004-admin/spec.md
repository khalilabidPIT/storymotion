# Feature Specification: Admin back-office

**Feature Branch**: `004-admin`

**Created**: 2026-11-12

**Status**: Draft

**Input**: User description: "004-admin: An admin back-office for StoryMotion, reachable only by people with the "admin" role (enforced by the server; admin entry points hidden from normal users). Phase: LOCAL DEVELOPMENT ONLY, using the existing local sign-in and local storage; nothing here may depend on Azure or Microsoft Entra. Contents: (1) Dashboard — at-a-glance figures for a chosen period (e.g. last 7 / 30 / 90 days): active users, sign-ins, presentations generated, saved presentations, restores/deletes, refused sign-ins and denied-access attempts, with simple trends over time. (2) Usage statistics — built from the usage events already recorded by 001-auth and 002-workspace (sign_in, sign_out, sign_in_refused, access_denied, user_created, role_changed, deck_generated, deck_deleted, deck_duplicated, deck_restored, deck_purged, version_restored); per-user activity (last seen, number of presentations, generations); no presentation content is shown to admins. (3) User management — list and search profiles (name, email, role, status, first/last sign-in, number of presentations), view a profile, disable and re-enable a person (a disabled person is signed out everywhere and cannot sign in), promote to admin / demote to user; an admin cannot disable or demote themselves, and the last remaining active admin cannot be removed. Every admin action is recorded with who, what, when and the outcome. (4) Admin activity trail — admins can review the record of admin actions (newest first, filterable by admin, target person and action). Out of scope: viewing or editing other people's presentations, broad access-log/analytics work beyond the events already recorded, exporting reports, SharePoint (003), Microsoft sign-in, deleting people."

## Clarifications

### Session 2026-11-12

- Q: When an admin disables someone or changes their role, must they give a reason that is kept in the admin activity trail? → A: Required for disable and demote; optional for re-enable and promote.
- Q: Can admins add a person before that person has ever signed in? → A: No; profiles appear only after first sign-in, and admins manage existing profiles only.
- Q: Which time zone decides where a dashboard day starts and ends? → A: One configurable product time zone, default Europe/Paris, shown on the dashboard.
- Q: Should the dashboard show failed generations, which are not recorded today? → A: Yes; record every generation attempt with outcome and duration only (no content) and show successes, failures and failure rate. (Widened after /speckit-analyze to every AI request and every export, Constitution VI.)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Manage people: disable, re-enable, change role (Priority: P1)

An admin opens the back-office, sees everyone who has used StoryMotion, finds a person by
name or email, and opens their profile. From there the admin can disable the person (they
are signed out everywhere and can no longer sign in), re-enable them, promote them to admin
or demote them to user. Each change asks for confirmation and is recorded. Safety rules
stop an admin from locking themselves out or leaving StoryMotion without any active admin.

**Why this priority**: Today these changes need a developer maintenance command (001-auth
FR-023). Managing access is the one back-office job that cannot wait: when someone leaves
or misuses the tool, an admin must be able to cut access at once.

**Independent Test**: Sign in as the test admin, open the people list, search for the test
user, disable them and confirm the test user's open session is refused on its next action
and their next sign-in is refused; re-enable them and confirm they can sign in again;
promote and demote them and confirm the role shown and enforced changes; try to disable or
demote yourself and confirm it is refused.

**Acceptance Scenarios**:

1. **Given** an admin on the people list, **When** they type part of a name or email,
   **Then** only matching people are listed, each with name, email, role, status, first
   sign-in, last sign-in and number of saved presentations.
2. **Given** an admin viewing an active person's profile, **When** they disable the person,
   enter a reason and confirm, **Then** the profile shows "disabled", every session of that person is ended,
   and that person's next request and next sign-in are refused.
3. **Given** a disabled person, **When** an admin re-enables them and confirms, **Then** the
   person can sign in again and finds their saved presentations unchanged.
4. **Given** a person with role "user", **When** an admin promotes them, **Then** from their
   next request they can use admin capabilities; **When** an admin later demotes them,
   **Then** from their next request admin capabilities are refused to them.
5. **Given** an admin viewing their own profile, **When** they try to disable or demote
   themselves, **Then** the action is refused with an explanation and nothing changes.
6. **Given** exactly one active admin, **When** anyone tries to disable or demote that admin,
   **Then** the action is refused with an explanation and nothing changes.
7. **Given** a person with role "user", **When** they open the back-office address or call
   any back-office capability directly, **Then** access is refused and the refusal is
   recorded; no back-office entry point is shown to them.

---

### User Story 2 - Dashboard of key figures (Priority: P2)

An admin lands on a dashboard showing, for a chosen period (last 7, 30 or 90 days), how
StoryMotion is being used: active people, sign-ins, presentations generated, failed
generations and failure rate, failed AI requests of any kind, presentations created,
presentations exported, deletes and restores, refused sign-ins and denied-access attempts.
Each figure shows
a simple day-by-day trend for the period and the change compared with the previous period
of the same length.

**Why this priority**: It answers "is the tool being used, and is anything wrong?" at a
glance, and is the main reason the roadmap asked for a back-office. It depends only on
events already recorded, so it adds no new risk.

**Independent Test**: With a known set of recorded events (seeded test data), sign in as the
test admin, switch between 7, 30 and 90 days, and confirm every figure and every daily point
matches a manual count of the events in that period.

**Acceptance Scenarios**:

1. **Given** recorded events over the last 90 days, **When** an admin picks "last 30 days",
   **Then** each figure equals the count of matching events in the last 30 days and shows
   its change versus the 30 days before.
2. **Given** a period with no events of some kind, **When** the dashboard is shown, **Then**
   that figure shows 0 and a flat trend rather than an error or a blank.
3. **Given** an admin on the dashboard, **When** they switch period, **Then** all figures and
   trends update together for the new period.

---

### User Story 3 - Per-person activity (Priority: P3)

From the people list or a profile, an admin sees each person's activity: when they were last
seen, how many presentations they have saved, how many they generated in the chosen period,
and a short history of their recent activity events (type and time only). Presentation
titles and content are never shown.

**Why this priority**: Useful for support and for understanding adoption, but the dashboard
already covers the overall picture; this adds detail per person.

**Independent Test**: Seed events for two test people, sign in as the test admin, open each
profile and confirm last seen, counts and recent activity match the seeded events and no
presentation title or content appears anywhere.

**Acceptance Scenarios**:

1. **Given** a person who generated 4 presentations this month and saved 2, **When** an admin
   opens their profile with "last 30 days" selected, **Then** it shows 4 generations, 2
   saved presentations and their last-seen time.
2. **Given** a profile's recent activity list, **When** it is displayed, **Then** each entry
   shows only event type, time and outcome — no presentation title, text, image or file.
3. **Given** the people list, **When** an admin sorts by last seen or by number of
   presentations, **Then** the list is ordered accordingly.

---

### User Story 4 - Admin activity trail (Priority: P3)

An admin reviews the record of admin actions: who changed which person, what changed
(disable, re-enable, promote, demote), when, and whether it succeeded or was refused. The
trail is newest first and can be filtered by acting admin, target person and action. Nobody
can edit or remove entries.

**Why this priority**: Required by the constitution (Principle VI) and needed to answer
"who disabled this person?", but only valuable once User Story 1 creates admin actions.

**Independent Test**: As the test admin, perform a disable, a re-enable and a refused
self-demotion; open the trail and confirm all three appear newest first with the correct
admin, target, action, time and outcome; filter by each field and confirm the results.

**Acceptance Scenarios**:

1. **Given** admin actions have been performed, **When** an admin opens the trail, **Then**
   entries are listed newest first with acting admin, target person, action, time and
   outcome (done / refused, with the reason).
2. **Given** the trail, **When** an admin filters by target person and action, **Then** only
   entries matching both are listed.
3. **Given** any person, admin or not, **When** they attempt to change or remove a trail
   entry by any means the product offers, **Then** no such means exists and entries stay as
   recorded.

---

### Edge Cases

- Two admins act on the same person at the same moment (e.g. one disables, one demotes):
  each action is applied or refused on the person's current state; the "last active admin"
  rule is checked at the moment of the change, so two admins cannot demote each other into
  having no active admin.
- An admin disables a person who is in the middle of generating a presentation: the
  generation in progress may finish, but nothing further is accepted from that person and
  their work is kept intact.
- An admin is demoted or disabled while the back-office is open: their next back-office
  request is refused and they are shown the normal "not allowed" or signed-out screen.
- A person who never signed in again after being created has no "last seen": shown as
  "never" rather than a blank or a wrong date.
- Events that refer to a person no longer resolvable (e.g. a refused sign-in for an unknown
  identity) are counted in the figures but shown as "unknown person".
- Large history (many thousands of events): figures and lists still load within the
  targets below; lists are paged.
- A refused admin action (self-demotion, last admin) is itself recorded in the trail.
- A generation that the person cancels or whose browser closes mid-way is recorded as
  "abandoned", not as failed, and is excluded from the failure rate.
- Purged presentations (002 retention) no longer count as saved presentations but their
  generation events remain in the statistics.

## Requirements *(mandatory)*

### Functional Requirements

**Access**

- **FR-001**: System MUST offer the back-office (all screens and capabilities in this
  feature) only to signed-in people whose current role is "admin", deciding this on the
  server for every request.
- **FR-002**: System MUST hide every back-office entry point from people without the "admin"
  role, and MUST refuse and record any direct attempt by them to use a back-office
  capability.
- **FR-003**: System MUST NOT show presentation titles, slide content, images, files or
  prompts anywhere in the back-office.

**People management**

- **FR-004**: Admins MUST be able to list all profiles with name, email, role, status, first
  sign-in, last seen and number of saved presentations; search by name or email
  (case-insensitive, partial match); filter by role and status; sort by name, last seen and
  number of presentations; and page through long lists.
- **FR-005**: Admins MUST be able to open a profile showing the fields in FR-004 plus the
  activity in FR-013.
- **FR-006**: Admins MUST be able to disable an active person and re-enable a disabled
  person, after an explicit confirmation. Disabling MUST require a short written reason;
  re-enabling MAY include one.
- **FR-007**: Disabling a person MUST make every one of their sessions unusable from that
  moment; each session is removed on its next use, and every later sign-in MUST be refused
  until they are re-enabled (consistent with 001-auth FR-022).
- **FR-008**: Admins MUST be able to change a person's role between "user" and "admin", after
  an explicit confirmation; the change applies from that person's next request (001-auth
  FR-021). Demoting MUST require a short written reason; promoting MAY include one.
- **FR-009**: System MUST refuse any action by which an admin disables or demotes themselves.
- **FR-010**: System MUST refuse any action that would leave StoryMotion with no active admin,
  checking this at the moment the change is applied.
- **FR-011**: Disabling, re-enabling and role changes MUST NOT alter or remove the person's
  saved presentations, versions or assets.

**Dashboard and statistics**

- **FR-012**: The dashboard MUST show, for a selectable period of the last 7, 30 or 90 days
  (default 30) these 12 figures: active people; sign-ins; presentations generated;
  generations failed; generation failure rate; AI requests failed (all kinds); presentations
  created (new, imported or duplicated); presentations exported; presentations deleted;
  presentations restored (deck and version restores); refused sign-ins; denied-access
  attempts. Each has a day-by-day trend over the period and the change versus the previous
  period of equal length. Generation figures count whole-presentation generations only.
- **FR-013**: For each person, System MUST show last seen, number of saved presentations,
  number of presentations generated in the selected period, and their most recent activity
  events (type, time, outcome only).
- **FR-014**: All figures MUST be derived from the events already recorded by 001-auth and
  002-workspace, from current profile and presentation counts, and from the activity call
  records in FR-014a; this feature MUST NOT add any other tracking of user behaviour beyond
  the admin actions in FR-016.
- **FR-014a**: System MUST record every AI-backed request (whole-presentation generation,
  single-slide generation, slide edit by instruction, interview) and every PowerPoint export,
  with person, kind, time, outcome (succeeded / failed / abandoned), duration and slide count
  only — never the prompt, source material or generated content. Recording failures MUST NOT
  block, fail or slow the request.
- **FR-015**: Days and periods MUST be computed in one product-wide time zone, set by
  configuration (default Europe/Paris) and shown on the dashboard; every admin sees the same
  figures regardless of their own or the server's time zone.

**Admin activity trail**

- **FR-016**: System MUST record every admin action that changes a person (disable,
  re-enable, promote, demote), including refused attempts, with acting admin, target person,
  action, time, outcome, the admin's stated reason (when given) and, for refusals, the
  refusal reason. If the record cannot be written, the action MUST NOT be applied.
- **FR-017**: Admins MUST be able to view the trail newest first, filter it by acting admin,
  target person and action, and page through it.
- **FR-018**: Trail entries MUST be append-only: no capability in the product edits or removes
  them.
- **FR-019**: Changes made through the existing developer maintenance operation (001-auth
  FR-023) MUST appear in the same trail, attributed to that operation.

### Key Entities

- **Person (profile)**: as defined in 001-auth (identity, name, email, role, status, first
  sign-in, last sign-in). This feature reads it and changes only role and status.
- **Usage event**: an existing, append-only record of something that happened (type, time,
  person if known, outcome, non-content detail). Source of all statistics.
- **Admin action record**: an append-only entry for a change attempted by an admin: acting
  admin (or maintenance operation), target person, action (disable, re-enable, promote,
  demote), time, outcome (done / refused), the admin's stated reason (required for disable
  and demote) and refusal reason.
- **Activity call**: a new append-only record of one AI request or export: person, kind
  (presentation generation, slide generation, slide edit, interview, export), time, outcome
  (succeeded / failed / abandoned), duration, slide count. No content.
- **Statistics period**: the selected window (7, 30 or 90 days) and its preceding window of
  equal length, used for figures, trends and comparisons.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can find a person and disable them in under 30 seconds from opening the
  back-office, and the person's open session is refused on its very next action.
- **SC-002**: 100% of back-office capabilities refuse people with the "user" role, verified by
  an automated test per capability.
- **SC-003**: Every dashboard figure and daily point matches a manual count of the seeded test
  events exactly, for each of the 7, 30 and 90 day periods.
- **SC-004**: With 100 people and 100,000 recorded events, the dashboard and the people list
  each appear in under 2 seconds on a developer machine.
- **SC-005**: 100% of admin changes and refused attempts appear in the trail with correct
  admin, target, action, time and outcome; no back-office screen or response contains
  presentation titles or content (verified by test).
- **SC-006**: It is impossible, through any sequence of admin actions, to reach a state with
  no active admin (verified by test, including two admins acting at once).

## Assumptions

- The local development sign-in from 001-auth and the local storage from 002-workspace are
  used unchanged; nothing in this feature depends on Azure or Microsoft Entra ID. When
  Microsoft sign-in arrives, role and status managed here keep working as is.
- "Active people" in a period means people with at least one successful sign-in or recorded
  activity event in that period.
- "Last seen" is the time of the person's most recent successful sign-in or recorded
  activity event, whichever is later.
- "Saved presentations" (per person) counts presentations they have now, not in Recently
  deleted. "Presentations created" (dashboard) counts new, imported and duplicated
  presentations in the period.
- Recording of AI requests and exports starts with this feature. For days before it, the
  "presentations generated" figure falls back to the saved-generation events 002 already
  records; failure figures and exports start at zero.
- The existing admin view of recent access events (001-auth FR-015) stays as it is; extending
  it is out of scope (the user asked for no further access-log work for now).
- The developer maintenance operation (001-auth FR-023) remains available as a fallback for
  when no admin can sign in.
- Out of scope: adding or pre-registering people who have not signed in yet (profiles are
  created only at first sign-in), viewing or editing other people's presentations, deleting people, exporting
  reports, analytics tracking beyond FR-014a, SharePoint (003), Microsoft sign-in, notifying people when
  they are disabled or their role changes.
