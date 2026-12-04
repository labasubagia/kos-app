# STORY-007 — Owner sets up the property from scratch

Evidence: `(app)/locations/+page.svelte`, `(app)/buildings/+page.svelte`, `(app)/rooms/+page.svelte`, `src/lib/components/app/entity-dialog.svelte`, `filter-bar.svelte`. Findings `code`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 16 form submissions + 16 page navigations / 3 |
| Needless decisions | 12 (per room: which building via combobox, when the page could be scoped to that building) |
| Re-entry | 0 |
| Needless confirmations | 0 |
| Dead ends | 0 |
| Hesitations | 2 |

Measured: to model one location with 3 buildings of 4 rooms the owner performs 1 + 3 + 12 = 16 creates. Each create is: click "Add …" → fill modal → "Save" → wait for list refresh → repeat. Nothing on screen carries the previous context forward, so the 12th room costs the same as the first.

Resolved after this measurement: #178 prefilled the parent and added "Save and add another"; #200 added a numbered **room run** (pattern + count) in the same dialog, with an in-building conflict check and a per-name partial result. The remaining friction is the initial location and building setup.

Hesitations:
1. **Which page owns which concept.** Three neighbouring sidebar entries (`Locations`, `Buildings`, `Rooms`) with no indication of their order or dependency. A new owner who starts at Rooms hits `Building *` as a required field and must go up the hierarchy first.
2. **Required `Building *` on the room dialog** — the field is a combobox whose options are empty until buildings exist, so the first visit to Rooms is a dead end that the copy does not explain.

## Take-away Pass

- **Locations page**: "Add location" is the only primary action, correct. Search, sort and the Columns menu on a table that will hold **one row** for most owners is all removable weight at this stage (keep it — but it is dead weight for the first 10 minutes).
- **Buildings page**: same. The "Location" filter dropdown with one option is useless copy.
- **Rooms page**: the row action set is Details/Edit/Delete; there is no "Add room here" affordance on a building row, which is where the intent actually starts.
- **EntityDialog** (shared): one primary "Save"/"Add" plus Cancel — correct, no duplication.

## The Simpler Version

1. First run: one card on the dashboard, "Add a location" → name only.
2. Inside a location, "Add building" → name only.
3. Inside a building, one screen that lists rooms plus a fast entry: a row of small inputs (name, rent, capacity) with "Add another", so 12 rooms is 12 rows in one dialog rather than 12 modals.

Concrete changes:
- **Add "Add room" to the building row** (and "Add building" to the location row), prefilling the parent — removes 1 decision and 1 navigation per child.
- **Bulk room entry**: allow several rooms in one dialog (or a "Save and add another" button in the room dialog that keeps building/rent/status). Turns 12 modals into 1 screen.
- **Default `Monthly rent` to the last room's rent** in the same building — 90% of rooms in one building share a price band; today every room re-types it.
- **Empty-state copy on Rooms should name the prerequisite** ("Create a building first") instead of only `Use "Add room" to create one.`

## Clarity Issues

- Room dialog labels use `*` to mark required (`Name *`, `Building *`, `Status *`, `Capacity *`) while other dialogs omit the asterisk convention entirely (Locations/Buildings/Expenses have no asterisks). Same app, two conventions.
- "Capacity" (room capacity) appears with no unit hint beyond the field name; other numeric fields say "(IDR)".
- Sidebar order implies Locations → Buildings → Rooms, which is right, but nothing in the page copy connects them.

Verdict: **convoluted** (16 steps vs 3, decision and step economy both fail; the fix is structural, not cosmetic).
