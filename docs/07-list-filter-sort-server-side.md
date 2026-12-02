# Assessment — Filter menu & Sort menu on the server side

Scope: the shared list controls (`FilterCombobox` inside each page's filter
`Popover`, and `SortMenu`) and the question *should filtering and sorting run in
Postgres/PostgREST instead of in the browser?*

> **Status: implemented.** Server-side filtering, sorting and paging landed for
> all eight list pages together with `supabase/migrations/20260101000015_list_views.sql`,
> `src/lib/list-query.ts` and `src/lib/components/ui/table-pagination.svelte`.
> Every paged list (including the bills arrears table and the finance ledger)
> offers 5 / 10 / 20 / 50 / 100 rows per page and starts at 10. Every scroll
> container (page shell, sidebar, tables, dialogs, popovers) uses the same thin,
> square, low-contrast scrollbar from `src/app.css`, so one page never shows the
> in-app scrollbar next to a native OS one.
> The section 5 verdict below is kept as the reasoning that led there; the gaps it
> lists (aggregate sorts, mixed-nest ordering, null ordering) are what the views
> solve.

## 1. What exists today

Eight list pages (`locations`, `buildings`, `rooms`, `renters`, `contracts`,
`bills`, `payments`, `expenses`) follow the same shape:

- **One full fetch** in `src/lib/db.ts` (`listRoomsDetailed`, `listBillsForMonth`,
  `listPayments(period)`, …), with `.order()` defaults and no `.limit()` /
  `.range()` / count.
- **Filter in memory**: `$derived` predicate over the fetched array; controls are
  `FilterCombobox` (single-choice, searchable) + a name `Input`; active-filter
  `Badge`; "Clear all filters"; an `$effect` that clears a child filter when the
  parent changes.
- **Sort in memory**: `SortMenu` edits `SortState[]` (priority list, asc/desc,
  move up/down) and `makeComparator` applies it via `toSorted()`.
- **Server-side today** is only *scoping*: `period` for bills/payments/expenses,
  `status = 'available'` for check-in, and default `ORDER BY` in the queries.
  Sorting by a header click does not exist — the menus are the only path.

So "server side" here means PostgREST query parameters (`.eq`, `.ilike`,
`.order`, `.range`) plus, where expressions are involved, a view or RPC. There is
no app server (`adapter-static`); Postgres is the only server.

## 2. Capability matrix per page

Legend: **A** = plain column, expressible directly; **B** = embedded column,
expressible with `order(..., { referencedTable })` or `!inner` + dotted filter;
**C** = needs a view/RPC (aggregate, expression, or multi-nest ordering).

| Page | Filter keys | Sort keys | Class |
|---|---|---|---|
| locations | name | name | A |
| buildings | name, location | location, name | A / B |
| rooms | name, location, building | location, building, name, rent, status, type, capacity | A / B |
| renters | name, email, nik, notes | name, phone, email, nik | A (notes/name search = `ilike`) |
| contracts | renter, location, building, room | renter, location, building, room, start, end, rent | A / B / **C** (mixed nests) |
| bills | renter, location, building, room, status | period, renter, location, building, room, amount, **paid**, **balance**, status | A / B / **C** |
| payments | renter, location, building, room, period, method | date, renter, location, building, room, period, method, amount | A / B |
| expenses | category, location, building | date, category, location, building, amount | A / B |

Renter filters are equality on email/nik and substring on name/notes; everything
else is a select from a fixed list, so today's client predicate and a PostgREST
`eq`/`ilike` pair describe the same thing.

Notes on the B cases: filtering an embedded relation only filters the *parent*
rows when the select carries the `!inner` hint — e.g. rooms currently selects
`buildings(id, name, locations(name))`, so `.eq('buildings.locations.name', …)`
would only blank the embed, not drop the room. Every embed used as a filter needs
`!inner`, which also changes the returned shape for rooms with no building.

## 3. Gaps that make a straight port impossible

1. **Aggregate sorts (bills `paid`, `balance`).** `totalPaid`/`balanceOf` sum the
   `payments(amount)` embed. PostgREST cannot `ORDER BY` an aggregate; this needs
   a `bills_with_totals` view or an RPC taking the sort spec.
2. **Bills' default ordering.** With no user sort the page falls back to
   `sortBills` — unpaid first (by `statusWeight`), then `due_date`. That `CASE`
   ordering is not expressible as `.order()`; it needs the same view/RPC.
3. **Mixed nested ordering (contracts, bills, payments, expenses).** The menu
   supports a *priority list* mixing nests, e.g. location → building → room.
   `order(column, { referencedTable })` targets one referenced table per call, so
   location-then-building-then-room cannot be built from it. Either denormalise
   those names onto the row/its view, or sort in a SQL view/RPC.
4. **Null ordering changes.** The client comparator coalesces `null` to `""`, so
   missing values sort *first* ascending. Postgres defaults are `NULLS LAST` for
   ASC and `NULLS FIRST` for DESC — e.g. open-ended contracts (`end_date = null`)
   would jump from top to bottom. `.order()` accepts `nullsFirst` and must be set
   explicitly to preserve the current behaviour, or the change accepted knowingly.
5. **Text collation changes.** `makeComparator` compares UTF-16 code units, so
   `"Zulkifli" < "andi"`. Postgres uses the database collation, which is the more
   correct alphabetical order — an improvement, but a visible behaviour change
   for e2e expectations and screenshots.
