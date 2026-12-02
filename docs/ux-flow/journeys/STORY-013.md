# STORY-013 — Owner checks in a new renter and her contract

Evidence: `(app)/renters/+page.svelte`, `(app)/contracts/+page.svelte` (check-in dialog), `e2e/contracts.spec.ts`. Findings `code`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 6 (new renter) or 5 (existing) / 4 |
| Needless decisions | 3 |
| Re-entry | 2 (renter name typed in Renters, then the renter picked again in the contract dialog; rent typed even though the room already stores it) |
| Needless confirmations | 0 |
| Dead ends | 1 (a room with no building yet — the room combobox is empty and nothing says why) |
| Hesitations | 3 |

Hesitations:
1. **Two pages for one act.** The owner is standing in front of a person with a KTP. The product asks her to first create a renter record, then go to Contracts and select that renter from a combobox. The renter's identity and the room they take are one conversation.
2. **"Monthly rent (IDR)" is asked again** although the room already has a monthly rent which the dialog pre-fills when a room is picked (`check-in.spec.ts: check-in fills the monthly rent when a room is picked`). Good — but the field stays prominent and editable, so the owner must decide whether to override it.
3. **"Due day (from start date)"** appears in the contract details but not in the check-in dialog, so the owner cannot see the consequence of the start date she picks. The due day and the late-fee clock are the whole point of the contract.

## Take-away Pass

**Renters page**: the search field, the "All NIK"/"All emails"/"All renters" filter dropdowns, the Columns menu and the Arrears column are all valuable later, but on an empty workspace they are pure chrome — three empty dropdowns above an empty state.

**Check-in dialog** fields:

| Field | Still succeeds if removed? | Verdict |
|-------|---------------------------|---------|
| Renter | no (required) | keep, but allow creating one inline |
| Room | no (required) | keep |
| Monthly rent (IDR) | yes — the room already has one | keep as an override, collapse behind "Change rent" |
| Deposit (IDR) | yes for most owners; matters only when a deposit was taken | collapse / default 0 |
| Grace days | yes — a workspace default would cover it | move to Settings, show the resolved value |
| Late fee (IDR) | yes — same | move to Settings |
| End date (optional) | yes | keep |
| Start date | no | keep |

Four of eight fields are policy, not per-contract facts. They are asked once per contract today and would be right once per workspace.

## The Simpler Version

1. On Contracts, press "Check in" (or "Add room occupant" from the room row).
2. In the dialog: pick the **room**, then pick the **renter** — or type a new name/phone/NIK in the same combobox ("Add new renter…") which creates the renter without leaving the dialog.
3. Start date (defaults to today) and deposit (defaults to 0). Everything else (rent, grace days, late fee) is prefilled from the room / workspace defaults and shown as one quiet line: "Rent 900.000 · due day 1 · grace 3 days — change".
4. "Check in".

Concrete changes:
- **Create-a-renter inline** in the check-in dialog (removes one page round trip and two navigations, and the STORY-013). This is the single largest win in the app for a first-time renter.
- **Move "Grace days" and "Late fee (IDR)" to workspace defaults** in Settings, shown read-only in the dialog with a "change" disclosure.
- **Show the derived due day** ("first bill due 2027-01-01") under the start date as the owner picks it, so the most consequential derived value is visible at the moment of decision.
- **Entry point from the room row**: "Check in" on an available room prefills the room.

## Clarity Issues

- The dialog collects contract terms without ever naming the resulting schedule: no "first bill", no "due day", no "late fee after N days". The owner leaves the dialog unable to predict what next month's bill looks like.
- "Deductions (IDR)" in check-out has no explanation of what it does to the deposit (STORY-015).
- Renter fields mix languages in placeholders: `e.g. Budi Santoso`, `National ID number`, `Anything worth remembering` — the first is data-shaped, the others are descriptions. Three different placeholder conventions in one dialog.

Verdict: **convoluted** (5–6 steps vs 4, three re-entry/decision problems, one field group that belongs in Settings).
