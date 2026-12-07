# Feature Specification: Sign-in and Access Control

**Feature Branch**: `001-auth`

**Created**: 2026-11-11

**Status**: Draft

**Input**: User description: "001-auth: Users must sign in to use StoryMotion. Phase: LOCAL DEVELOPMENT ONLY. Microsoft Entra ID sign-in (only members of the Capgemini tenant, access granted via an Entra group) and Azure hosting come later and must replace the local sign-in method without changing the rest of the app. For now a local development sign-in method lets a developer sign in as one of a few local test accounts (e.g. a normal user and an admin) so the rest of the product (saved presentations, admin back-office) can be built and tested; this local method must refuse to run in production. Every StoryMotion screen and every API capability (generate deck, edit slide, import PPTX/PDF, export PPTX) requires a signed-in user; signed-out visitors see a sign-in screen. Each user has a profile (display name, email, role) created on first sign-in. Roles: user and admin; admin capabilities are only available to admins and enforced by the server. Users can sign out; sessions expire after inactivity. A disabled user cannot sign in or use an existing session. Sign-in, sign-out and denied-access events are recorded for the future admin back-office and audit log. No passwords are stored by StoryMotion. Out of scope: Microsoft sign-in itself, saved presentations (002-workspace), SharePoint (003), admin UI (004)."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Only signed-in people can use StoryMotion (Priority: P1)

A person opening StoryMotion without being signed in sees a sign-in screen instead of the
product. After signing in, they land on the screen they were trying to reach and can use
every capability (create a deck from an idea, import a PowerPoint or PDF, generate and edit
slides, export to PowerPoint). Anyone who is not signed in cannot use any of those
capabilities, even by calling them directly without the screens.

**Why this priority**: This is the gate every later feature depends on (saved
presentations, SharePoint sharing, admin back-office). Without it nothing else can be
attributed to a person or protected.

**Independent Test**: Open StoryMotion signed out and confirm only the sign-in screen is
reachable; attempt each capability without signing in and confirm each is refused; sign in
as a test account and confirm each capability works.

**Acceptance Scenarios**:

1. **Given** a visitor who is not signed in, **When** they open any StoryMotion address,
   **Then** they see the sign-in screen and no deck content or product capability.
2. **Given** a visitor who is not signed in, **When** they invoke any product capability
   directly (without using the screens), **Then** the request is refused as "not signed in"
   and nothing is generated, imported or exported.
3. **Given** a visitor who opened a specific StoryMotion screen while signed out, **When**
   they sign in, **Then** they are taken to that screen.
4. **Given** a signed-in user, **When** they use any existing capability, **Then** it works
   exactly as it did before sign-in was introduced.
5. **Given** a signed-in user, **When** they look at the app, **Then** they can see who they
   are signed in as (display name) and their role.

---

### User Story 2 - Developers sign in locally as a test account (Priority: P1)

During local development, a developer picks one of a few configured local test accounts
(at least one normal user and one admin) on the sign-in screen and is signed in as that
account, with no password. This lets the team build and test features for different people
and roles before Microsoft sign-in exists. This local method is impossible to use in a
production environment.

**Why this priority**: It is the only sign-in method in this phase; without it User Story 1
cannot be used or tested.

**Independent Test**: Start StoryMotion in development, sign in as the test user and then
as the test admin and confirm each identity and role is shown; start StoryMotion configured
as production with the local method enabled and confirm it refuses to start.

**Acceptance Scenarios**:

1. **Given** StoryMotion running in development, **When** a developer opens the sign-in
   screen, **Then** they can choose among the configured local test accounts, each shown
   with its display name and role.
2. **Given** a developer chooses a test account, **When** sign-in completes, **Then** they
   are signed in as that account with its configured role.
3. **Given** StoryMotion is configured as a production environment, **When** the local
   sign-in method is enabled, **Then** StoryMotion refuses to start and states why.
4. **Given** StoryMotion is configured as production with no sign-in method available,
   **When** it starts, **Then** it refuses to start rather than running without sign-in.

---

### User Story 3 - People get a profile on first sign-in (Priority: P2)

