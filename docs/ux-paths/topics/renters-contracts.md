# Topic: Renters & contracts

## STORY-013: Owner checks in a new renter and her contract

**Type**: long
**Topic**: renters-contracts
**Persona**: Sari, a prospective renter (Ibu Rina) is standing in front of her with a KTP.
**Goal**: Rina occupies "Melati-3" from 1 Jan 2027 at 900000/month with a 900000 deposit.
**Preconditions**: Building "Melati" with room "Melati-3" (`available`), no renter yet.
**Ideal path**: 4 steps — one check-in dialog that also creates the renter (name, phone, NIK) would remove an entire page round-trip. Renters and contracts are one act for the owner.
**Alternate paths**: none found. The check-in dialog requires an existing renter, so the renter page must come first.

### Steps
1. Sidebar "Renters" → "Add renter" → "Name" (`e.g. Budi Santoso`), NIK, email, phone, notes → Save.
2. Sidebar "Contracts" → "Check in".
3. Pick "Renter" (combobox by name), "Room" (combobox; picking a room pre-fills "Monthly rent").
4. Fill "Start date" (calendar picker), "Deposit (IDR)", "Grace days", "Late fee (IDR)", optional "End date".
5. Press "Check in" → room becomes `occupied`, contract active.
6. Verify: the room row now shows Occupied and the renter row shows the contract.

### Variations
- Renter already exists (returning tenant): skip step 1, 5 steps total.
- Picking a building first narrows the room list (`check-in narrows the room list by the chosen building` in `contracts.spec.ts`).

### Edge Cases
- A room with an active contract is not offered in the combobox (partial unique index).
- Backdating the start date is allowed; the due day derives from it ("Due day (from start date)").

## STORY-014: Owner extends a contract for another six months

**Type**: short
**Topic**: renters-contracts
**Persona**: Sari, Rina stays.
**Goal**: Move the end date from 30 Jun 2027 to 31 Dec 2027.
**Preconditions**: Active contract with an end date.
**Ideal path**: 2 steps — "Extend" on the row, new date, save.
**Alternate paths**: none found

### Steps
1. "Contracts" → row "Extend".
2. Pick "New end date" → Save.

### Variations
- Contract without an end date (open-ended): "Extend" is meaningless, but the button is still shown.

### Edge Cases
- New end date before the current one: guardrail shows an inline error.

## STORY-015: Owner checks a renter out and settles the deposit

**Type**: medium
**Topic**: renters-contracts
**Persona**: Sari, Rina leaves mid-month with a broken wardrobe.
**Goal**: End the contract on 15 Dec 2026, deduct 300000 from the deposit, free the room.
**Preconditions**: Active contract, deposit 900000, no unpaid bills (or she accepts the arrears).
**Ideal path**: 3 steps — "Check out", end date, deductions, confirm.
**Alternate paths**: none found

### Steps
1. "Contracts" → row "Check out".
2. Choose end date, enter "Deductions (IDR)" 300000.
3. Confirm → contract ends, room returns to available.

### Variations
- Outstanding bills at check-out: nothing in the dialog mentions them, so the arrears stay on the renter's record after the room is freed.

### Edge Cases
- Deductions larger than the deposit: unclear from the copy whether that is rejected or clamps to zero.

## STORY-016: Owner finds out who still owes money

**Type**: short
**Topic**: renters-contracts
**Persona**: Sari, month-end.
**Goal**: A list of renters with arrears and how much.
**Preconditions**: Several renters, some with past-due bills.
**Ideal path**: 2 steps — Renters filtered to "Has arrears" (exists) and a total.
**Alternate paths**: Dashboard arrears card and Bills arrears table show the same information (`unpaid bills sort above paid`, `arrears table lists past-due bills across every period`). Three surfaces answer one question.

### Steps
1. Sidebar "Renters".
2. Filter "Arrears" = "Has arrears" (options: "All renters", "Has arrears", "No arrears").
3. Optionally sort by the "Arrears" column.

### Variations
- Per-renter split: row "Details" opens a dialog that splits arrears from the current period.

### Edge Cases
- Arrears are derived from bill due dates, so a wrong due day (from the start date) silently changes this list.

## STORY-017: Admin fixes a typo in a phone number

**Type**: short
**Topic**: renters-contracts
**Persona**: Budi, admin.
**Goal**: Correct 0812... to 0813...
**Preconditions**: Renter exists.
**Ideal path**: 2 steps — edit from the row.
**Alternate paths**: none found

### Steps
1. "Renters" → search by name.
2. Row "Edit" → fix "Phone" → Save.

### Variations
- Editing the name changes it everywhere (contracts, bills, payments) because they join on `renter_id`.

### Edge Cases
- Deleting a renter with bills: blocked by FK, but the delete button has no confirmation and the error arrives as a toast.

## STORY-018: Owner removes a renter created twice by mistake

**Type**: short
**Topic**: renters-contracts
**Persona**: Sari, duplicate entry "Budi Santoso" and "budi santoso".
**Goal**: Delete the duplicate safely.
**Preconditions**: Neither duplicate has a contract.
**Ideal path**: 3 steps — delete should ask, because there is no undo.
**Alternate paths**: none found

### Steps
1. "Renters" → find the duplicate.
2. Row "Delete" → a confirmation dialog appears (the row menu asks; the locations/rooms deletes do not).
3. Confirm → row disappears, `toast.success`.

### Variations
- The duplicate has a contract: the delete is rejected with a raw FK error toast.

### Edge Cases
- Renter search is case-insensitive? The list filter is server-side `ilike`, so both duplicates appear.
