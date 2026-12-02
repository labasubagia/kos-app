# STORY-019 — Owner generates this month's bills

Evidence: `(app)/bills/+page.svelte` (generate action, month filter, empty states), `supabase/migrations`, `e2e/bills.spec.ts`. Findings `code`.

**Status: fixed in #190.** The label is prose, the button opens a confirm preview with the contract count and total, the outcome is stated on the page, and a run that creates nothing explains why. The findings below describe the state at audit time.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 2 / 2 |
| Needless decisions | 1 (whether the month filter is already on the right month) |
| Re-entry | 0 |
| Needless confirmations | 0 |
| Dead ends | 1 (the result is a toast, not a link) |
| Hesitations | 2 |

Hesitations:
1. **The button label is a raw period string.** `Generate 2026-12` — the app displays months as `2026-12` here while the same concept appears as a formatted month in the Finance window ("12 months") and in the bills row "Period". An owner reading "Generate 2026-12" has to decode ISO notation to be sure she is not generating for the wrong month.
2. **Nothing says what will happen.** "Generate 2026-12" could create 1 or 12 bills; it does not say "12 active contracts × 900.000". The confirmation of a money-creating action is entirely post-hoc ("Generated 12 bills").

## Take-away Pass

Bills page, per element:

- **"Generate {month}"** — primary, load-bearing. Keep, but its label and its missing preview are the problem.
- **"Add bill"** — the second button in the same actions row; two buttons create bills with different semantics and no visual hierarchy. Suspected (visual weight needs a browser), but the code puts both in the same slot: `<Button …>Generate …</Button>` and `<Button size="sm"><Plus/> Add bill</Button>` with no `variant`, so they are styled the same.
- **Month filter** — load-bearing (the generate button follows it).
- **Filters (location/building/room/renter/status)** — not used by this journey.
- **Toolbar Columns menu** — not used by this journey.
- **Empty state copy** — "Generate bills for this month to get started." is good; it names the action.

## The Simpler Version

1. Bills defaults to the current month (already true) and its primary action reads **"Generate December 2026 bills"**.
2. Pressing it first shows what it will do — one line in place of the button: "12 active contracts · total 10.800.000" with Confirm/Cancel — because this action creates rows that drive arrears and the dashboard.
3. After generating, the table fills and a single sentence appears above it: "12 bills generated for December 2026 · 0 skipped as already paid".

Concrete changes:
- **Format the period in the button label** ("December 2026", not "2026-12"). One string, removes a decode step.
- **Preview the count and total before generating** (a one-line inline confirmation, not a modal). Generation is bulk and money-creating; today it is one unguarded click.
- **Make the toast actionable** ("View 12 bills") or drop it, since the table already shows the result.
- **Differentiate the two create paths**: "Generate …" as primary, "Add bill" demoted to a secondary/overflow action, since manual bills are the rare case.

## Clarity Issues

- "Generate 2026-12": ISO date leak in a user-facing label. Elsewhere the app uses `Y-m-d` in fields but prose in charts, so this is a third convention.
- The toast `Generated 0 bills` (no active contracts) reads like a failure without saying why.
- A manual "Add bill" row is indistinguishable from a generated rent bill: no category, no note (STORY-024).

Verdict: **acceptable** (2 steps vs 2; one label and one missing preview, nothing structural).