The first time someone signs in, StoryMotion creates their profile (display name, email,
role, status, first and last sign-in time). Later sign-ins reuse the same profile and update
the last sign-in time. Each person is identified by a stable identity from the sign-in
method, so that when Microsoft sign-in replaces the local method later, the same model of
"one profile per person" still holds.

**Why this priority**: Saved presentations (002) and the admin back-office (004) need a
durable record of each person; it is less urgent than the gate itself.

**Independent Test**: Sign in as a test account for the first time and confirm a profile is
created with the expected details; sign out and in again and confirm the same profile is
reused with an updated last sign-in time.

**Acceptance Scenarios**:

1. **Given** a person who has never signed in, **When** they sign in, **Then** a profile is
   created with their display name, email, the role "user" unless configured otherwise,
   status "active", and first/last sign-in times.
2. **Given** a person with an existing profile, **When** they sign in again, **Then** the
   same profile is used, the last sign-in time is updated, and their role is unchanged.
3. **Given** the sign-in method reports a changed display name or email for the same
   person, **When** they sign in, **Then** the profile shows the new details and remains
   the same profile.

---

### User Story 4 - Admin-only capabilities are enforced (Priority: P2)

Some capabilities are reserved for admins. StoryMotion decides whether a person may use
them based on their role on the server side, so a normal user cannot reach them even by
calling them directly. In this feature, one admin-only capability is delivered so the rule
can be seen working: an admin can view the recent access events (sign-ins, sign-outs,
denied attempts).

**Why this priority**: The admin back-office (004) builds on this rule; delivering one
admin-only capability now proves enforcement before the back-office exists.

**Independent Test**: As the test user, attempt to view access events and confirm it is
refused and recorded; as the test admin, view access events and see the recent entries.

**Acceptance Scenarios**:

1. **Given** a signed-in user with role "user", **When** they invoke an admin-only
   capability, **Then** it is refused as "not allowed" and the attempt is recorded.
2. **Given** a signed-in user with role "admin", **When** they view access events, **Then**
   they see recent events with who, what, outcome and when, newest first.
3. **Given** a signed-in user with role "user", **When** they use the app, **Then** no
   admin-only control is offered to them.

---

### User Story 5 - Sign out, session expiry and disabled people (Priority: P2)

A signed-in person can sign out at any time; afterwards the browser is no longer signed in
and the sign-in screen is shown. A session that has been inactive for too long ends on its
own. A person whose profile is disabled cannot sign in, and any session they already have
stops working on their next action.

**Why this priority**: Required for a secure gate, but the product is usable for testing
without it for a short time.

**Independent Test**: Sign in, sign out, and confirm capabilities are refused; sign in,
wait past the inactivity limit (shortened for testing), and confirm the next action asks to
sign in again; disable a test profile and confirm both a new sign-in and the existing
session are refused.

**Acceptance Scenarios**:

1. **Given** a signed-in person, **When** they sign out, **Then** their session ends, the
   sign-in screen is shown, and any further capability use is refused until they sign in.
2. **Given** a session with no activity for longer than the inactivity limit, **When** the
   person acts again, **Then** they are asked to sign in again and then returned to where
   they were.
3. **Given** a person whose profile is disabled, **When** they try to sign in, **Then**
   sign-in is refused with a message that their access is disabled, and it is recorded.
4. **Given** a person who is signed in when their profile is disabled, **When** they make
   their next request, **Then** it is refused, their session ends, and it is recorded.

---

### User Story 6 - Access events are recorded (Priority: P3)

Every sign-in, sign-out, session expiry, refused sign-in and refused capability use is
recorded with who (if known), what was attempted, the outcome, and when. These records are
the starting point for the admin back-office statistics and audit log.

**Why this priority**: Needed by 004, and records cannot be recovered retroactively, but it
does not change what users can do today.

**Independent Test**: Perform each event type and confirm one matching record exists for
each, with no secret or deck content in it.

**Acceptance Scenarios**:

1. **Given** any sign-in, sign-out, expiry or refusal, **When** it happens, **Then** exactly
   one access event is recorded with person (if known), event type, capability (if any),
   outcome and time.
2. **Given** recorded access events, **When** they are reviewed, **Then** none contains
   session secrets or presentation content.

---

### Edge Cases

