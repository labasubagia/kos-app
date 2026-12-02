# STORY-037 — Owner searches for one room among twelve

Evidence: `src/lib/components/app/filter-bar.svelte`, `list-card.svelte`, `table-pagination.svelte`, `sort-menu.svelte`, `column-menu.svelte`, `src/lib/list-page.svelte.ts`, `src/lib/debounced.svelte.ts`, `e2e/table-views.spec.ts`, `e2e/pagination.spec.ts`. Findings `code`; visual claims `suspected`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 3 / 2 |
| Needless decisions | 0 |
| Re-entry | 0 |
| Needless confirmations | 0 |
| Dead ends | 0 |
| Hesitations | 1 |

The extra step is the **Filter popover**: on the four pages that have a text search, the field lives inside the popover behind a "Filter" button. The story assumes the owner knows to open it. The other four list pages (contracts, bills, payments, expenses) have no text search at all, which is a separate gap.

Reuse is genuinely good: the same `FilterBar` + `ListCard` + `TablePagination` triple, the same `createListPage` race guard and page clamp, the same Columns/Sort menus on all eight list pages (only four of which have a text search). Verified in code: filter/sort changes reset to page 1 through one shared `filterSignature` effect, and stale responses are dropped.

## Take-away Pass

Per element on a list page:

| Element | Still succeeds if removed? | Verdict |
|---------|---------------------------|---------|
| Search input | no | keep, but it should not be hidden inside the Filter popover |
| Filter dropdowns (location/building/room/status) | yes for this story | fine — progressive disclosure is correct here |
| Sort menu | yes | keep |
| Columns menu | yes | keep |
| Pager | no when rows exceed a page | keep |
| Details/Edit/Delete row actions | no | keep |
| Rows-per-page control | yes for 12 rooms | keep |

Nothing here is removable, which is the point: the list shell is the most-reused surface in the app and it is already lean. The friction is entirely in *discovery*: search is behind a disclosure, so the most common action on a 12-row table costs an extra click every time.

## The Simpler Version

1. The search field sits **always visible** in the toolbar; the filter dropdowns stay behind the disclosure.
2. Typing filters as it does today (debounced), and the result count replaces the ambiguous `{total}` ("3 of 12").

Concrete changes:
- **Promote the search field out of the Filter popover** on the 4 pages that have one (one change in `FilterBar`'s snippet contract plus the page snippets).
- **State how many rows match** in `ListCard` instead of a bare total, since a filter that hides rows currently looks like data loss.
- **Persist sort state per table** the way columns already persist (`storageKey` exists for columns only). Minor, but it is the same preference mechanism half-done.

## Clarity Issues

- Column preferences persist per browser (`localStorage`, `kos.columns.<page>`), not per account, so the same owner sees different tables on phone and laptop (STORY-042).
- "Search…" placeholders differ per page in noun but not in behaviour: `Search rooms...`, `Search renters...`, `Search locations...`, `Search buildings...`, `Search notes...` (that last one filters notes, not rows — a different thing wearing the same label; renamed to "Notes contain" in #182).
- Two clear-filters affordances appear on the same screen when a filter empties the list (filter bar + empty state).

Verdict: **acceptable** (3 vs 2 steps; one discoverability fix would make it minimal, and the shared list shell is otherwise exemplary).
