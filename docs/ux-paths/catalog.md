# UX Path Catalog: Kos App

Generated: 2026-12-02
Total Stories: 42
Coverage: 15 / 15 feature areas in `discovery.md` (100%)
Evidence: source code + `e2e/*.spec.ts`. No live pass (Docker daemon down → no local Supabase, no demo seed).

Story detail lives in `docs/ux-paths/topics/{topic}.md`; this catalog is the index plus the cross-cutting view.

## Summary

| Type | Count |
|------|-------|
| Short | 30 |
| Medium | 10 |
| Long | 2 |

## Coverage Matrix

| Feature Area | Stories | Gaps |
|--------------|---------|------|
| Signup / login / signout / redirect | 001, 002, 003, 004 | password reset has no UI at all (004 is a dead-end story) |
| Create workspace | 001 | second workspace for an invited admin is reachable by URL |
| Locations | 007, 008, 012 | no bulk move, no per-row confirmation on delete |
| Buildings | 007, 009 | no "add room" from a building row |
| Rooms | 007, 009, 010, 011 | status change while occupied is undefined in the UI |
| Renters | 013, 016, 017, 018 | no merge for duplicates |
| Contracts | 013, 014, 015 | arrears at check-out not surfaced |
| Bills | 019, 023, 024 | no bill editing, manual bills have no category |
| Payments | 020, 021, 022, 030 | no void/delete/reverse |
| Expenses | 027 | no per-property breakdown in Finance |
| Dashboard | 025, 028, 029 | cards do not link to the rows they count |
| Finance | 026 | lifetime tiles ignore the window selector |
| Members | 031, 032, 036 | **route is orphaned** — no nav entry, no link from Settings |
| Settings | 033, 034, 035 | Danger zone is placeholder copy |
| List tools | 037–042 | filters/sort not persisted, only columns are |

## Story Dependency Graph

```text
STORY-001 (Create account + workspace)
├── STORY-007 (Model the property)         → needs a workspace
│   ├── STORY-009 (Add a room)
│   ├── STORY-010 (Which rooms are free)
│   ├── STORY-011 (Room under maintenance)
│   └── STORY-012 (Move rooms across locations)
├── STORY-013 (Check in a renter)          → needs a room
│   ├── STORY-014 (Extend)
│   ├── STORY-015 (Check out + deposit)
│   └── STORY-019 (Generate bills)         → needs an active contract
│       ├── STORY-020 (Record payment, FIFO) → needs unpaid bills
│       │   ├── STORY-021 (Receipt)
│       │   ├── STORY-023 (Delete a wrong bill)  → blocked once paid
│       │   └── STORY-024 (One-off bill)
│       ├── STORY-016 (Who owes money)
│       ├── STORY-025 (Month at a glance)
│       ├── STORY-026 (Year reconcile)     → needs payments + expenses
│       ├── STORY-027 (Log an expense)
│       ├── STORY-028 (Month-over-month cash flow)
│       └── STORY-029 (Contracts expiring soon)
├── STORY-031 (Invite an admin)            → needs a workspace, owner role
│   ├── STORY-032 (Remove an admin)
│   └── STORY-002 (Admin signs in)         → needs the invite
├── STORY-033 (Incoming window)            → feeds STORY-029
└── STORY-005/034/035 (Settings)
Cross-cutting: STORY-037–042 (list tools) apply to every list above.
```

## All Stories

### Onboarding & auth (`topics/onboarding-auth.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 001 | Owner creates a workspace on her first visit | long | 4 | none |
| 002 | Admin signs in and lands back on the page she wanted | short | 3 | sidebar entry |
| 003 | Owner signs out on a shared phone | short | 2 | none |
| 004 | Visitor guesses a password reset flow that does not exist | short | 3 | none — **no UI exists** |
| 005 | Owner renames her workspace | short | 3 | none |
| 006 | Owner looks for member management and cannot find it | short | 3 | `/members` by URL only |

### Property hierarchy (`topics/property-hierarchy.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 007 | Owner sets up the property from scratch | medium | 3 | none — 15 submissions today |
| 008 | Owner deletes a location that still has buildings | short | 3 | none — dead end after the error |
| 009 | Son adds a room to the right building | short | 3 | buildings "Details" (read only) |
| 010 | Owner checks which rooms are free tonight | short | 2 | dashboard occupancy (percentage only) |
| 011 | Owner puts a room under maintenance | short | 2 | Edit dialog |
| 012 | Owner reorders the hierarchy after merging two properties | medium | 2/room | none — no bulk move |

### Renters & contracts (`topics/renters-contracts.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 013 | Owner checks in a new renter and her contract | long | 4 | none — renter page first, always |
| 014 | Owner extends a contract | short | 2 | none |
| 015 | Owner checks a renter out and settles the deposit | medium | 3 | none |
| 016 | Owner finds out who still owes money | short | 2 | dashboard arrears card, bills arrears table |
| 017 | Admin fixes a typo in a phone number | short | 2 | none |
| 018 | Owner removes a renter created twice | short | 3 | none |

