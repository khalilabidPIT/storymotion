# Feature Specification: Saved Presentations Workspace

**Feature Branch**: `002-workspace`

**Created**: 2026-11-11

**Status**: Draft

**Input**: User description: "002-workspace: Save each signed-in person's work on the server so they can resume or reopen old presentations from any browser. A \"My presentations\" home lists the person's decks (title, last edited, thumbnail if available) with open, rename, duplicate and delete. Work is saved automatically while editing (no lost work, Constitution V), including the deck's pictures/assets, and the deck the person was working on before this feature (stored in their browser) is imported into their account the first time. Each deck keeps a version history so the person can view and restore an earlier version. Decks are private to their owner (no sharing yet; SharePoint export is 003, admin back-office is 004). Storage goes behind the existing storage interface (SQLite locally now, Azure later). Access logging is not needed for this feature."

## Context

Today a signed-in person has exactly one working deck, kept only in the browser they used
(001-auth scoped it per person). Starting a new deck overwrites it, switching browser or
clearing site data loses it, and there is no way to go back to an earlier state. This feature
gives each person a private, server-kept collection of presentations.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - My work is kept and I can resume it (Priority: P1)

Dana generates or imports a deck and edits it. She never presses "save". She closes the
browser, comes back the next day (or opens StoryMotion in another browser), signs in, and
continues exactly where she left off, pictures included.

**Why this priority**: this is the core promise ("user work is never lost") and the
foundation every other story builds on. On its own it already removes the biggest risk of
today's browser-only storage.

**Independent Test**: sign in, create a deck, edit a slide, add a picture; sign in from a
second browser profile; the deck opens with the edit and the picture.

**Acceptance Scenarios**:

1. **Given** Dana is signed in, **When** a deck is generated, imported or created, **Then** it is stored in her account without any explicit save action.
2. **Given** Dana edits a deck, **When** she stops editing for a few seconds, **Then** the change is stored and the editor shows a "Saved" status.
3. **Given** Dana's deck is stored, **When** she signs in from another browser, **Then** she can open it with all slides, text, theme and pictures identical.
4. **Given** the server cannot be reached while Dana edits, **When** she keeps editing, **Then** her changes are kept in the browser, the status shows "Not saved — retrying", and they are stored automatically once the server is reachable again.
5. **Given** Dana closes the tab right after an edit, **When** she reopens StoryMotion, **Then** that edit is present (stored before leaving, or recovered from the browser and then stored).

---

### User Story 2 - "My presentations" lists all my decks (Priority: P1)

Dana's dashboard shows her presentations, most recently edited first, each with its title,
when it was last edited and a thumbnail of its first slide when available. She can open any
of them, and starting a new deck adds to the list instead of replacing her current work.

**Why this priority**: without a list, a person can still only have one deck; "reopen old
presentations" is part of the original request.

**Independent Test**: create three decks; the home lists three entries in last-edited order;
opening each one shows the right deck; creating a fourth leaves the other three intact.

**Acceptance Scenarios**:

1. **Given** Dana has several decks, **When** she opens her dashboard, **Then** she sees each deck's title, last-edited time and thumbnail (or a placeholder), newest first.
2. **Given** Dana is editing deck A, **When** she starts a new deck, **Then** deck A remains in her list unchanged.
3. **Given** Dana has no decks, **When** she opens her dashboard, **Then** she sees an empty state that invites her to start from an idea or import a file.
4. **Given** Dana has more than a screenful of decks, **When** she types in a search box, **Then** the list narrows to decks whose title contains the text.

---

### User Story 3 - My decks are private (Priority: P1)

Alex and Dana each see only their own presentations. Nobody can open, change, list or
delete another person's deck, even by guessing its address.

**Why this priority**: company presentations are confidential; storing them on a shared
server without strict ownership would be a regression from browser-only storage.

**Independent Test**: Dana creates a deck; Alex (even as admin) cannot see it in his list and
every attempt to read, change, rename, duplicate, delete or restore it by its identifier is
refused as "not found".

