# Topic: Admin & settings

## STORY-031: Owner invites her daughter as an admin

**Type**: short
**Topic**: admin-settings
**Persona**: Sari, owner, wants Budi to run daily operations.
**Goal**: Invite `budi@example.com` with the `admin` role.
**Preconditions**: Signed in as owner.
**Ideal path**: 3 steps — "Members" in the sidebar, type an email, invite. Nothing else is needed, the page already exists.
**Alternate paths**: none found. `/members` is unreachable from the sidebar and from Settings.

### Steps
1. Look for a member entry in the sidebar (11 entries, none of them "Members").
2. Open "Settings" → finds "Workspace" and "Danger zone" ("Additional workspace management options coming soon.").
3. Dead end. The only way in is typing `/members`, where "Invite admin by email" (`placeholder="admin@example.com"`) works.

### Variations
- If the invite is done, the new member gets no email: they only need an existing account with that email.

### Edge Cases
- Inviting an email that has no account: the invite row exists but the person cannot sign in until they sign up with that address; the UI does not say so.

## STORY-032: Owner removes an admin who left

**Type**: short
**Topic**: admin-settings
**Persona**: Sari, the daughter moved out.
**Goal**: Remove `dewi@example.com` from the workspace.
**Preconditions**: Two members.
**Ideal path**: 2 steps — the member row has a remove action already.
**Alternate paths**: none found

### Steps
1. Go to `/members` by URL.
2. Row remove action (Trash icon) → member gone immediately, with no confirmation dialog.

### Variations
- Removing the last owner is presumably blocked by the DB; the UI copy does not mention it.

### Edge Cases
- The page has no `<h1>` and no sidebar entry, so a user who lands there by URL sees a page whose purpose depends on reading the card description.

## STORY-033: Owner tunes when contracts start counting as incoming

**Type**: short
**Topic**: admin-settings
**Persona**: Sari, wants a 45-day warning instead of 30.
**Goal**: Change "Incoming window (days)" to 45.
**Preconditions**: Owner role.
**Ideal path**: 3 steps.
**Alternate paths**: none found.

### Steps
1. "Settings" → "Workspace" card.
2. Edit "Incoming window (days)" → Save.
3. `toast.success`; the Dashboard expiring-contracts card picks it up on reload.

### Variations
- Admin role: Settings is hidden from the sidebar, and visiting the URL shows "Only the owner can change workspace settings."

### Edge Cases
- A bad value (0, negative) is guarded client-side only.

## STORY-034: Admin looks for a setting and is told it is coming soon

**Type**: short
**Topic**: admin-settings
**Persona**: Budi, admin.
**Goal**: Find how to change the workspace name or manage members.
**Preconditions**: `admin` role.
**Ideal path**: 1 step — either the setting is reachable with a clear "owner only" explanation, or it is absent entirely.
**Alternate paths**: n/a

### Steps
1. Sidebar has no "Settings" for `admin`.
2. Typing `/settings` shows "Only the owner can change workspace settings." — a clear message, so this path is honest.

### Variations
- The owner sees the same URL fully populated.

### Edge Cases
- The `Danger zone` card is visible to the owner with only placeholder copy, which reads as an unfinished feature rather than an intentional one.

## STORY-035: Owner audits what the app considers "this month"

**Type**: short
**Topic**: admin-settings
**Persona**: Sari, noticing a bill for the wrong month.
**Goal**: Understand the due-date rule and grace days.
**Preconditions**: A contract checked in mid-month.
**Ideal path**: 2 steps — the contract detail shows "Due day (from start date)" and "Grace days", which it does in the details dialog.
**Alternate paths**: none found.

### Steps
1. "Contracts" → row "Details" → read "Due day (from start date)", "Grace days", "Late fee per period".
2. Compare with the bill row's "Due date".

### Variations
- No explanation text exists anywhere in the UI for how due dates derive from the start date or when late fees apply.

### Edge Cases
- Changing a contract's start date after bills were generated is not blocked, so bills can disagree with the contract silently.

## STORY-036: Owner hides a column she does not use

**Type**: short
**Topic**: admin-settings
**Persona**: Sari, the "Location" column is always the same value.
**Goal**: Hide it on Rooms and keep it hidden.
**Preconditions**: Signed in.
**Ideal path**: 2 steps — Columns menu in the toolbar.
**Alternate paths**: none found.

### Steps
1. "Rooms" → toolbar "Columns" menu → untick "Location".
2. The preference persists per table (`storageKey` like `kos.columns.rooms`) across reloads.

### Variations
- "Name" is `locked: true` and cannot be hidden.
- Clearing browser storage silently restores every column; nothing in the UI warns or resets.

### Edge Cases
- The Columns menu exists on every list page (covered by `table-views.spec.ts`), so the muscle memory transfers.