### Billing & payments (`topics/billing-payments.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 019 | Owner generates this month's bills | medium | 2 | none |
| 020 | Owner records a payment that clears three months | medium | 4 | bill row payment action |
| 021 | Owner hands the renter a receipt | short | 2 | none |
| 022 | Owner records a payment without a contract in mind | short | 3 | none — dialog starts from "Contract" |
| 023 | Owner deletes a bill created by mistake | short | 2 | none |
| 024 | Owner adds a one-off bill for a late fee | short | 3 | none |

### Money overview (`topics/money-overview.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 025 | Owner checks how the month is going | short | 1 | Finance page |
| 026 | Owner reconciles income against expenses for the year | medium | 2 | dashboard cash-flow card (per month) |
| 027 | Owner logs the electricity bill | short | 3 | none |
| 028 | Owner compares one month's cash flow with the previous | short | 2 | Finance history table |
| 029 | Owner finds out which contracts expire soon | short | 1 | contracts sort/filter by end date |
| 030 | Admin double-checks a figure the owner questioned | short | 2 | bills filtered by renter |

### Admin & settings (`topics/admin-settings.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 031 | Owner invites her daughter as an admin | short | 3 | none — **path is missing** |
| 032 | Owner removes an admin who left | short | 2 | none — reachable by URL only |
| 033 | Owner tunes the incoming window | short | 3 | none |
| 034 | Admin looks for a setting and is told it is coming soon | short | 1 | URL shows the owner-only message |
| 035 | Owner audits what the app considers "this month" | short | 2 | none — no explanation copy anywhere |
| 036 | Owner hides a column she does not use | short | 2 | none |

### List tools (`topics/list-tools.md`)

| ID | Title | Type | Ideal steps | Alternate paths |
|----|-------|------|-------------|-----------------|
| 037 | Owner searches for one room among twelve | short | 2 | browser find-in-page |
| 038 | Owner jumps to page 3 of overdue bills | short | 2 | none |
| 039 | Owner re-sorts bills to see the largest debt | short | 2 | column sort + toolbar sort menu |
| 040 | Admin opens a record without leaving the list | short | 2 | none |
| 041 | Admin clears every filter after a confused search | short | 1 | filter-bar clear + empty-state clear |
| 042 | Owner wants the same filters on laptop and phone | short | 2 | n/a — preference does not sync |

## Redundancy Candidates

### Duplicate paths (same goal, multiple routes)

- **See who owes money**: Renters filtered to "Has arrears" (016), Dashboard arrears card (016, 025), Bills arrears table (016). Same fact, three surfaces.
- **Monthly cash flow**: Dashboard "Cash Flow" card (028) and Finance single-month view (026). Same numbers, two pages, different labels.
- **Contracts expiring**: Dashboard card (029) and Contracts list sorted by end date (029).
- **Sort the list**: `SortMenu` in the toolbar (039) and clickable column headers both re-query the same way.
- **Clear filters**: filter-bar clear and the filtered-empty state's clear action on the same screen (041).
- **Find a payment**: Payments list filter (030) and the bill row's payment history.

### Duplicate information (same fact, multiple surfaces)

- **Occupancy**: Dashboard card (`occupied/total` + %) and the Occupancy column on Locations/Buildings/Rooms (010, 025).
- **Arrears per renter**: renters list column, renters details dialog, bills table, dashboard card (016).
- **Workspace name**: sidebar header and Settings "Workspace name" (005, 033).
- **Period/month**: Bills defaults to the current month while the row also shows "Period"; Finance window selector vs the lifetime tiles that ignore it (026).
- **Deposit**: contract create form, contract details dialog, check-out deductions (013, 015).

### Overlapping features/tools

- `FilterBar` + `ListCard` + `TablePagination` on all eight list pages (locations, buildings, rooms, renters, contracts, bills, payments, expenses): consistent, but there is no shared "list page" abstraction at the route level, so eight copies of the same wiring exist (see `src/lib/list-page.svelte.ts` for what *is* shared). Only four of the eight offer a free-text search: rooms, buildings, locations and renters.
- Bills "Generate" and Bills "Add bill" both create bills; the manual path has no category/note, so the two produce indistinguishable rows (019, 024).
- Members management (`/members`) vs Settings: Settings already owns workspace-level, owner-only concerns and shows a "coming soon" placeholder where member management would live (031, 034).

## Gaps & Recommendations

1. **`/members` is orphaned.** A whole PRD-listed owner capability is unreachable from the UI. Highest-priority gap: one sidebar entry (or a Settings card) closes it.
2. **No password reset.** A forgotten password is a dead end; the only workaround creates a second workspace.
3. **No "add renter while checking in".** The longest core flow (013) exists only because renters and contracts are separate pages, forcing a detour for a first-time renter.
4. **Damage- and mistake-recovery has no story.** Payments cannot be voided, bills cannot be edited, deletions often skip confirmation (008, 018, 023). A "fix a mistake" topic is missing from the catalog by necessity — the capability does not exist.
5. **Bulk operations missing for property setup** (007, 012): 15 form submissions to model 12 rooms.
