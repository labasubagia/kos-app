# Topic: Billing & payments

## STORY-019: Owner generates this month's bills

**Type**: medium
**Topic**: billing-payments
**Persona**: Sari, 1st of the month, 12 active contracts.
**Goal**: One bill per active contract for December 2026.
**Preconditions**: 12 active contracts.
**Ideal path**: 2 steps — the month is already known (current period) and generation is idempotent, so one click on the Bills page should suffice.
**Alternate paths**: none found; the Edge Function `generate_bills` is only reachable through this button.

### Steps
1. Sidebar "Bills" — the list defaults to the current month and reads "No bills for this month" with "Generate bills for this month to get started.".
2. Find the primary action in the toolbar. At audit time its label was `Generate 2026-12` (the raw period string, not "December 2026"); **fixed in #190** — it now reads `Generate December 2026 bills` and opens a preview first.
3. Press it → button shows "Generating…" → toast `Generated 12 bills`.
4. The list refreshes with 12 unpaid rows; sort puts unpaid above paid.

### Variations
- Re-running generation: duplicates are skipped, but the toast still reports a count, so the number can be 0.
- Backdated/upfront generation for another period: pick the month filter first, then the button label follows it (`backdated and upfront bill generation for selected period`).
- No active contracts: the button used to produce `Generated 0 bills` with no explanation; **fixed in #190** — the page now states why (`No active contracts cover December 2026 — nothing to bill.`).

### Edge Cases
- A contract that started mid-month still gets a full-period bill; the copy does not say so.

## STORY-020: Owner records a payment that clears three months of arrears

**Type**: medium
**Topic**: billing-payments
**Persona**: Sari, Rina pays 2700000 covering Oct–Dec.
**Goal**: Apply the money to the oldest bills first.
**Preconditions**: Three unpaid bills of 900000 each.
**Ideal path**: 4 steps — "Record payment" from the renter's row with an "oldest first" default.
**Alternate paths**: The bill row also exposes a payment action; from there the split shows "arrears vs current billing" (`payment picker splits arrears from current billing`).

### Steps
1. Sidebar "Payments" → "Record payment".
2. Pick the "Contract", then the allocation: "Oldest first (FIFO)" or a specific "Period".
3. Enter "Amount (IDR)" 2700000, "Method" cash/transfer, "Date", optional "Notes".
4. Press "Record payment" → three bills flip to paid, each with its own payment row.
5. `toast.success`; the Payments list shows three rows, one per bill period.

### Variations
- One period only: choose the "Period" option instead; older unpaid bills stay untouched (`a payment pinned to a chosen period leaves the older unpaid bill alone`).
- Overpaying one bill: rejected atomically (`negative: paying more than the bill amount is rejected atomically`).

### Edge Cases
- Partial payment leaves the bill unpaid with a balance; no "add another payment to this bill" shortcut exists from the bill row afterwards.

## STORY-021: Owner hands the renter a receipt

**Type**: short
**Topic**: billing-payments
**Persona**: Sari, the renter asks for proof.
**Goal**: Print or show a receipt for today's payment.
**Preconditions**: A payment exists.
**Ideal path**: 2 steps — from the payment row, open the receipt, print.
**Alternate paths**: none found.

### Steps
1. "Payments" → row action "Receipt" → dialog with "Receipt #".
2. Press the print action inside the dialog → `window.print()` sends the dialog to the printer.

### Variations
- On a phone, the print dialog is the only way to save; there is no share/download button.

### Edge Cases
- The receipt shows the amount and period but the dialog is also the detail view, so the same screen answers two questions.

## STORY-022: Owner records a payment without a contract in mind

**Type**: short
**Topic**: billing-payments
**Persona**: Sari, a renter pays via transfer with the room number in the memo.
**Goal**: Enter the payment.
**Preconditions**: No contract selected.
**Ideal path**: 3 steps — search by renter name instead of picking a contract.
**Alternate paths**: The "Record payment" button is disabled when there are no contracts at all, so at least that dead end is handled.

### Steps
1. "Payments" → "Record payment".
2. The first field is "Contract", not the renter; she must know which contract that renter holds.
3. After picking the contract, the amount and period controls become meaningful.

### Variations
- A renter with two consecutive contracts: the contract list does not show start/end dates, so telling them apart relies on memory.

### Edge Cases
- The dialog cannot be reached from the sidebar with a renter pre-selected; a payment reminder workflow would start from the renter instead.

## STORY-023: Owner deletes a bill created by mistake

**Type**: short
**Topic**: billing-payments
**Persona**: Sari, a contract was checked in with the wrong rent.
**Goal**: Delete the wrong bill before anyone pays it.
**Preconditions**: Bill unpaid.
**Ideal path**: 2 steps, since a wrong bill corrupts arrears and the dashboard.
**Alternate paths**: none found

### Steps
1. "Bills" → find the bill.
2. Row "Delete" → confirm dialog shows `{deleting ? "Deleting…" : "Delete"}`.
3. Confirm → row disappears.

### Variations
- Bill already paid: the delete is blocked by the payment FK and the error arrives as a toast.

### Edge Cases
- Deleting the bill does not re-run generation, so the contract stays missing a bill until the button is pressed again for that period.

## STORY-024: Owner adds a one-off bill for a late fee

**Type**: short
**Topic**: billing-payments
**Persona**: Sari, a renter broke a window.
**Goal**: Add a single extra bill of 250000 for December without a contract-level rent change.
**Preconditions**: A contract exists.
**Ideal path**: 3 steps — "Add bill" prefilled with the period already filtered on screen.
**Alternate paths**: none found

### Steps
1. "Bills" → "Add bill" (`Add bill` dialog title).
2. Pick renter/contract, amount, due date.
3. Press "Add bill" (`Adding…` while busy).

### Variations
- The dialog offers no category or note field, so a manual bill is indistinguishable from rent.

### Edge Cases
- Manual bills are included in arrears and FIFO allocation exactly like generated ones, so a manual charge can swallow a rent payment silently.