6. **Filter option lists become partial.** `billRooms`, `billBuildings` and the
   rooms page `filteredBuildings` are derived from the fetched rows, and are
   already parent-filtered on purpose. With `.range()` they would list only what
   the current page happens to contain; options must come from the dedicated
   queries (`listBuildingOptions`, `listLocationOptions`, `listRenters`, plus one
   for rooms) instead.
7. **Empty state needs counts.** Commit `8adcdd7` distinguishes "no rooms yet"
   (`rooms.length === 0`) from "no rooms match your filters"
   (`visibleRooms.length === 0`). With server filtering both numbers come from the
   response: `select('*', { count: 'exact' })` for the filtered count plus a
   separate unfiltered count (or a cached one per tenant), otherwise the page
   cannot tell the two cases apart.
8. **Interaction cost.** Every filter change becomes a round trip (~50–200 ms
   locally, more on mobile). Text search needs a debounce (~250–300 ms) and the
   existing stale-response guard pattern (`roomsSeq`, see `stale-response.spec.ts`)
   on every page, or typing produces races and visible flicker. Filtering stops
   feeling instant.
9. **Silent truncation is already latent.** No list query sets `.limit()`, and
   "All months" is allowed on bills/payments/expenses. A single Supabase response
   is capped at 1000 rows by default, so once payment history passes that (≈4
   years at 20 rooms/month) the page quietly filters and sorts a truncated set.
   This is a correctness bug independent of the menus, and it is the one real
   argument for server-side scoping + pagination.

## 4. UX assessment of the two menus (independent of where the work runs)

- **Filter button shows only a count**, not which fields are active. A row of
  removable chips (or a text summary) would let the user see the state without
  reopening the popover — this matters more once lists are filtered server-side
  and a wrong result is not obviously caused by a hidden filter.
- **`FilterCombobox` repeats its placeholder as the first item** ("All
  locations"), so the trigger and the list say the same thing twice. Fine, but
  the first item could read "Any location" to differentiate.
- **Sort has no default marker.** `sorts` starts empty and the table silently uses
  the query's `ORDER BY`/`sortBills`. Showing the implicit default as a disabled
  first row would explain why bills already look unpaid-first.
- **Filter/sort state is not in the URL.** Reload, back-button and sharing all
  reset it. Moving the state into `?filter…&sort…` is cheap, works with the
  current client-side implementation, and is a prerequisite for server-side
  filtering anyway (the query must be reconstructible from state).
- Cleared-on-invalidate child filters (`$effect`) are correct; the same rule must
  be preserved when options come from separate queries.

## 5. Cost/benefit at the real scale

The PRD fixes the scale: one boarding house per tenant, **< 20 rooms**, currently
11 rooms in 3 buildings in 1 location. Rooms, buildings, locations, renters and
contracts therefore stay in the tens of rows for years; whole-table filtering and
sorting of those is effectively free, and one fetch also feeds the badge counts,
derived option lists and the empty-state distinction.

Server-side filtering buys: less data over the wire (irrelevant at 20 rows),
correct collation, and pagination for unbounded history. It costs: a view/RPC for
bills, denormalisation or an RPC for mixed nest sorts, per-page query builders,
debounce + race handling, separate option queries, count queries, and re-testing
`bills.spec.ts` / `stale-response.spec.ts`.

> The decision changed after this assessment: with the flat `v_*_list` views
> below doing the joining and the aggregate ordering, the gaps in section 3 stop
> being blockers, so filters, sorts and paging all run in Postgres. The reasoning
> is kept because it explains why the views are the shape they are.

Verdict: **do not move the menus server-side wholesale.** The bounded tables are
fine as they are; the only genuine pressure points are the history tables
(payments, expenses, bills across all months), where today's 1000-row cap is a
latent correctness bug rather than a performance one.

## 6. Recommended sequence

1. **Now (small, no server work).** Put filter + sort state in the URL search
   params on all eight pages; keep `makeComparator`. Deep-linkable, survives
   reload, and makes a later server port mechanical.
2. **Now (small, protects correctness).** Either require a month on
   bills/payments/expenses (drop "All months") or paginate that one case; keep
   `.limit()` explicit so truncation is never silent.
3. **When a list can plausibly exceed ~500 rows.** Add a shared query builder in
   `src/lib/db.ts`, e.g.:

   ```ts
   type ListQuery = { filters: Record<string, string>; sorts: SortState<string>[]; range?: [number, number] };

   function applySorts<T>(q: T, sorts: SortState<string>[], map: Record<string, { column: string; referencedTable?: string }>) { … }
   ```

   with a per-page key → column map, `.order(..., { nullsFirst })`, `.range()`,
   `select('*', { count: 'exact' })`, and `ilike` behind a debounce.
4. **Bills only, if step 3 happens.** Create a `bills_with_totals` view
   (`amount`, `paid`, `balance`, plus room/location/building/renter names) so
   `paid`, `balance` and the unpaid-first default become plain `ORDER BY`, and
   port the bills menu first — it is the page where the menus actually earn their
   keep.

Revisit the whole question if the P2 "multi-property per tenant" scope lands, or
if any single page's unfiltered row count approaches 1000.
