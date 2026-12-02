# UX Flow Critique — Kos App

Run: 2026-12-02

## Run Summary

| Metric | Value |
|--------|-------|
| Journeys critiqued | 8 |
| Evidence source | code (`docs/ux-paths/catalog.md` + source + `e2e/*.spec.ts`); no live pass — Docker daemon down, so local Supabase and the demo seed could not start and no deployed-instance credentials were available |
| Verdicts | 0 minimal, 4 acceptable, 4 convoluted |
| Redundancy findings | 8 duplicate paths, 6 duplicate information, 3 overlapping features, 5 IA issues |

Because there were no screenshots, every finding is tagged `code` (verifiable by reading the named file — e.g. a nav entry that does not exist) or `suspected` (visual weight or hierarchy, needs a browser). No finding in this report depends on a screenshot.

## Friction Scorecard

| Journey | Steps (actual/ideal) | Needless decisions | Re-entry | Dead ends | Verdict |
|---------|----------------------|--------------------|----------|-----------|---------|
| STORY-001 Create workspace | 6 / 4 | 1 | 1 | 1 | convoluted |
| STORY-007 Set up property | 16 / 3 | 12 | 0 | 0 | convoluted |
| STORY-013 Check in renter | 5–6 / 4 | 3 | 2 | 1 | convoluted |
| STORY-019 Generate bills | 2 / 2 | 1 | 0 | 1 | acceptable |
| STORY-020 Record FIFO payment | 5 / 4 | 2 | 1 | 1 | acceptable |
| STORY-026 Reconcile year | 2 / 2 | 1 | 0 | 1 | acceptable |
| STORY-031 Invite an admin | ∞ / 3 | — | — | 1 | convoluted |
| STORY-037 Search a room | 3 / 2 | 0 | 0 | 0 | acceptable |

## Redundancy Map

| Finding | Type | Recommendation |
|---------|------|----------------|
| `/members` built but linked from nowhere, while Settings shows "…coming soon" | Overlapping feature, split | Add the sidebar entry, delete the placeholder card |
| "Generate {month}" vs "Add bill" both create indistinguishable bills | Overlapping feature | Generation primary, manual secondary with a category |
| Arrears stated on 4+ surfaces for one renter | Duplicate information | Keep the renter dialog as canonical |
| Dashboard cash-flow card vs Finance chart (same series, different names) | Duplicate path | Drop one or link them |
| Finance / Cash Flow / Balance — three names, one concept | Naming drift | Pick one |
| "Workspace" in sidebar, Settings, create-tenant, and six error strings | Naming drift | "Boarding house" in user copy |
| Expiring-contracts card does not link to the contracts it counts | Duplicate information + dead end | Link the card |
| Search sits inside the Filter popover on the 4 pages that have one (rooms, buildings, locations, renters) | Discoverability (not redundancy) | Promote search out of the popover |

## Simplification Proposals (ranked)

### 1. Give Members a home and delete the "Danger zone" placeholder
- **Now**: `/members` has a working invite form, member list and remove action, but no sidebar entry and no link anywhere in `src/`; Settings shows a card titled "Danger zone", described as "Irreversible actions", whose body reads `Additional workspace management options coming soon.` (`(app)/settings/+page.svelte`, `(app)/+layout.svelte` `nav` array).
- **Proposed**: one owner-only sidebar entry `{ route: "members", label: "Members", icon: Users, ownerOnly: true }`, an `<h1>Members</h1>` on the page, and the placeholder card removed (or pointed at Members).
- **Saves**: an entire PRD capability (owner adds/removes admins) from being unreachable; removes one misleading card.
- **Effort**: S
- **Evidence**: `journeys/STORY-031.md`; `docs/01-prd.md` §7, §34.

### 2. Create the renter inside the check-in dialog
- **Now**: renters and contracts live on separate pages; checking in a new person is 5–6 steps with a page round trip, and the renter is picked by name in a combobox after being created elsewhere.
- **Proposed**: renter combobox with an "Add new renter…" option that creates the record inline; check-in becomes 4 steps for a first-time renter.
- **Saves**: 2 steps + 1 navigation on the most field-heavy core flow; removes the "which page first?" hesitation.
- **Effort**: M
- **Evidence**: `journeys/STORY-013.md`, `journeys/STORY-007.md`.

