# Business Rules — Boarding House Management

## Core invariants
1. **One active contract per room.** Two active contracts must never reference the same room.
2. **Check-in** is only allowed on a room with status `Available`. On success the room becomes `Occupied`. Grace days and the late fee come from the workspace defaults; the dialog shows the resolved policy and can override it for that contract. The first bill is due on the check-in date, and the dialog shows the derived due day before submit.
3. **Check-out / termination** closes the active contract → the room becomes `Available`.
4. **Deposit (security deposit)** is received at check-in; returned at check-out minus arrears and damage deductions.
5. **Monthly bill** is created one per active contract per period (month). Amount = monthly rent + late fee if the previous period was unpaid past the grace period. It is due on the contract's check-in day, clamped to the month's last day (see *Due date*).
6. **One tenant per user, one role per user.** A user holds exactly one `memberships` row: one tenant, and either `owner` or `admin` — never both roles, never a second tenant. A session therefore has exactly one workspace, the app has no tenant switch, and a second membership is rejected at the boundary instead of resolved by guessing (see *Workspace model* below).

## Workspace model — one tenant per user
Invariant 6 is the rule; this is the reasoning behind it, what enforces it, and when it may be reopened. There is no workspace switcher and no tenant selector in the session.

- **Why one row, not a role check.** `public.is_member(t)` authorizes a row if the caller is a member of *that* row's tenant; it never names "the" tenant. The app resolves the workspace with `memberships … maybeSingle()` (`src/lib/stores/auth.svelte.ts`) and leans on RLS instead of an explicit `tenant_id` filter (`src/lib/data/list.ts`, `src/lib/data/rooms.ts`). That pair is safe only while one user has one tenant, so the state it invites is made unrepresentable (invariant 6).
- **What it buys.** `no-tenant` means "onboarding", never "ambiguous"; a missing `tenant_id` filter cannot merge two workspaces; and multiple boarding houses are multiple `locations` inside one tenant, not extra tenants.
- **Enforcement.** `memberships_one_per_user_idx` — unique on `memberships (user_id)` for every role (`20260101000034_memberships_one_per_user.sql`) — subsumes the earlier partial `memberships_single_owner_idx`, so the `owner`/`admin` XOR is structural. `invite_member` rejects a user who already belongs anywhere and names their workspace; `tests/integration/rls-isolation.test.ts` covers "a user cannot belong to a second tenant". The last-owner trigger is unchanged: it guards the tenant side, the index guards the user side.
- **Open gap — the invite flow.** With one membership per user, `invite_member` can only add an account that owns nothing yet, and signup routes every new account to `/create-tenant`. So "owner invites spouse as admin" is representable only in the window before that account creates its own tenant. One of two has to be chosen: a pending-invite table (signup with an invite joins the inviting tenant instead of creating one), or an invite flow that creates the account itself (service role / Edge Function) and never routes it through `/create-tenant`.
- **Reopen only with all four**, because multi-workspace per user is a product change, not a test convenience:
  1. An explicit `tenant_id` filter in every data module and in the paged-list helper, so forgetting it is a type error rather than a silent cross-workspace read.
  2. An `activeTenant` persisted per session and validated against the membership list, plus a switcher in the app shell and a "create another workspace" entry.
  3. The unique `user_id` index dropped in the same change as the filters — filters first, index second, or the window between them leaks data.
  4. `rls-isolation.test.ts` covering "same user, two tenants, no mixing" before the index drop ships.

## Data hierarchy
- `location` > `building` > `room`; every room belongs to exactly one building, every building to exactly one location.
- One tenant may own multiple locations (multiple properties/kos-kosan).
- **Room runs**: the room dialog can create a numbered run from a pattern with a numeric tail (`A-101`) and a count in one submit. It refuses a run whose names already exist in the target building before inserting, and reports partial results by name when a later insert is rejected (the run is N inserts, not one transaction).

## Room status
```
Available → Reserved → Occupied → Available
Available → Maintenance → Available
```
Transitions happen only via contracts (Occupied) or admin action (Available/Maintenance).

