# STORY-031 — Owner invites her daughter as an admin

Evidence: `src/routes/(app)/+layout.svelte` (the `nav` array, 11 entries), `(app)/settings/+page.svelte` (Danger zone copy), `(app)/members/+page.svelte` (working invite form), `docs/01-prd.md` §7/§26/§34. Findings `code` — verified by grep: no `resolve("members")` or `/members` link exists anywhere in `src/`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | **unreachable** (0 routes) / 3 |
| Needless decisions | 0 — the user never gets a choice |
| Re-entry | n/a |
| Needless confirmations | 0 |
| Dead ends | 1 (Settings leads to placeholder copy) |
| Hesitations | 2 |

This is the one journey in the run that **cannot be completed from the UI at all**. It is not friction, it is absence: the feature is built (`/members` has a working invite form, member list and remove action) and the navigation does not point at it.

The PRD calls member management an owner capability twice (`§7 owner — manages members (add/remove admins)`, `§34 Member management (owner): add/remove admins`). The sidebar lists 11 routes and `members` is not one of them.

## Take-away Pass

**Settings card "Danger zone"** — the body is the string `Additional workspace management options coming soon.` under the title "Danger zone" and the description "Irreversible actions". Three problems in one small card:

1. It announces a *future* feature inside the surface where the *existing* one belongs.
2. Its title ("Danger zone") promises destructive actions while its body promises additions — two opposite expectations.
3. It is the only thing an owner finds when she looks for member management, so it actively misleads: the copy says the capability does not exist.

Nothing here is load-bearing. The whole card is removable and should be removed.

## The Simpler Version

1. Sidebar gains **"Members"**, owner-only (same `ownerOnly` mechanism `Settings` already uses) — 1 line in the `nav` array.
2. Optionally the Settings page links to it: "Members — invite or remove admins →".
3. The page itself gets an `<h1>Members</h1>` like every other route (it currently has no `<h1>` at all, only `<svelte:head><title>` and a Card title).

Concrete changes:
- **Add `{ route: "members", label: "Members", icon: Users, ownerOnly: true }`** to `nav` — this is the whole fix for the journey.
- **Remove the "Danger zone" placeholder card** or make it do the member management job; today it only contradicts the app.
- **Add the missing `<h1>`** so the page matches the other ten.
- **Say what the invite does**: the form invites an *existing* account by email; the copy ("Invite an admin to collaborate.") does not say the person must already have signed up.

## Clarity Issues

- The page is titled "Members" but the sidebar's role copy says "owner workspace", the Settings card says "workspace management", and the data table says "Member"/"Role" — the concept exists under one name only because it is hidden.
- `Invite admin by email` + `placeholder="admin@example.com"` implies only admins can be invited; the roles in the DB are `owner`/`admin`, and there is no way to see or change the role of an existing member.
- The invite form has no success affordance in the empty state ("No members yet") — a suspected layout issue: the empty state sits where the list goes, and the form is above it, so re-reading order matters.

Verdict: **convoluted** (unreachable; a built capability with zero navigation entry, plus a placeholder card that claims otherwise).
