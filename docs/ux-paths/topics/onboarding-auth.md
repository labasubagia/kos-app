# Topic: Onboarding & auth

## STORY-001: Owner creates a workspace on her first visit

**Type**: long
**Topic**: onboarding-auth
**Persona**: Sari, 41, owns a 12-room boarding house in Bandung and has never used the app.
**Goal**: Get from a landing URL to a working workspace she can put rooms into.
**Preconditions**: Signed out. Email `sari@example.com` not registered.
**Ideal path**: 4 steps — one form that creates the account and the workspace in one submit would remove the middle screen entirely. The current split exists because the account and the tenant are separate tables.
**Alternate paths**: none found

### Steps
1. Open the app root `/` → "Redirecting…" flash, then `requireAuth` sends her to `/login`.
2. On `/login`, realise she has no account, find no "Create account" link **in the page copy** (the link exists below the form as "Create account") → go to `/signup`.
3. Fill Email + Password, press "Create account" → account created, redirected onward.
4. Land on `/create-tenant` "Create your workspace" with one field, "Workspace name", placeholder `e.g. Pondok Sejahtera`.
5. Press "Create workspace" → tenant + owner membership created, redirected to `/dashboard`.
6. Dashboard is empty (no locations, rooms, renters) → she has no next step on the page; the sidebar is her only guidance.

### Variations
- Password too short: the signup form reports the Supabase error inline; the field keeps its value.
- Email already registered: signup shows the auth error and she must navigate back to `/login` herself.
- Returns later with a live session: root `/` goes straight to `/dashboard`.

### Edge Cases
- Signed in but with no membership (invited admin before accepting?): `/create-tenant` is the fallback, so an admin without a membership would create a second workspace instead of joining.
- Deep link to `/bills?period=2026-01` while signed out: `requireAuth` round-trips through `/login` and lands back on that exact URL.

## STORY-002: Admin signs in and lands back on the page she wanted

**Type**: short
**Topic**: onboarding-auth
**Persona**: Budi, 19, Sari's son; daily operator with the `admin` role.
**Goal**: Open the Bills page for the current month.
**Preconditions**: Membership with role `admin` exists; he is signed out.
**Ideal path**: 3 steps — the app already knows where he was going; the login screen is the only friction and cannot be removed.
**Alternate paths**: The sidebar "Bills" entry does the same thing once signed in.

### Steps
1. Opens `/bills?period=2026-12` from a bookmark → redirected to `/login?redirect=…`.
2. Fills Email + Password, presses "Sign in".
3. Lands back on `/bills?period=2026-12` with the period filter still applied.

### Variations
- Wrong password: `toast.error` from Supabase, form stays filled.
- As `admin`, the sidebar shows 10 entries and no "Settings".

### Edge Cases
- Session expires mid-session: the next page load re-runs `requireAuth` and returns to the same URL.

## STORY-003: Owner signs out on a shared phone

**Type**: short
**Topic**: onboarding-auth
**Persona**: Sari, lending her phone to the housekeeper.
**Goal**: Leave the app so nobody can open bills and payments.
**Preconditions**: Signed in as owner, on `/payments`.
**Ideal path**: 2 steps — "Sign out" is a single control in the sidebar footer; no confirmation is needed because nothing is lost.
**Alternate paths**: none found

### Steps
1. Press "Sign out" in the sidebar footer.
2. Session cleared; app returns to `/login`.

### Variations
- On mobile: open the hamburger drawer first (2 extra steps), because "Sign out" lives at the bottom of the drawer.

### Edge Cases
- Browser back after sign-out: `requireAuth` re-checks and redirects to `/login`.

## STORY-004: Visitor guesses a password reset flow that does not exist

**Type**: short
**Topic**: onboarding-auth
**Persona**: Sari, forgotten password.
**Goal**: Get back into her workspace.
**Preconditions**: Signed out, registered email.
**Ideal path**: 3 steps — request reset → open email link → set new password. There is no UI for step 1 today.
**Alternate paths**: none found

### Steps
1. Open `/login` and look for "Forgot password" → no such control exists anywhere in the app.
2. Dead end: she has to ask the owner/support, or sign up with a new email and create a second workspace.

### Variations
- none found

### Edge Cases
- A second workspace created this way splits her data across two tenants with no way to merge.

## STORY-005: Owner renames her workspace after a legal name change

**Type**: short
**Topic**: onboarding-auth
**Persona**: Sari, owner.
**Goal**: Change "Pondok Sejahtera" to the new name.
**Preconditions**: Signed in as owner with at least one location.
**Ideal path**: 3 steps — the sidebar already shows the workspace name, so Settings is the right home for it.
**Alternate paths**: none found

### Steps
1. Open "Settings" from the sidebar.
2. Edit the "Workspace name" field, press Save.
3. `toast.success`; the sidebar header on the next render shows the new name.

### Variations
- Signed in as `admin`: Settings is absent from the sidebar; typing `/settings` shows "Only the owner can change workspace settings."

### Edge Cases
- Empty name: client-side guardrail blocks the submit.

## STORY-006: Owner looks for member management and cannot find it

**Type**: short
**Topic**: onboarding-auth
**Persona**: Sari, wants to add her daughter as an admin.
**Goal**: Invite `dewi@example.com` as an admin.
**Preconditions**: Signed in as owner.
**Ideal path**: 3 steps — "Members" in the sidebar (it is a PRD-listed owner capability) → "Invite admin by email" → done.
**Alternate paths**: none found. `/members` exists and works, but nothing in `src/` links to it.

### Steps
1. Open "Settings" looking for member management → sees "Workspace" (name, incoming window) and a "Danger zone" card reading "Additional workspace management options coming soon.".
2. Dead end: no member list, no invite, and the copy implies the feature does not exist yet.
3. The feature is actually built at `/members` and works, but it is not in the sidebar and not linked from Settings.

### Variations
- If she guesses the URL, the `/members` page works fully: invite, list, remove.

### Edge Cases
- Admin role: `/members` renders with `isOwner === false`, so the invite form is hidden; the page has no `<h1>`, so it looks like a fragment of another screen.
