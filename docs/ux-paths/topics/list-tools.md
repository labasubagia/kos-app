# Topic: List tools

## STORY-037: Owner searches for one room among twelve

**Type**: short
**Topic**: list-tools
**Persona**: Sari, on the phone with a renter.
**Goal**: Find "Anggrek-2".
**Preconditions**: 12 rooms.
**Ideal path**: 2 steps — type in the toolbar search.
**Alternate paths**: Browser find-in-page also works because every row is rendered client-side from one page of data.

### Steps
1. "Rooms" → open the filter bar (`FilterBar` with the search field in a `fields` snippet).
2. Type "Anggrek" → the input is debounced, then the list re-queries and resets to page 1.

### Variations
- Filters combined: location + building + status + search all narrow together, and `activeCount` shows how many are on.

### Edge Cases
- The filter bar is collapsed by default on every page, so a first-time user must discover the toggle before searching.

## STORY-038: Owner jumps to page 3 of overdue bills

**Type**: short
**Topic**: list-tools
**Persona**: Sari, reviewing October.
**Goal**: Reach older bills.
**Preconditions**: More rows than one page.
**Ideal path**: 2 steps.
**Alternate paths**: none found.

### Steps
1. "Bills" → scroll to "TablePagination".
2. Change page; every filter change resets to page 1 (`createListPage` + `filterSignature`).

### Variations
- Page size change: the pager also clamps the page when the last page disappears.

### Edge Cases
- A slow response cannot overwrite newer rows (`stale-response.spec.ts`), so rapid page changes are safe.

## STORY-039: Owner re-sorts bills to see the largest debt first

**Type**: short
**Topic**: list-tools
**Persona**: Sari, prioritising calls.
**Goal**: Sort by balance descending.
**Preconditions**: Bills with balances.
**Ideal path**: 2 steps — click the "Balance" column or use the sort menu.
**Alternate paths**: `SortMenu` in the toolbar and column sorting both exist for some tables, so the same outcome has two entry points.

### Steps
1. "Bills" → toolbar sort menu → pick "Balance".
2. The list re-queries server-side and the filter signature resets the page.

### Variations
- Default order puts unpaid above paid and uses the current month (`unpaid bills sort above paid; list defaults to current month`).

### Edge Cases
- Sort state is not persisted (unlike column visibility), so a reload loses it.

## STORY-040: Admin opens a record without leaving the list

**Type**: short
**Topic**: list-tools
**Persona**: Budi, checking a bill's ID for a support call.
**Goal**: Read the record's full fields.
**Preconditions**: A row exists.
**Ideal path**: 2 steps — the details dialog shows every field including the ID.
**Alternate paths**: none found.

### Steps
1. Row "Details" (`aria-label`/title "Details") → `RecordDetail` dialog opens.
2. Read the fields ("Bill ID", "Period", "Due date", …) → close with Escape or the close button.

### Variations
- The same dialog doubles as the payment receipt for Payments rows.

### Edge Cases
- Long values (IDs, notes) wrap inside the dialog because the field is flagged `full: true`.

## STORY-041: Admin clears every filter after a confused search

**Type**: short
**Topic**: list-tools
**Persona**: Budi, "why is this list empty?".
**Goal**: Get back to the full list.
**Preconditions**: Several filters applied, result empty.
**Ideal path**: 1 step — one "Clear" control.
**Alternate paths**: The filtered-empty state inside `ListCard` also offers `onClear`, so the clear action exists twice on the same screen.

### Steps
1. Read the filtered-empty copy ("No bills match your filters", "Try adjusting or clearing the filters.").
2. Press the clear action in the empty state, or the one in the filter bar.

### Variations
- Filter bar collapse state hides the `activeCount` badge until reopened.

### Edge Cases
- Two clear buttons in one screen is harmless but is duplicated information.

## STORY-042: Owner wants the same filters on her laptop and her phone

**Type**: short
**Topic**: list-tools
**Persona**: Sari, switching devices.
**Goal**: Same column set and filters on both.
**Preconditions**: Two devices, same account.
**Ideal path**: preferences follow the account, not the browser.
**Alternate paths**: n/a

### Steps
1. Columns persist via `localStorage` (`storageKey`), so they are per-browser, not per-account.
2. Filters and sort are not persisted at all.

### Variations
- A different browser starts with all columns visible.

### Edge Cases
- On a phone, the filter bar takes the full width and pushes the table down, so the persisted column choice matters more there.
