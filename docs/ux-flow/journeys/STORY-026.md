# STORY-026 — Owner reconciles income against expenses for the year

Evidence: `(app)/finance/+page.svelte`, `src/lib/components/line-chart.svelte`, `src/lib/components/date-range-picker.svelte`, `e2e/finance.spec.ts`. Findings `code`; visual claims `suspected`.

## Friction Scorecard

| Metric | Value |
|--------|-------|
| Steps (actual / ideal) | 2 / 2 |
| Needless decisions | 1 (the window selector mixes four presets with a free-range picker) |
| Re-entry | 0 |
| Needless confirmations | 0 |
| Dead ends | 1 (to act on a month, the owner leaves the page) |
| Hesitations | 2 |

Hesitations:
1. **Two time scopes on one screen.** The window selector ("3 / 6 / 12 / 24 months", "Custom range") scopes the chart and history, but the lifetime tiles above it are lifetime totals regardless of the selection. Two adjacent regions answer different questions with no labelling difference.
2. **Custom range is heavier than the presets.** The `RangeCalendar` opens two months side by side; for a reconciliation the owner rarely needs a bespoke range when "12 months" exists, so the last option is the most expensive one to use.

## Take-away Pass

- **Lifetime tiles** — one of them (Balance) is what the owner came for; the others (total income, total expenses) are context that the chart already conveys over time. Keep one, collapse the rest (suspected: needs a browser to judge weight).
- **Window selector** — load-bearing. Keep, but four presets plus a calendar is 5 controls for a 4-value choice.
- **Balance chart** — load-bearing, and it is the only place in the app where a trend exists.
- **History table** — load-bearing for reconciliation (month-by-month rows).
- **Empty state** — "Go to Payments" / "Go to Expenses" is a good dead-end fix; it names both inputs.

## The Simpler Version

1. Finance opens on "12 months" (the reconciliation case) rather than an unstated default.
2. Above the chart: "Last 12 months — income 41.200.000 · expenses 9.700.000 · balance 31.500.000". One sentence instead of three lifetime tiles.
3. Chart + history table scoped by the same selector. A month in the history table links to the payments/expenses for that month, so reconciliation ends where the numbers come from.

Concrete changes:
- **Make the lifetime tiles respect the window selector**, or label them explicitly "all time". Today the tile/chart disagreement is silent.
- **Default the window to 12 months** and keep 3/6/24 as presets; move "Custom range" behind the same control rather than a 5th equally-weighted option.
- **Link each history row** to its payments/expenses filtered by that period — the only remaining dead end on this page.
- **Name the page's job**: "Finance" is a vendor category; "Income & expenses" is what the owner is doing.

## Clarity Issues

- "Finance" (sidebar) vs "Cash Flow" (dashboard card) vs "Balance" (finance tile) — three labels for one concept, and the same numbers appear under all three.
- The dashboard cash-flow card and this page's chart show the same series; nothing tells the owner which is authoritative.
- Month labels on the chart were a bug once (fixed in #171), which suggests this is the only surface where reading a date axis is required — worth keeping readable at 24 months.

Verdict: **acceptable** (2 steps vs 2; the problems are labelling and one dead end, not structure).