## Bills & payments
- One bill per period per contract. Period is marked `year-month`.
- **A sweep is not all-or-nothing.** A workspace deleted while `generate_bills` is running — an owner closing the boarding house at month-end, exactly when the cron fires — is skipped with a warning and the remaining contracts are still billed; the returned count covers only what was written. Only the tenant/contract foreign keys are treated as that race; any other integrity error still aborts the call.
- Bill generation is restricted to periods inside the contract's stay window — never earlier than the check-in month and never after the check-out month (`generate_bills` rejects such periods).
- Bills can be deleted from the bills list for corrections; deleting a bill also deletes its payments.
- Payments **can be partial**. Bill status: `Unpaid` / `Partial` / `Paid`.
- The Record-payment picker is keyed by `renter_id`, never by name: two renters can share a name, so a shared name leads the option's hint with the phone (the column the Renters list shows) and the contract picker stays the second step, not the only disambiguator.
- By default payments are applied to the **oldest unpaid bill first** (FIFO). The Record payment dialog has a **Period** field that defaults to `Oldest first (FIFO)`; picking one of the contract's open bills (newest period first, labelled with its due date and remaining balance, with an `incoming` hint inside the warning window) allocates the **whole payment to that bill only** (`record_payment(p_bill_id)`). A renter who pays this month while an older month is still open therefore no longer has the money pulled into the old bill. The chosen period's balance is shown on the contract card, and an amount above it is blocked in the dialog before the RPC is called. Changing the contract resets the period; changing the period keeps the typed amount. `record_payment` returns the inserted payment ids in allocation order, so the dialog can print a receipt per row for an oldest-first run too.
- No single payment exceeds the bill amount, and the sum of payments against a bill never exceeds it (overpayment rejected by `record_payment`). The guard applies to the chosen bill's balance for a period payment and to the contract's total outstanding balance for FIFO, and it is atomic: a rejected payment writes nothing.
- Bills list shows all billing data, default-filtered to the current month; the default order is due date, then location → building → room. Its card carries the same header shape as the arrears card — the heading `Bills` and the note `<Month Year> · follows the month filter` — so the two tables state which period they follow instead of leaving it to the month picker above.
- **Arrears table** (bills page, above the month table) lists every past-due bill across **all periods**, oldest due date first, then renter. It ignores the month filter on purpose — an overdue bill from an earlier month is exactly what it exists for — but it follows the renter / location / building / room filters. It is a normal paged table (same columns, detail dialog and delete action as the month table, own pagination footer with the shared 5 / 10 / 20 / 50 / 100 page sizes), and the header keeps reporting the exact count and outstanding total of the whole arrears set (`arrears_summary`), even while a page of it is on screen. Empty state is `No arrears`, never a missing table.
- **Arrears** = total open balance of bills whose due date has passed (`status <> 'paid'` and stage `arrears`). Bills that are not due yet are **current billing**, never arrears. A bill of the selected month can appear in both tables — the month table is the period view, the arrears table is the debt view — so the arrears header states that the month filter does not apply.
- **Renters list**: the same arrears definition, aggregated per renter over every contract they have had (`v_renters_list.arrears_total`, `arrears_count`, `last_due_date` = the latest due date they missed). The **Arrears** column shows that balance and a badge with the number of past-due bills; no badge at zero. It is sortable (largest debt first) and filterable (`Has arrears` / `No arrears`), and both happen in Postgres. `current_total` is this month's open balance that is **not** already in the arrears figure. Because arrears wins, a bill is never counted twice and the two totals add up to what the renter owes now.
- **Renter detail** (dialog from the renters list) splits the money into: *Arrears* — every past-due bill, oldest due date first, with a total row; and *Payment* — this month's bills (paid ones included) with paid/balance and an `incoming` badge inside the warning window. The tab is called *Payment* rather than "current period" so it reads as this month's rent, not as the period selector elsewhere in the app. A late bill of this month is listed under Arrears, and the Payment tab says so instead of looking empty.
- Balances are always `amount − payments`: a partially paid bill counts with its **remaining balance**, never its full amount.
- A contract summary (the card under the bill/payment pickers) never shows one combined "outstanding" figure. It lists **Arrears**, **Incoming** (inside the warning window) and **Current period** separately, then a **Total** that adds up only those payable amounts. Bills that are not due yet are not shown on the card; they still keep the contract selectable in the payment picker so the rent can be paid in advance. Once the Record payment dialog has a **period** selected, the split is replaced by that one period's balance and due date, so the amount being typed can be checked against a single figure.
- **Late fee**: applies if past `due_date + grace_period`. Configurable formula (e.g., IDR/day or flat per month).