### 3. Bulk room entry and child actions on parent rows
- **Now**: 1 location + 3 buildings + 12 rooms = 16 form submissions and 16 navigations, each room costing the same as the first; no "Add room" on a building row, no "Add building" on a location row.
- **Proposed**: parent-row actions that prefill the parent, plus a room dialog with "Save and add another" (keeping building/rent/status) or a multi-row room entry.
- **Saves**: 11 of 12 navigations and most of the typing during setup; also fixes the 12× "which building?" decision.
- **Effort**: M
- **Evidence**: `journeys/STORY-007.md`.

### 4. Move contract policy to workspace defaults and show the derived due day
- **Now**: every check-in asks for "Monthly rent (IDR)", "Deposit (IDR)", "Grace days" and "Late fee (IDR)"; three of those are workspace policy, the rent is already on the room, and the due day the owner actually cares about is never shown while she picks the start date.
- **Proposed**: grace days + late fee become Settings defaults, rent prefills from the room and collapses behind "change", and the dialog displays the derived schedule ("first bill due 2027-01-01").
- **Saves**: 3 inputs and 1 decision per contract; makes the most consequential derived value visible at decision time.
- **Effort**: M
- **Evidence**: `journeys/STORY-013.md`, `journeys/STORY-019.md`.

### 5. Lead payments with the renter and prefill the outstanding amount
- **Now**: the record-payment dialog starts with "Contract", offers an equal choice between "Oldest first (FIFO)" and a period, and leaves the owner to add up the outstanding total herself.
- **Proposed**: pick the renter (contract shown inline, with dates when there are two), amount defaulted to the outstanding total, allocation defaulted to oldest-first behind a disclosure, "Print receipt" offered after saving.
- **Saves**: 1 decision, 1 mental arithmetic step, 1 blocked-recognition point; closes the toast dead end.
- **Effort**: S
- **Evidence**: `journeys/STORY-020.md`.

### 6. Merge workspace creation into signup and drop the "workspace" word from first-run copy
- **Now**: `/` shows "Redirecting…" then a login form; signup and create-tenant are two screens; the first-run vocabulary is SaaS ("workspace") rather than domain ("boarding house"); the empty dashboard offers no next action.
- **Proposed**: one "Start" screen (email, password, boarding-house name) behind a single Edge Function, signup as the signed-out landing page, and one primary action on the empty dashboard.
- **Saves**: 2 steps and 1 screen for every new owner; removes 3 hesitations on the first screen they ever see.
- **Effort**: M
- **Evidence**: `journeys/STORY-001.md`.

### 7. Promote search out of the collapsed filter bar
- **Now**: where a page has a text search (rooms, buildings, locations, renters), the field lives inside the Filter popover, so the most common action on a short list costs an extra click every time. The other four list pages (contracts, bills, payments, expenses) have no text search at all.
- **Proposed**: always-visible search in the toolbar, filter dropdowns stay in the popover, and `ListCard` states how many rows match.
- **Saves**: 1 step on every search across the 4 pages that have one; removes the "where did my rows go" ambiguity of a bare total.
- **Effort**: S
- **Evidence**: `journeys/STORY-037.md`.

### 8. Format periods in prose and preview a bulk generation
- **Now**: at audit time the primary Bills action read `Generate 2026-12` (ISO leak) and created up to 12 money-bearing rows on one unguarded click, with the toast as the only confirmation. **Done in #190**: prose label, confirm preview with count + total, and the outcome stated on the page.
- **Proposed**: "Generate December 2026 bills" with a one-line preview ("12 contracts · total 10.800.000") before it runs, and a result line above the table instead of a bare toast.
- **Saves**: 1 decode step, and a class of "wrong month / wrong count" mistakes that currently surface only in arrears.
- **Effort**: S
- **Evidence**: `journeys/STORY-019.md`.

## Already Minimal

- **List shell reuse** (`FilterBar` + `ListCard` + `TablePagination` + `createListPage`): one implementation, race-guarded, page-clamped, column preferences persisted per table. The catalog's 6 list-tool stories all pass except the search-discoverability point. Do not redesign this.
- **Details/view affordance**: every list exposes "Details" with a consistent `RecordDetail` dialog that includes IDs and full-width values. No change needed.
- **Empty states**: distinct copy for empty vs filtered-empty, with a clear action in both. Above average; keep.
- **Owner-only gating**: Settings is hidden for admins *and* the URL explains why. Consistent; reuse for Members.
- **Destructive-action feedback**: `Deleting…`/`Saving…`/`Generating…` busy labels on every primary button; the FK-blocked location delete has a human-readable message instead of a raw code.
- **Auth round-trip**: `?redirect=` restores the exact URL including query and hash. Well done; do not touch.
