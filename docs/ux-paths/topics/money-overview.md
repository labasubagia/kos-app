# Topic: Money overview

## STORY-025: Owner checks how the month is going

**Type**: short
**Topic**: money-overview
**Persona**: Sari, morning coffee, wants one number.
**Goal**: See occupancy, income and arrears for December 2026.
**Preconditions**: Bills generated, some paid.
**Ideal path**: 1 step — the Dashboard is the landing page after sign-in and already evaluates "as of" the selected month.
**Alternate paths**: Finance shows lifetime tiles and a 3/6/12/24-month balance chart; both pages answer "how is it going", with different framing.

### Steps
1. Sidebar "Dashboard" (also the post-login landing page).
2. Optionally change the period with the month filter in the header.

### Variations
- A month with no data: cards show zeros and "Arrears" list is empty, with no hint that bills were never generated.

### Edge Cases
- Occupancy is evaluated as of the selected month (`dashboard evaluates occupancy … as of the selected month`), so a past month shows the past state, which the header copy does not mention.

## STORY-026: Owner reconciles income against expenses for the year

**Type**: medium
**Topic**: money-overview
**Persona**: Sari, preparing a rough annual figure.
**Goal**: Compare 12 months of income and expenses.
**Preconditions**: A year of payments and expenses.
**Ideal path**: 2 steps — pick the window, read the chart; the balance already carries the previous month forward.
**Alternate paths**: Dashboard cash-flow card shows the same for one month, so the answer for a single month exists twice.

### Steps
1. Sidebar "Finance".
2. Choose the window: "3 months" / "6 months" / "12 months" / "24 months" / "Custom range".
3. Read the balance chart and the history table.

### Variations
- Custom range: uses the `RangeCalendar` (2 months visible), which is heavier than the four presets.
- Empty state: "Go to Payments" / "Go to Expenses" buttons instead of a chart.

### Edge Cases
- Lifetime tiles do not respect the window selector, so a "3 months" view still shows lifetime totals next to a 3-month chart.

## STORY-027: Owner logs the electricity bill

**Type**: short
**Topic**: money-overview
**Persona**: Sari, PLN bill arrived for one building.
**Goal**: Record 450000 for December 2026 on "Melati".
**Preconditions**: A location/building exists.
**Ideal path**: 3 steps — category and building prefill from a quick-add, since this repeats monthly.
**Alternate paths**: none found

### Steps
1. Sidebar "Expenses" → "Add expense".
2. Fill "Date", "Category" (Electricity / Water / Maintenance / Other / None), "Amount (IDR)", optional "Location" and "Building", "Notes".
3. Save; the row appears under the month filter.

### Variations
- No category: "No category" is a valid choice.
- Month filter empty: copy offers "Pick another month or show all months."

### Edge Cases
- Expenses are attributed to a location/building, but the Finance chart does not break them down by property.

## STORY-028: Owner compares one month's cash flow with the previous one

**Type**: short
**Topic**: money-overview
**Persona**: Sari, income dropped last month.
**Goal**: See the opening balance and the net for November.
**Preconditions**: Two months of payments.
**Ideal path**: 2 steps — the cash-flow card already carries the previous balance into the month (`cash flow carries the previous balance into the selected month`).
**Alternate paths**: Finance history table shows the same series month by month.

### Steps
1. "Dashboard" → month filter → previous month.
2. Read the "Cash Flow" card ("Income" and "Expenses" lines and the net figure).

### Variations
- Net negative: the number turns destructive-red.

### Edge Cases
- The same card exists on Finance (single month) and Dashboard; the two are not labelled differently.

## STORY-029: Owner finds out which contracts expire soon

**Type**: short
**Topic**: money-overview
**Persona**: Sari, planning renewals.
**Goal**: List contracts ending within the incoming window.
**Preconditions**: Contracts with end dates; "Incoming window (days)" set in Settings.
**Ideal path**: 1 step — Dashboard card.
**Alternate paths**: Contracts list can be sorted/filtered by end date, so the answer exists twice.

### Steps
1. "Dashboard" → read the expiring-contracts card.
2. To act, switch to "Contracts" and find the same rows.

### Variations
- Window unset: the card's horizon depends on the Settings value, which is not visible from the Dashboard.

### Edge Cases
- The card counts but does not link to the contract, so acting on it costs an extra navigation plus a search.

## STORY-030: Admin double-checks a figure the owner questioned

**Type**: short
**Topic**: money-overview
**Persona**: Budi, admin, asked "did Rina pay for November?".
**Goal**: Find one payment.
**Preconditions**: Many payments.
**Ideal path**: 2 steps — search by renter name from the payments toolbar.
**Alternate paths**: Bills list filtered by renter shows the same fact from the bill side.

### Steps
1. "Payments" → filter "Renter" or search.
2. Read the row; "Period" and "Bill period" columns show which month it cleared.

### Variations
- Receipt lookup: the receipt action opens the same information plus "Receipt #".

### Edge Cases
- Payments have no delete or void action, so a wrong payment requires creating an opposite entry, which the UI does not offer either.