### Due date
- The rent is due on the **check-in day**, the same calendar day every month: `due_date = min(day(start_date), last day of the billed month)`.
- The **anchor day never changes**. Clamping applies to the month being billed, never to the anchor:
  - check-in 31 Jan → 28/29 Feb, 31 Mar, 30 Apr, 31 May, 30 Jun…
  - check-in 30 Apr → 30 May … 28 Feb … 30 Mar
  - check-in 29 Feb (leap year) → 29 Mar … 28 Feb (non-leap) … 29 Mar
- The check-in month's bill is due **on the check-in date**, so it is payable at move-in.
- `contracts.due_day` is derived from `start_date` and cannot be written; `start_date` is the single source of truth.
- "Today" is the business day in `Asia/Jakarta`, not UTC (`public.business_today()`).
- **Instants stay UTC (`timestamptz`); business dates are `date`.** A payment at 06:00 WIB on 1 March is the civil date 2026-03-01, not the UTC instant 2026-02-28T23:00Z. Deriving a due date, period key or arrears stage from UTC or from `new Date()` shifts it a day, and a month boundary shifts a month.
- **Business boundaries come from the business zone, on the server.** `business_today()` decides "today", the due-date stage and the period; the browser's timezone never does, because two admins in different zones would otherwise disagree about the same bill.
- **A viewer zone is only for personal timestamps** ("recorded at 09:12 your time") and for formatting an instant. It never decides a business date.
- **The browser clock never decides a business date.** The one server value is loaded after auth (`businessToday` in `src/lib/stores/auth.svelte.ts`) and reused by Finance, Bills, Payments, Expenses, Dashboard, the month filter and the date pickers.

### Bill stages
A bill's stage follows from its due date and the tenant's incoming window:

| Stage | When |
|---|---|
| `paid` | the bill is fully paid |
| `upcoming` | today is earlier than `due_date − incoming window` |
| `incoming` | `due_date − window` ≤ today < `due_date` |
| `arrears` | today ≥ `due_date` (the due date itself already counts) |

The window is `tenants.invoice_incoming_days` (Settings → *Incoming window (days)*), default 7, allowed 0–90. The stage is computed in Postgres (`public.bill_stage`, exposed as `v_bills_list.due_stage`) so the lists, the arrears tables and the late fee always agree on "today".

## Deposit calculation at check-out
```
Refund = Deposit − (Σ arrears) − damage deductions
```
Must be ≥ 0; if negative, the renter covers the remainder.

**A stay cannot end on the day it starts.** A zero-night stay is not a stay, so
`check_out_contract` refuses it with that sentence (and `contracts` keeps
`check (end_date > start_date)` as the last line of defence). The check-out date is
stamped with `business_today()`, the same clock the arrears and the refund use.

**Extending only moves an end date forward.** `extend_contract` refuses a date that
is not after the stay's start (a same-day or earlier date is the same sentence as
check-out), and — when an end date already exists — one that is not after the
current end. An open-ended stay has no current end, so any date after its start
sets one; the previous version compared against `NULL`, accepted even a date before
the start, and left `check (end_date > start_date)` to answer with a constraint
violation.

## Reports
- **Occupancy** = occupied rooms ÷ total rooms. The Locations and Buildings lists
  show their own occupancy percentage (with the `occupied/total` room counts)
  from the live room status; the dashboard shows the tenant-wide figure for the
  selected month.
- **Monthly income** = Σ payments in that month.
- **Monthly expenses** = Σ expenses in that month.
- **Monthly net cash flow** = monthly income − monthly expenses; negative is a loss.
- **Contract alerts** = active contracts ending within 30/60 days (or with no end date).

### Finance page
One page answers "how is the business doing financially?": lifetime totals, how
the balance moves, and the rows behind it.

- **Lifetime tiles** are all-time and never range-filtered: **Total income**
  (Σ every payment), **Total expenses** (Σ every expense), **Net** (income −
  expenses, shown in the destructive colour when negative) and **Months with
  data** (months that have at least one payment or expense).