- A person has a deck in progress in this browser from before sign-in existed: the first
  person to sign in on that browser keeps it; it is not lost.
- Two different test accounts are used one after the other in the same browser: the second
  person does not see the first person's in-progress deck, and the first person sees theirs
  again when they sign back in.
- A session expires while a slide is being generated: the generation that was already
  running finishes and its result is kept in the browser; the next action asks to sign in.
- The session ends in another tab (sign-out): the remaining tabs ask to sign in on their
  next action instead of failing silently.
- A local test account is removed from the configuration: it is no longer offered and can no
  longer sign in; its profile and history remain.
- A person's role changes while they are signed in: the new role applies from their next
  request.
- StoryMotion cannot record an access event (e.g. storage unavailable): the action that
  required sign-in is refused rather than allowed unrecorded.
- A sign-in attempt is repeated many times in a short period: further attempts are slowed
  down or refused for a while.

## Requirements *(mandatory)*

### Functional Requirements

**Access gate**

- **FR-001**: System MUST require a signed-in person for every product screen and every
  product capability (deck generation, slide generation and editing, interview/clarifying
  questions, PowerPoint/PDF/HTML import, PowerPoint export, and any capability added later).
- **FR-002**: System MUST refuse capability requests from someone who is not signed in,
  regardless of whether they come through the screens, and MUST NOT perform any part of the
  requested work.
- **FR-003**: System MUST allow only an explicit, reviewed list of operations without
  sign-in: the sign-in screen and sign-in/sign-out steps, and a basic availability check
  that reveals no user or deck data.
- **FR-004**: System MUST return a signed-in person to the screen they originally requested.
- **FR-005**: System MUST show the signed-in person's display name and role in the app and
  offer a sign-out action.

**Sign-in methods**

- **FR-006**: System MUST support sign-in through an interchangeable sign-in method, so that
  a different method (Microsoft sign-in, restricted to the Capgemini organisation) can
  replace the local one later without changing the access rules, profiles, roles, sessions
  or recorded events defined here.
- **FR-007**: System MUST provide a local development sign-in method that offers a
  configured list of local test accounts (each with display name, email and role) and signs
  the developer in as the chosen account without a password.
- **FR-008**: System MUST ship with at least one test account with role "user" and one with
  role "admin" available by default in development.
- **FR-009**: System MUST refuse to start when configured as a production environment while
  the local development sign-in method is enabled, and MUST refuse to start in production
  when no sign-in method is configured.
- **FR-010**: System MUST NOT store passwords or password equivalents for any person.

**Profiles and roles**

- **FR-011**: System MUST create a profile on a person's first successful sign-in containing
  a stable identity from the sign-in method, display name, email, role, status, and
  first/last sign-in times.
- **FR-012**: System MUST reuse the existing profile on later sign-ins (matched on the stable
  identity, not the email), update the last sign-in time, and refresh the display name and
  email if they changed.
- **FR-013**: System MUST support exactly two roles, "user" and "admin"; new profiles get
  "user" unless the sign-in method or configuration marks the person as an admin.
- **FR-014**: System MUST decide access to admin-only capabilities on the server from the
  person's current role, and MUST refuse them to anyone without the "admin" role.
- **FR-015**: System MUST provide one admin-only capability in this feature: viewing recent
  access events (newest first), so admin enforcement can be verified.
- **FR-016**: System MUST hide admin-only controls from people without the "admin" role
  (as a convenience; FR-014 remains the actual protection).

**Sessions**

- **FR-017**: System MUST keep a person signed in across page reloads until they sign out,
  their session expires, or their profile is disabled.
- **FR-018**: System MUST end a session after a period of inactivity (default 8 hours) and
  after a maximum session length (default 7 days), both configurable.
- **FR-019**: System MUST end the session when the person signs out, and MUST make the
  session unusable from any tab or copy afterwards.
- **FR-020**: System MUST keep session credentials out of reach of page scripts and MUST
  protect state-changing requests against being triggered by other websites.
- **FR-021**: System MUST apply role or status changes to a signed-in person from their next
  request.

**Disabled people**

- **FR-022**: System MUST support a "disabled" status on profiles; a disabled person MUST be
  refused at sign-in, and any existing session MUST be refused and ended on the next request.