**Acceptance Scenarios**:

1. **Given** Dana owns a deck, **When** Alex lists his presentations, **Then** Dana's deck is not included.
2. **Given** Alex knows the identifier of Dana's deck, **When** he tries any action on it, **Then** it is refused exactly as if the deck did not exist.
3. **Given** Dana is signed out, **When** any presentation action is attempted, **Then** it is refused with "not signed in".

---

### User Story 4 - Rename, duplicate and delete (Priority: P2)

From the list (and from inside the editor for rename), Dana can rename a deck, duplicate it
to start a variant, and delete decks she no longer needs. Deleting asks for confirmation and
can be undone from a "Recently deleted" view for 30 days.

**Why this priority**: needed to keep a growing list usable, but the product works without it.

**Independent Test**: rename a deck and see the new title in the list and editor; duplicate
it and edit the copy without affecting the original; delete it, confirm, restore it from
Recently deleted.

**Acceptance Scenarios**:

1. **Given** a deck, **When** Dana renames it, **Then** the new title shows in the list and in the editor, and an empty title is refused.
2. **Given** a deck, **When** Dana duplicates it, **Then** a new deck "<title> (copy)" appears with the same slides and pictures, and editing either one does not change the other.
3. **Given** a deck, **When** Dana deletes it, **Then** she is asked to confirm, and after confirming it leaves the list and appears in Recently deleted.
4. **Given** a deck in Recently deleted, **When** Dana restores it, **Then** it returns to her list with its content and version history.
5. **Given** a deck deleted more than 30 days ago, **Then** it and its pictures and versions are permanently removed.

---

### User Story 5 - Version history and restore (Priority: P2)

Dana regenerates a deck with AI and prefers the previous result. She opens the deck's
history, previews earlier versions and restores one. Restoring does not erase the newer
work: it becomes a new current version, and the replaced state stays in the history.

**Why this priority**: protects against destructive AI regenerations and editing mistakes;
valuable but builds on stories 1–2.

**Independent Test**: create a deck, regenerate it, open history, preview the earlier
version, restore it; the deck shows the earlier content and the regenerated content is
still in the history.

**Acceptance Scenarios**:

1. **Given** a deck, **When** it is created, imported, regenerated by AI, or restored, **Then** a version is recorded with the time and what caused it.
2. **Given** a deck that is being edited by hand, **When** editing continues, **Then** at most one editing version is recorded per 10 minutes of saving, plus one when the person leaves the deck, so the history stays readable.
3. **Given** a deck's history, **When** Dana opens it, **Then** she sees versions newest first with time, cause and slide count, and can preview any of them without changing the current deck.
4. **Given** an earlier version, **When** Dana restores it, **Then** the deck's current content becomes that version and a new history entry "Restored from <time>" is added; nothing is removed from the history.
5. **Given** a deck has many versions, **Then** at least the 50 most recent versions are kept; older ones may be pruned automatically, but versions from the last 30 days are never pruned.

---

### User Story 6 - My existing browser deck is carried over (Priority: P2)

Before this feature, Dana's working deck lived only in her browser. The first time she signs
in after the update, that deck is added to her presentations automatically, pictures
included, and she is told it was imported.

**Why this priority**: required by "user work is never lost" during the transition; only
matters once per person and browser.

**Independent Test**: with a deck present in browser storage for Dana, upgrade, sign in; the
deck appears in her list with its pictures, a notice says it was imported, and signing in
again does not import it a second time.

**Acceptance Scenarios**:

1. **Given** Dana's browser holds a working deck that is not yet in her account, **When** she signs in, **Then** it is added to her presentations with its pictures and she sees a one-time notice.
2. **Given** the deck was imported, **When** Dana signs in again on that browser, **Then** no duplicate is created.
3. **Given** the import cannot complete (server unreachable), **Then** the browser copy is kept and the import is retried at the next opportunity; the browser copy is removed only after the server confirms it is stored.
4. **Given** Dana uses a browser that holds Alex's working deck, **Then** it is never imported into Dana's account.