- **Balance chart** — the running cash position over a **date range**, one point
  per day: `opening balance + Σ net so far`, where the opening balance is every
  payment minus every expense booked **before** the first day of the range
  (`cashflow_before_date`). A payment lifts the line, an expense drops it, and a
  day without money movement keeps the previous balance. It is the only series on
  the chart; income and expenses are read from the history table below it.
  - ranges: last **3 / 6 / 12 / 24 months** (default 3) from one compact menu,
    or any range picked in the **range calendar** (the menu's `Custom range` entry
    opens it). A menu pick only moves the two dates, and the calendar shows
    whatever range is active. A reversed pick is charted in calendar order and a
    window longer than **24 months** is clamped to its last 24 months, so the
    chart never builds years of daily points;
  - the line is **coloured by the sign of the balance**: green above zero, grey
    at exactly zero and red below it. The series is split into colour runs (a
    segment that crosses zero is cut at the crossing) by the pure `signPieces`
    helper, so a flat zero stretch is grey instead of green; the hover marker
    follows the same rule. The area between the line and the zero baseline is
    filled with the same tone at 8% opacity (green above, red below), so a
    profitable stretch and a loss stretch read at a glance;
  - days come from `daily_cashflow` and are zero-filled by the pure
    `fillDailyGaps` / `runningBalance` helpers (`src/lib/logic/finance.ts`), so
    the line is continuous instead of skipping days;
  - the y-axis always contains zero, so a negative balance is visible below the
    baseline;
  - the chart is inline SVG (no charting dependency, no canvas) and its draw
    animation is disabled under `prefers-reduced-motion`;
  - arrow keys, Home and End step through days once the chart has focus.
- **Cash flow history** — the income and expense rows of the same date range, in
  one ledger table (date, type badge, description with its bill period or
  location, signed amount), newest first, paged in PostgREST with the shared
  page sizes. A new range starts it again on page 1.
- **Empty state** — with no payment and no expense yet the page shows a single
  note linking to Payments and Expenses instead of an empty chart.

## Dashboard
- Every widget is evaluated "as of" the selected month; `All months` shows the live state.
- **Cash flow card** — income, expenses and net of the selected month:
  - **previous balance** = every payment minus every expense booked **before** the selected month (payment/expense dates strictly before the first day of the month), aggregated in Postgres by `cashflow_before`;
  - **balance** = previous balance + the selected month's net;
  - both are hidden for `All months`, where income, expenses and net already cover the whole period;
  - a negative net or balance is shown in the destructive colour and zero renders as `Rp 0`, never blank.
- **Arrears card** — lists unpaid bills (both underpaid and not paid at all):
  - past-due bills (`arrears`) and bills inside the tenant's incoming window (`incoming`, labelled with an `incoming` badge) are visually distinct; `upcoming` bills are not owed yet and are not listed;
  - rows sort by due date ascending (oldest debt first), then by renter name;
  - the card total sums past-due balances only; the incoming amount is reported separately in the card footer, never in the total;
  - at most 5 rows are visible, further rows scroll inside the card (header total and bill count stay visible);
  - a partially paid bill shows its remaining balance, not the original amount.
- **Contracts card** — lists contracts covering the selected month (all active contracts for `All months`):
  - each row shows the contract's arrears total (sum of its past-due balances; `Rp 0` when none);
  - rows sort by arrears descending (who owes most first), then by expiry flag (ended, 30d, 60d, indefinite), then by end date;
  - at most 5 rows are visible, further rows scroll inside the card.
- Both lists are keyboard scrollable: the list becomes a focusable region with a visible focus ring only when it overflows.
- A hidden-rows hint (`+N more … · scroll`) always sits under each list, so a truncated list is never mistaken for the whole list.
- List cards reserve their loading geometry (stat line, five rows, hint line), so data landing does not move the rows.
- The arrears card has no placeholder stat line: the stat line never wraps (its label truncates) and the incoming total rides in the fixed-height footer next to the `+N more` hint.
- The occupancy card counts rooms with a contract in the selected month (`status = occupied` for `All months`) and groups them by location and building; empty rooms are managed on the Rooms page.

## Input validation
- Check-out date ≥ check-in date.
- Payment amount > 0.
- No payment may exceed the remaining bill balance, and the sum of installments per bill may never exceed the bill amount (overpayment rejected by `record_payment`).