- **FR-023**: System MUST offer a maintenance operation available to developers (until the
  admin back-office exists) to disable and re-enable a profile and to change its role; each
  such change MUST be recorded with who made it.

**Recording**

- **FR-024**: System MUST record an access event for every sign-in, sign-out, session
  expiry, refused sign-in, refused capability use, and profile status or role change, with
  person (if known), event type, capability (if any), outcome, and time.
- **FR-025**: Recorded events MUST NOT contain session credentials, secrets, or
  presentation content.
- **FR-026**: If an access event cannot be recorded, System MUST refuse the action that
  required sign-in rather than perform it unrecorded.
- **FR-027**: System MUST limit repeated sign-in attempts from the same source within a
  short period.

**Existing work**

- **FR-028**: System MUST keep the in-progress deck that existed in a browser before sign-in
  was introduced and give it to the first person who signs in on that browser.
- **FR-029**: System MUST keep each person's in-progress deck in a browser separate from
  other people's, so a different person signing in on the same browser does not see it.

### Key Entities

- **Person (profile)**: someone allowed to use StoryMotion. Stable identity from the sign-in
  method, display name, email, role (user | admin), status (active | disabled), first
  sign-in time, last sign-in time.
- **Session**: a signed-in period for one person in one browser. Belongs to one person;
  has a start time, last activity time, and an end (sign-out, expiry, or disabled).
- **Sign-in method**: the interchangeable way people prove who they are. Local test
  accounts now; Microsoft sign-in for the Capgemini organisation later. Supplies the stable
  identity, display name, email and optionally the admin flag.
- **Local test account**: a configured development-only identity (display name, email,
  role) offered by the local sign-in method.
- **Access event**: an append-only record of a sign-in, sign-out, expiry, refusal, or
  profile change: person (if known), event type, capability (if any), outcome, time, and
  for changes who made them.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of product capabilities refuse requests from someone who is not signed
  in, verified by an automated check that covers every capability.
- **SC-002**: 100% of admin-only capabilities refuse people with the "user" role, verified
  by an automated check.
- **SC-003**: A developer can go from opening StoryMotion to being signed in as any test
  account in under 10 seconds and no more than two actions.
- **SC-004**: StoryMotion refuses to start in 100% of attempts to run it as production with
  the local sign-in method enabled.
- **SC-005**: A disabled person loses access on their very next request (zero further
  actions succeed after disabling).
- **SC-006**: 100% of sign-ins, sign-outs, expiries and refusals produce exactly one access
  event, and 0 events contain secrets or deck content.
- **SC-007**: No in-progress deck that existed before this feature is lost when sign-in is
  introduced.
- **SC-008**: All existing product capabilities still pass their existing checks when used
  by a signed-in person (no regression).
- **SC-009**: Replacing the local sign-in method with another method requires changes only
  to the sign-in method and sign-in screen, not to any other screen or capability (verified
  in the plan by keeping all access rules independent of the sign-in method).

## Assumptions

- This phase is local development only. StoryMotion runs on a developer's machine and is
  reached only from that machine; hosting and Microsoft sign-in come in a later feature.
- Default inactivity limit is 8 hours and maximum session length 7 days (one working day of
  inactivity, one working week overall); both are configurable and can be shortened for
  testing.
- Local test accounts are defined in local configuration; defaults are one "user" and one
  "admin" account with obviously fake names and emails.
- When Microsoft sign-in arrives, access to StoryMotion will be granted through membership
  in an organisation group managed outside StoryMotion; admins may be marked by that method
  or by StoryMotion configuration. This feature only needs to allow either.
- Disabling people and changing roles through a screen belongs to the admin back-office
  (004); this feature provides only a developer maintenance operation for it.
- Viewing access events beyond the minimal admin-only list (filters, statistics, export)
  belongs to the admin back-office (004).
- Saved presentations on the server belong to 002-workspace; this feature only keeps the
  existing in-browser work separate per person and never loses it.
- Recorded access events are kept indefinitely in this phase; a retention policy will be set
  with the admin back-office.
- Out of scope: Microsoft sign-in, hosting, saved presentations, SharePoint sharing, and the
  admin back-office screens.
