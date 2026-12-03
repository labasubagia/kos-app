# STORY-020 — Owner records a payment that clears three months of arrears

Evidence: `(app)/payments/+page.svelte` (record dialog, allocation choice), `(app)/bills/+page.svelte` (bill-side payment action), `e2e/user-paid-billing-full.spec.ts`, `payments-period.spec.ts`. Findings `code`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 5 / 4 |
| Needless decisions | 2 |
| Re-entry | 1 |
| Needless confirmations | 0 |
| Dead ends | 1 |
| Hesitations | 3 |

Details:
- **Decision 1 — which contract.** The dialog's first field is "Contract", not "Renter". The owner knows the person; the contract is an internal record. With one renter having two consecutive contracts, the picker shows no dates, so the choice must be made from memory (recognition over recall fails). **Fixed in #194** — the dialog leads with the renter; the contract picker appears only when that renter holds more than one open-bill contract, labelled with room and stay dates.
- **Decision 2 — allocation mode.** "Oldest first (FIFO)" vs a specific "Period". FIFO is the 90% case and is presented as one of two equal options; it is labelled `Oldest first (FIFO)` — an implementation word the owner has no reason to know. **Fixed in #194** — oldest-first is the closed default (`Allocation: oldest bills first`) and the per-period choice sits behind that disclosure.
- **Re-entry — the amount.** The owner must add up the three bills herself to know that 2.700.000 clears them, and nothing on the dialog shows the outstanding total for the chosen contract.
- **Dead end.** After "Record payment" the dialog closes and a toast fires. There is no "view receipt", no "print", and the new rows are somewhere in a page that may be filtered.

## Take-away Pass

Record-payment dialog fields:

| Field | Still succeeds if removed? | Verdict |
|-------|---------------------------|---------|
| Contract | no, but it is the wrong first question | **done in #194**: renter first, contract inline when two exist |
| Allocation (FIFO / period) | yes — oldest-first is the default in almost every case | **done in #194**: closed disclosure, oldest-first default |
| Amount (IDR) | no | keep, and offer "Outstanding: 2.700.000" as a one-click fill — **done in #194**, and the picker names it: each renter's hint is what they owe, not the contract count |
| Period | only when overriding allocation | fold into the allocation disclosure |
| Method (cash/transfer) | yes — one value dominates | default to cash, remember last used |
| Date | no | keep, default today — **done in #194**: the RPC already defaults `p_date` to `current_date`, so an empty field booked today while looking like a required field left blank |
| Notes (optional) | yes | keep collapsed |

The dialog carries a `description` line ("Record payments — one period directly, or the oldest bills first") that explains the mechanism rather than the goal, and it sits on the page above the table.

## The Simpler Version

1. Payments → "Record payment".
2. Pick the **renter** (searchable by name). The app shows the open balance: "Ibu Rina — 3 unpaid bills, 2.700.000 outstanding".
3. Amount defaults to the full outstanding total (editable).
4. Method defaults to the last one used. Confirm.

Concrete changes:
- **Lead with the renter, not the contract**, and show start/end when two contracts exist.
- **Prefill the amount with the outstanding total** — this is "don't ask for what you know" and removes the mental arithmetic that currently precedes every payment. **Done in #194.** The field follows the debt it belongs to: a typed amount survives a period change (same debt), but a different renter re-prefills (different debt) — otherwise Rina's Rp2.700.000 lands on Budi's Rp850.000 bill and pays him partially by accident.
- **Default the allocation to FIFO and hide the choice** behind "choose bills manually", removing one decision for the common case.
- **Close the loop**: after saving, offer "Print receipt" (the receipt dialog already exists) instead of a toast with no next step. **Done in #194, narrowed**: a pinned-period run books exactly one payment row so its receipt is exact; an oldest-first run spreads across bills and offers "View payments" instead. Naming every row needs `record_payment` to return the ids it wrote — filed separately.
- **Keep it reachable from the row**: recording a second payment for the same renter should not require re-picking the contract.

## Clarity Issues

- "Oldest first (FIFO)" — FIFO is accounting jargon; "Pay the oldest bills first" says the same thing in the owner's words. **Fixed in #194**: the copy reads "oldest bills first".
- "Contract" as the first label names an internal artifact. The owner's words are "renter", "room", "Kamar". **Fixed in #194**.
- The page subtitle explains two mechanisms ("one period directly, or the oldest bills first") before the user has any rows to act on. **Fixed in #194**: "Record payments — oldest bills first, or one period only".
- The bill-side entry point uses different wording for the same action than the payments page, so the same act has two names.

Verdict: **acceptable** (5 vs 4 steps, but two needless decisions and one blocked recognition point; the structure is right, the defaults are wrong).
