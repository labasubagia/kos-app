# UX Flow plan

Run: 2026-12-02
Catalog: `docs/ux-paths/catalog.md` (42 stories, 100% feature coverage)
Evidence source: **code, not screenshots.** `docs/ux-walker/run-history.json` does not exist and a live pass was not possible — the Docker daemon is down, so local Supabase + `supabase/seed-demo.mjs` could not start and there are no credentials for the deployed instance. Every finding below is therefore marked `code` (verifiable by reading the named file, e.g. a missing nav entry) or `suspected` (a visual/hierarchy judgement that needs a browser).

## Selected journeys (8)

Picked for centrality and for coverage of every major feature area: the money path appears twice (generate, pay), setup twice (onboarding, property), plus the money overview, the orphaned owner feature, and the list tools that every page depends on.

| # | Story | Title | Type | Why selected |
|---|-------|-------|------|--------------|
| 1 | STORY-001 | Owner creates a workspace on her first visit | long | first-run path, longest single flow |
| 2 | STORY-007 | Owner sets up the property from scratch | medium | highest step count in daily use |
| 3 | STORY-013 | Owner checks in a new renter and her contract | long | highest field count, most error-prone |
| 4 | STORY-019 | Owner generates this month's bills | medium | start of the money path |
| 5 | STORY-020 | Owner records a payment that clears three months | medium | end of the money path |
| 6 | STORY-026 | Owner reconciles income against expenses | medium | only read-only cross-check of the money path |
| 7 | STORY-031 | Owner invites her daughter as an admin | short | suspected broken path, cheap to verify |
| 8 | STORY-037 | Owner searches for one room among twelve | short | stands for list tools used on all 8 list pages (4 with text search) |

Deferred (covered by the catalog only): contracts extend/check-out, receipts, expenses, dashboard cards, settings, pagination/sort/columns/detail.

## Redundancy Candidates (from the catalog)

### Duplicate paths (same goal, multiple routes)

- **See who owes money**: Renters filtered to "Has arrears" (016), Dashboard arrears card (016/025), Bills arrears table (016).
- **Monthly cash flow**: Dashboard "Cash Flow" card (028) vs Finance single-month view (026).
- **Contracts expiring**: Dashboard card (029) vs Contracts list sorted by end date.
- **Sort the list**: toolbar `SortMenu` (039) vs clickable column headers.
- **Clear filters**: filter-bar clear vs the filtered-empty state's clear action (041).
- **Find a payment**: Payments list filter (030) vs the bill row's payment history.

### Duplicate information (same fact, multiple surfaces)

- **Occupancy**: Dashboard card vs the Occupancy column on Locations/Buildings/Rooms (010, 025).
- **Arrears per renter**: renters column, renters details dialog, bills table, dashboard card (016).
- **Workspace name**: sidebar header vs Settings "Workspace name" (005, 033).
- **Period/month**: Bills defaults to the current month, the row repeats "Period", Finance has a window selector that the lifetime tiles ignore (026).
- **Deposit**: check-in form, contract details, check-out deductions (013, 015).

### Overlapping features/tools

- Seven list pages repeat the same `FilterBar` + `ListCard` + `TablePagination` wiring (037–042).
- Bills "Generate" vs "Add bill" both create bills; the manual one has no category, so rows are indistinguishable (019, 024).
- Members management (`/members`) vs Settings, which owns owner-only workspace concerns and shows a "coming soon" placeholder in its place (031, 034).