### Edge Cases

- **Two tabs or two browsers edit the same deck**: a save based on an out-of-date state must not silently overwrite newer content. The later save is refused; the person is told the deck changed elsewhere and can reload the latest or keep their version as a copy. No content is lost either way.
- **Session expires while editing**: unsaved changes stay in the browser under the sign-in overlay (001-auth) and are stored after signing in again as the same person; if a different person signs in, they are not stored into that person's account.
- **Very large deck or picture**: a deck or a single picture above the size limit is refused with a clear message saying what is too large; the rest of the deck is kept.
- **Deleted while open elsewhere**: if a deck is deleted in one tab while open in another, saving in the other tab tells the person the deck was deleted and offers to restore it.
- **Disabled person**: a disabled person's decks are kept untouched; they simply cannot reach them (001-auth).
- **Failed or unwanted AI generation**: a regeneration fills the deck as slides arrive; the content from before the regeneration is always kept as a version and can be restored in one action.
- **Thumbnail cannot be produced**: the list shows a placeholder; this never blocks saving.
- **Exports (PPTX/PDF/HTML)** keep working on the currently open deck exactly as today.

## Requirements *(mandatory)*

### Functional Requirements

**Saving**

- **FR-001**: The system MUST store each deck a signed-in person creates, generates or imports in that person's account, without an explicit save action.
- **FR-002**: The system MUST store edits automatically within 5 seconds of the person pausing, and before the page is left when the browser allows it.
- **FR-003**: The editor MUST show the save status at all times: saving, saved (with time), or not saved with automatic retry.
- **FR-004**: When storing fails, the system MUST keep unsaved changes in the browser and retry automatically until they are stored; unsaved changes MUST survive a reload of the page.
- **FR-005**: A deck's pictures and other embedded assets MUST be stored with the deck, so the deck opens complete from any browser.
- **FR-006**: The system MUST refuse a save that is based on an out-of-date version of the deck and let the person reload the latest content or keep theirs as a new deck.
- **FR-007**: The system MUST enforce size limits (per deck and per picture) with a message naming what is too large.

**Listing and managing**

- **FR-008**: The person's dashboard (separate from the landing page) MUST list the signed-in person's decks with title, last-edited time and first-slide thumbnail or placeholder, most recently edited first.
- **FR-009**: The list MUST be searchable by title.
- **FR-010**: Starting a new deck MUST create a new entry and MUST NOT replace or alter any existing deck.
- **FR-011**: A person MUST be able to open, rename, duplicate and delete each of their decks; renaming MUST reject empty titles.
- **FR-012**: A duplicate MUST be fully independent of its original (content, pictures and future edits), and starts with its own history.
- **FR-013**: Deleting MUST ask for confirmation and move the deck to "Recently deleted", from which it can be restored for 30 days; after that the deck, its pictures and its versions MUST be removed permanently.

**Version history**

- **FR-014**: The system MUST record a version when a deck is created, imported, regenerated by AI or restored, and during hand editing at most once per 10 minutes plus when the person leaves the deck; and before a regeneration or a restore replaces the content.
- **FR-015**: Each version MUST show its time, its cause (created, imported, AI generation, edits, before restore, restored) and its slide count.
- **FR-016**: A person MUST be able to preview any version without changing the current deck.
- **FR-017**: Restoring a version MUST make it the current content and add a new version; restoring MUST NOT delete any version.
- **FR-018**: The system MUST keep at least the 50 most recent versions of each deck and every version from the last 30 days; older versions beyond that MAY be pruned.

**Ownership and privacy**

- **FR-019**: Every deck MUST belong to exactly one person; only that person can list, open, change, duplicate, delete, restore or see the history of it.
- **FR-020**: An attempt to act on a deck the person does not own MUST be refused in the same way as for a deck that does not exist, for every role including admin.
- **FR-021**: All presentation actions MUST require a signed-in, active person (001-auth).

