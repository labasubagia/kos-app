# Redundancy & Information Architecture

Cross-cutting pass over the 8 critiques in `journeys/` and the catalog's candidates. Evidence pointers name files; `suspected` marks visual claims that need a browser.

## Duplicate Paths

| Goal | Route A | Route B | Route C | Verdict |
|------|---------|---------|---------|---------|
| See who owes money | Renters + "Has arrears" filter (`renters/+page.svelte`) | Dashboard arrears card (`dashboard/+page.svelte`) | Bills arrears table (`bills/+page.svelte`, `e2e/bills.spec.ts: arrears table lists past-due bills across every period`) | **Keep all three, mark Dashboard canonical.** The dashboard answers "how bad is it", Renters answers "who", Bills answers "which bill". Different questions, same noun. Fix the naming, not the count. |
| Monthly cash flow | Dashboard "Cash Flow" card (`dashboard/+page.svelte`) | Finance chart + history (`finance/+page.svelte`) | — | **Differentiate.** Two pages, same series, no indication which is authoritative. Either drop the dashboard card or make it a summary that links to Finance. |
| Contracts expiring soon | Dashboard card | Contracts list sorted by end date | — | **Keep both, link them.** The card counts but does not link (journey STORY-029), so acting on it costs a navigation + a search. |
| Sort a list | Toolbar `SortMenu` | Clickable column headers | — | **Keep both.** The toolbar menu is an accelerator; both call the same server-side sort. Not drift. |
| Clear filters | Filter-bar clear action | Filtered-empty state's `onClear` in `ListCard` | — | **Keep both.** One is in context (empty state), one is in the toolbar. Harmless duplication of an idempotent action. |
| Find a payment | Payments list filter (renter/period) | Receipt dialog from a bill row | — | **Keep both.** Read vs act. |
| Record a payment | Payments page "Record payment" | Bill row payment action | — | **Mark one canonical.** Two entry points use different wording for the same act and neither is documented as the primary. |
| Create a bill | Bulk generation (primary, prose label + confirm preview since #190) | "Add bill" (single, outline) | — | **Keep both.** Generation is primary and previewed; the remaining gap is that manual bills carry no category, so rows stay indistinguishable (STORY-019/024). |

## Duplicate Information

| Fact | Surfaces | Recommendation |
|------|----------|----------------|
| Occupancy | Dashboard card; Occupancy column on Locations, Buildings and Rooms (`occupancy-cell.svelte`) | Keep. Column = per row, card = per workspace. This is a legitimate two-level view. |
| Arrears per renter | Renters column, renters details dialog, `renter-detail-dialog.svelte`, `contract-info-card.svelte`, bills table, dashboard card (7 files mention arrears) | **One canonical detail surface.** The renter's arrears are stated in at least four of them; pick the renter dialog and let the rest show a number only. |
| Workspace name | Sidebar header (`+layout.svelte`), Settings "Workspace name", and a "No workspace selected." error on six pages | Keep the two displays (nav + setting). The six scattered error strings are the real drift: the app is one-workspace-per-user today, so "No workspace selected." is a state the owner cannot act on. |
| Current period | Bills defaults to the current month; every row also shows "Period"; toolbars repeat it in the month filter | Keep. Filter + row is normal. |
| Deposit | Check-in form, contract details dialog, check-out deductions | **Once.** Show it in the contract detail and reference it in check-out ("deposit 900.000"); asking for it again at check-out implies it changes. |
| Balance | Finance lifetime tile "Balance", chart series, dashboard cash-flow net | **Clarify scope.** The tile ignores the window selector while sitting directly above it (STORY-026). |

## Overlapping Features

1. **`/members` vs Settings.** Settings is the owner-only workspace surface and shows a "Danger zone" card whose body says `Additional workspace management options coming soon.` — while the workspace management page (`/members`) exists, works, and is linked from nowhere. This is not overlap, it is a split feature with its navigation missing and its placeholder lying. **Merge: put Members in the sidebar, delete the placeholder card.**
2. **Generate vs Add bill.** Both create bills; only generation is period-aware, only manual creation is per-contract. **Differentiate:** generation primary, add-bill secondary, and give manual bills a category so rows are not identical.
3. **Eight list pages with identical shells.** `FilterBar` + `ListCard` + `TablePagination` + `createListPage` are shared, so this is good reuse rather than duplication — but the *route* wiring is copied eight times, and only four of the eight offer a free-text search, which is why one fix (search outside the Filter popover) has to be made per page (STORY-037).

## Hierarchy & IA

Click depth from sign-in (sidebar is 1 click for every entry):

| Destination | Depth | Importance (per catalog) | Verdict |
|-------------|-------|--------------------------|---------|
| Dashboard, Bills, Payments, Renters, Contracts | 1 | highest | correct |
| Locations, Buildings, Rooms | 1 | high during setup, low afterwards | correct, but three top-level entries for one hierarchy |
| Finance, Expenses | 1 | medium | correct |
| Settings | 1 (owner only) | low | correct |
| **Members** | **unreachable** | owner capability promised by the PRD | **wrong — 0 depth is not an option** |
| Create workspace | 0 (automatic) | once | correct |

Further IA findings:

- **11 sidebar entries for a 12-room app.** `Locations` → `Buildings` → `Rooms` is one hierarchy occupying three top-level slots; every other entry is a leaf. `suspected`: a nested group would better match how owners think ("my buildings, and the rooms inside"), but this is a judgement call, not a defect.
- **One concept, three names.** "Finance" (nav), "Cash Flow" (dashboard card), "Balance" (finance tile). The owner's concept is income minus expenses. `suspected` that this costs more than a rename, but the rename is cheap.
- **"Workspace" everywhere in user-facing copy** (sidebar footer, Settings title/field/description, six "No workspace selected." errors, create-tenant headline) while the product is a boarding-house manager and the PRD persona has never used that word. One term, one meaning — but it is the vendor's term, not the persona's.
- **`/members` has no `<h1>`** while all ten other authenticated pages do. A page reachable by URL and missing its title is the visible symptom of the orphaned route.