**Carry-over from the browser**

- **FR-022**: On sign-in, a working deck held in that person's browser storage and not yet in their account MUST be added to their presentations with its pictures, once, and the person MUST be told.
- **FR-023**: The browser copy MUST be removed only after the server confirms it is stored; a browser deck belonging to a different person MUST never be imported.

**Boundaries**

- **FR-024**: Decks, pictures and versions MUST be stored through the existing storage boundary so that a hosted storage service can replace local storage by configuration only (Constitution II).
- **FR-025**: Changes to stored data formats MUST ship with a tested migration that preserves existing data (Constitution V).
- **FR-026**: Server logs about presentations MUST NOT contain deck content or picture data.
- **FR-027**: The system MUST record a usage event (who, which deck, what, when; never content) for each deck creation, import, completed AI generation, deletion, restore from Recently deleted, version restore and purge, for later statistics (004). Failing to record one MUST NOT fail or undo the person's action, and nothing about it is shown in this feature.

### Key Entities

- **Presentation (deck)**: a person's presentation. Owner, title, current content, created and last-edited times, a revision marker used to detect out-of-date saves, deletion time when in Recently deleted, and a thumbnail.
- **Asset**: a picture or other embedded file used by a deck. Belongs to one deck (a duplicate gets its own); identified so the same picture is not stored twice within a deck.
- **Version**: a past state of a deck's content. Deck, time, cause, slide count, and the content needed to preview and restore it (including references to the assets it used).
- **Person**: the signed-in user from 001-auth; owns presentations.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In testing, 100% of edits made before a page reload, browser close, session expiry or temporary server outage are present the next time the person opens the deck.
- **SC-002**: A deck opened in a second browser is identical to the first (every slide, text, theme and picture) in 100% of test decks, including decks with 20+ pictures.
- **SC-003**: The saved status shows "Saved" within 5 seconds of the person pausing, in 95% of saves on a normal connection.
- **SC-004**: "My presentations" with 100 decks appears in under 2 seconds and search narrows it as the person types.
- **SC-005**: Opening a deck from the list shows it in under 3 seconds for a 30-slide deck with pictures.
- **SC-006**: 0 successful reads or changes of another person's deck across the authorization test suite, for both roles.
- **SC-007**: Restoring any earlier version takes at most 3 actions from the editor and never removes a version.
- **SC-008**: A person who had a deck in their browser before the update finds it in their list after their first sign-in, in 100% of migration tests, with no duplicates on later sign-ins.

## Assumptions

- **Scope**: decks are private; sharing with colleagues, SharePoint export (003) and admin views of people's decks (004) are out of scope. Admins have no extra access to decks in this feature.
- **Logging**: per the request, no access-log entries are added for presentation actions and nothing is shown to anyone. To satisfy Constitution Principle VI, significant deck actions (create, import, AI generation, delete, restore, version restore, purge) are recorded silently as usage events (no content) that the admin back-office (004) will aggregate. Recording them never blocks or fails the person's action.
- **Version timing**: the 10-minute editing interval, 50-version / 30-day retention and 30-day Recently deleted period are reasonable defaults, adjustable by configuration.
- **Size limits**: defaults of 25 MB per picture, 200 MB per deck including pictures, and 200 slides per deck; adjustable by configuration.
- **Conflicts**: two places editing the same deck is rare; detecting and refusing out-of-date saves (with "keep as copy") is sufficient — no real-time co-editing.
- **Offline**: StoryMotion still needs the server to generate with AI; only editing and saving tolerate a temporary outage.
- **Brief**: the last interview brief stays in the browser as today; only decks move to the server.
- **Storage now**: local storage on the developer machine (database plus files) via the existing storage boundary; hosted storage comes with Azure hosting later.
- **Thumbnails**: produced from the first slide when practical; a placeholder is acceptable.
- Depends on **001-auth** (signed-in person, roles, per-person browser storage).
