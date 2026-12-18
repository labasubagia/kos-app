# Business Rules — Boarding House Management

## Core invariants

1. **One active contract per room.** Two active contracts must never reference the same room.
2. **Check-in** is allowed only on a room with status `Available`. On success the room becomes `Occupied`.
   Grace days and the late fee come from the workspace defaults. The dialog shows the resolved policy, and it can override the policy for that contract.
   The first bill is due on the check-in date, and the dialog shows the derived due day before submit.
3. **Check-out or termination** closes the active contract, and the room becomes `Available`.
4. **The deposit (security deposit)** is received at check-in. It is returned at check-out, minus the arrears and the damage deductions.
5. **The monthly bill** is one bill for each active contract for each period (month).
   The amount is the monthly rent, plus the late fee when the previous period was unpaid past the grace period.
   It is due on the contract's check-in day, clamped to the last day of the month (see *Due date*).
6. **One tenant for each user, one role for each user.** A user holds exactly one `memberships` row: one tenant, and either `owner` or `admin`. A user never holds both roles, and never a second tenant.
   A session therefore has exactly one workspace, and the app has no tenant switch. A second membership is rejected at the boundary, not resolved by guessing (see *Workspace model* below).

## Workspace model — one tenant per user

Invariant 6 is the rule. This section gives the reasoning, what enforces it, and when it may be reopened. There is no workspace switcher and no tenant selector in the session.

- **Why one row, and not a role check.** `public.is_member(t)` authorizes a row when the caller is a member of *that* row's tenant. It never names "the" tenant.
- The app resolves the workspace with `memberships … maybeSingle()` (`src/lib/stores/auth.svelte.ts`), and it leans on RLS instead of an explicit `tenant_id` filter (`src/lib/data/list.ts`, `src/lib/data/rooms.ts`).
- That pair is safe only while one user has one tenant. The state it invites is therefore made unrepresentable (invariant 6).
- **What it buys.** `no-tenant` means "onboarding", never "ambiguous". A missing `tenant_id` filter cannot merge two workspaces. Multiple boarding houses are multiple `locations` inside one tenant, not extra tenants.
- **Enforcement.** `memberships_one_per_user_idx` is unique on `memberships (user_id)` for every role (`20260101000034_memberships_one_per_user.sql`). It subsumes the earlier partial `memberships_single_owner_idx`, so the `owner`/`admin` XOR is structural.
- `invite_member` rejects a user who already belongs anywhere, and it names their workspace. `tests/integration/rls-isolation.test.ts` covers "a user cannot belong to a second tenant".
- The last-owner trigger is unchanged: it guards the tenant side, and the index guards the user side.
- **Open gap — the invite flow.** With one membership for each user, `invite_member` can add only an account that owns nothing yet. Signup routes each new account to `/create-tenant`.
- So "owner invites spouse as admin" is representable only in the window before that account creates its own tenant. One of two options has to be chosen:
  - a pending-invite table, where signup with an invite joins the inviting tenant instead of creating one
  - an invite flow that creates the account itself (service role or Edge Function), and never routes it through `/create-tenant`
- **Reopen only with all four items**, because multi-workspace for each user is a product change, not a test convenience:
  1. An explicit `tenant_id` filter in every data module and in the paged-list helper. Forgetting it is a type error, not a silent cross-workspace read.
  2. An `activeTenant` persisted for each session and validated against the membership list, plus a switcher in the app shell and a "create another workspace" entry.
  3. The unique `user_id` index dropped in the same change as the filters: filters first, index second. Otherwise the window between them leaks data.
  4. `rls-isolation.test.ts` covering "same user, two tenants, no mixing" before the index drop ships.

## Data hierarchy

- `location` > `building` > `room`. Each room belongs to exactly one building, and each building to exactly one location.
- One tenant may own multiple locations (multiple properties, or kos-kosan).
- **Room runs**: the room dialog can create a numbered run in one submit, from a pattern with a numeric tail (`A-101`) and a count.
- It refuses a run whose names already exist in the target building before it inserts anything.
- It reports partial results by name when a later insert is rejected, because the run is N inserts and not one transaction.

## Room status

The state of a room is derived from its contract. The owner decides one thing only: whether the room is in service.

```
maintenance                     the owner put the room out of service
available   no active contract   the check-in can take it
upcoming    active contract, stay not started   booked, its first bill exists
occupied    active contract, stay started       a renter lives here
```

- `rooms.status` holds the service state: `available` (in service) or `maintenance` (out of service). A check constraint refuses the other two values, so nothing can write occupancy by hand.
- `v_rooms_list` derives the other three from the active contract, and every page reads that view: the Rooms list and its filter, the check-in room picker, the location and building occupancy counts, the dashboard and the timeline.
- `upcoming` replaced `reserved`: a booking is not a property of the room, it is a contract whose stay has not started.
- The check-in refuses a room for three reasons, and it names which: the room is out of service, a running stay holds it, or the new stay shares a day with the stay of a renter who already left.
- **A room holds one stay at a time.** The test reads the dates of every contract of the room, closed ones too. The end of a stay is `coalesce(checked_out_on, end_date)`, and a null end is open-ended. Two stays touch without a gap when the second one starts on the day the first one ends, because `end_date` is the day the stay ends and the renter does not occupy it.

A room therefore cannot disagree with its contract: closing the stay frees the room, and no write is left to forget.

**A stay that passes its end date keeps the room.** The contract is open, so the renter is in the room and a new check-in is refused. Every page that reports the room must say that:

- the timeline draws the bar to today and labels it `Past end date`; the bar does not stop at the agreed end date, and the room is not `Vacant now`;
- the dashboard lists the row with the note `room locked` and the action `Close stay`;
- the room reads `Occupied` until somebody closes the stay.

**A closed stay ends where it ended.** The timeline draws its bar to `coalesce(checked_out_on, end_date)`, the same end every other reader applies. The days between the leaving day and the plan belong to no stay, so the bar paints none of them and no bill covers them.

**A bar covers the days the contract states, and no other day.** An open stay ends on its planned end while that plan is ahead, and on today when the plan is today, past, or missing. The future holds no recorded day, so no bar paints it: a stay with no end date ends on today, and the room stays `Occupied`. The timeline window holds the running month and the months before it, and it ends on the running month: today is the rightmost column by default, and a stay that crosses into next month is cut at the window edge. A custom range picked beside the span picker draws the picked days instead of the span, and the picker's clear button, moving the window, or picking Today clears it. A bar the window still cuts carries a chevron on the cut edge, and every month column is as wide as the number of days it holds, so the column border and the bar sit on the same day.

## Bills & payments

- One bill for each period for each contract. The period is marked `year-month`.
- **A sweep is not all-or-nothing.** An owner can delete a workspace at month-end, exactly when the cron fires. The workspace is then skipped with a warning, and the remaining contracts are still billed. The returned count covers only what was written.
- Only the tenant and contract foreign keys are treated as that race. Any other integrity error still aborts the call.
- **A bill follows the stay, not the calendar.** A period is billable when the day it falls due is inside the stay: not before the day the stay starts, and before the day the stay ends. `generate_bills` refuses the other periods, and the Add-bill dialog applies the same rule before it calls the RPC.
- **`contracts.end_date` is the day the stay ends.** The renter still occupies the day before it and does not occupy that day. A stay from 02 Oct 2026 to 02 Oct 2027 therefore carries twelve bills, from 2026-10 to 2027-09, because the October 2027 bill falls due on the day the stay ends.
- **The last bill cycle covers the leaving day.** The timeline draws a bar through the day the stay ends. No bill falls due on that day, so the last cycle keeps it and the bar shows no empty slot at its right end. An open stay that runs past its plan keeps its empty slot, because the next bill is missing there.
- **The check-in writes the bill of its own month.** The sweep runs on the first day of a month, so a check-in on any other day would otherwise have no bill for its first month until the owner pressed *Generate bills* by hand. The sweep stays idempotent on `(contract_id, period)`, so a second press adds nothing.
- **A contract keeps the dates it was entered with.** The window follows `end_date` as recorded, so a stay whose end date was entered as the last day of the stay bills one month more than a stay entered with the leaving day. The two readings differ by a month, and the rule above is the one the app applies.
- **The final partial month is charged in full.** The workspace has no proration rule, and a bill covers one full month of rent whatever day the stay ends.
- Bills can be deleted from the bills list for a correction. A bill that holds a payment cannot be deleted: the delete refuses it and names the amount.
- **The Rooms page issues the current bill.** An occupied room without a bill for the current business month shows an *Issue bill* action.
  The action opens the Add bill dialog with the active contract of the room and the current period.
  The room row keeps the action until a bill for that period exists.
- **The Rooms page records a payment by room number.** A room with an open bill on any contract of that room shows a *Record payment* action.
  The dialog fixes the renter to the contract of the room and does not show the renter picker.
  A room with more than one payable contract offers only the contracts of that room.
  A closed contract with an open balance stays payable from its room (see the closed-contract rule above).
  The dialog keeps the FIFO default, the partial payment rule, the overpayment guard and the receipt.
- Payments **can be partial**. The bill status is `Unpaid` / `Partial` / `Paid`.
- The Record-payment picker is keyed by `renter_id`, never by name: two renters can share a name. The option's hint therefore leads with the phone, the column that the Renters list shows. The contract picker stays the second step, not the only disambiguator.
- **A closed contract stays payable while it owes money.** The check-out keeps every bill that was due before the leaving day, so the picker lists a closed contract that still has an open bill. A closed contract with nothing owed stays out of the picker.
- **Every payment fills the oldest open bill first** (#413). A later month never holds money while an earlier bill still has a balance. `record_payment` walks the open bills in due-date order, and it fills one bill to its full amount before it touches the next one.
- The Record payment dialog has a **Period** field that defaults to `Oldest bills first (FIFO)`. The other option is the oldest open bill alone, so the run stops there. A period payment allocates the **whole payment to that bill only** (`record_payment(p_bill_id)`).
- The RPC refuses a period payment to any later bill, and the sentence names the period to settle first. A renter who is current can still pay the next month in advance, because no bill is open before it.
- The option carries the due date, the remaining balance and the note `oldest open period`.
- A renter who falls behind therefore cannot skip a month: the money of the later month goes to the month that waits.
- The balance of the chosen period is shown on the contract card, and the dialog blocks an amount above it before the RPC is called.
- Changing the contract resets the period. Changing the period keeps the typed amount.
- `record_payment` returns the inserted payment ids in allocation order, so the dialog can print a receipt for each row of an oldest-first run too.
- No single payment exceeds the bill amount, and the sum of payments against a bill never exceeds it. `record_payment` rejects an overpayment.
- The guard applies to the balance of the chosen bill for a period payment, and to the contract's total outstanding balance for FIFO. It is atomic: a rejected payment writes nothing.
- The Bills list shows all billing data, default-filtered to the current month. The default order is due date, then location → building → room.
- The Bills card carries the same header shape as the arrears card: the heading `Bills` and the note `<Month Year> · follows the month filter`. The two tables therefore state which period they follow, instead of leaving it to the month picker above.
- **The arrears table** (bills page, above the month table) lists each past-due bill across **all periods**, oldest due date first, then renter.
- It ignores the month filter on purpose: an overdue bill from an earlier month is exactly what it exists for. It follows the renter, location, building and room filters.
- It is a normal paged table. It has the same columns, the same detail dialog and the same delete action as the month table. Its own pagination footer uses the shared 5 / 10 / 20 / 50 / 100 page sizes.
- Its header keeps reporting the exact count and outstanding total of the whole arrears set (`arrears_summary`), even while a page of it is on screen. The empty state is `No arrears`, never a missing table.
- **Arrears** is the total open balance of bills whose due date has passed (`status <> 'paid'` and stage `arrears`). A bill that is not due yet is **current billing**, never arrears.
- A bill of the selected month can appear in both tables: the month table is the period view, and the arrears table is the debt view. The arrears header therefore states that the month filter does not apply.
- **Renters list**: the same arrears definition, aggregated for each renter over every contract they have had. The columns are `v_renters_list.arrears_total`, `arrears_count` and `last_due_date`, the latest due date they missed.
- The **Arrears** column shows that balance and a badge with the number of past-due bills. There is no badge at zero.
- It is sortable (largest debt first) and filterable (`Has arrears` / `No arrears`), and both happen in Postgres.
- `current_total` is this month's open balance that is **not** already in the arrears figure. Because arrears wins, a bill is never counted twice, and the two totals add up to what the renter owes now.
- **Renter detail** (the dialog from the renters list) splits the money into two tabs.
- *Arrears* holds every past-due bill, oldest due date first, with a total row. *Payment* holds this month's bills, paid ones included, with paid/balance and an `incoming` badge inside the warning window.
- The tab is called *Payment*, not "current period". It therefore reads as this month's rent, and not as the period selector elsewhere in the app.
- A late bill of this month is listed under Arrears, and the Payment tab says so instead of looking empty.
- A balance is always `amount − payments`: a partially paid bill counts with its **remaining balance**, never its full amount.
- A contract summary (the card under the bill and payment pickers) never shows one combined "outstanding" figure. It lists **Arrears**, **Incoming** (inside the warning window) and **Current period** separately, then a **Total** that adds up only those payable amounts.
- A bill that is not due yet is not shown on the card. It still keeps the contract selectable in the payment picker, so the rent can be paid in advance.
- Once the Record payment dialog has a **period** selected, the split is replaced by the balance and the due date of that one period. The amount being typed can then be checked against a single figure.
- **Late fee**: it applies past `due_date + grace_period`. The formula is configurable, for example IDR/day or a flat charge for each month.

### Due date

- The rent is due on the **check-in day**, the same calendar day every month: `due_date = min(day(start_date), last day of the billed month)`.
- The **anchor day never changes**. Clamping applies to the month being billed, never to the anchor:
  - check-in 31 Jan → 28/29 Feb, 31 Mar, 30 Apr, 31 May, 30 Jun…
  - check-in 30 Apr → 30 May … 28 Feb … 30 Mar
  - check-in 29 Feb (leap year) → 29 Mar … 28 Feb (non-leap) … 29 Mar
- The bill of the check-in month is due **on the check-in date**, so it is payable at move-in.
- `contracts.due_day` is derived from `start_date` and cannot be written. `start_date` is the single source of truth.
- "Today" is the business day in `Asia/Jakarta`, not UTC (`public.business_today()`).
- **Instants stay UTC (`timestamptz`). Business dates are `date`.** A payment at 06:00 WIB on 1 March is the civil date 2026-03-01, not the UTC instant 2026-02-28T23:00Z.
- A due date, a period key or an arrears stage comes from the business zone. Derived from UTC or from `new Date()`, it shifts by a day, and a month boundary shifts by a month.
- **Business boundaries come from the business zone, on the server.** `business_today()` decides "today", the due-date stage and the period.
- The browser's timezone never decides them, because two admins in different zones would otherwise disagree about the same bill.
- **A viewer zone is only for a personal timestamp** ("recorded at 09:12 your time") and for formatting an instant. It never decides a business date.
- **The browser clock never decides a business date.** The one server value is loaded after auth (`businessToday` in `src/lib/stores/auth.svelte.ts`). Finance, Bills, Payments, Expenses, Dashboard, the month filter and the date pickers reuse it.

### Bill stages
A bill's stage follows from its due date and the tenant's incoming window:

| Stage | When |
|---|---|
| `paid` | the bill is fully paid |
| `upcoming` | today is earlier than `due_date − incoming window` |
| `incoming` | `due_date − window` ≤ today < `due_date` |
| `arrears` | today ≥ `due_date` (the due date itself already counts) |

The window is `tenants.invoice_incoming_days` (Settings → *Incoming window (days)*), default 7, allowed 0–90.
Postgres computes the stage (`public.bill_stage`, exposed as `v_bills_list.due_stage`), so the lists, the arrears tables and the late fee always agree on "today".

## Deposit calculation at check-out
```
Refund = Deposit − (Σ arrears) − damage deductions
```
The refund must be ≥ 0. If it is negative, the renter covers the remainder.

**A bill that starts on the day the stay ends or later is not owed.** The renter never occupies that period, so the refund ignores it. That day is the contract's own end date when the date has passed, and the check-out day otherwise. The refund then subtracts the same bills as the arrears table: the open balance of the bills whose due date has arrived.

**The check-out removes such a bill when it carries no money.** A settled bill stays in the list with its receipt. A bill with an open balance stops the check-out and names the period, because that balance could never be paid after the contract closes.

**The check-out keeps its settlement.** The call stores what the refund was made of: the deposit, the arrears, the deduction and the amount returned, with the owner's reason and the day the stay ended. The line survives the contract, because it snapshots the renter and the room. A deduction of zero writes no deduction line.

**A bill that holds a payment cannot be deleted.** The delete refuses it and names the amount, because `payments.bill_id` cascades: the bill, its payments and the month's income would disappear together. A bill with no payment deletes, and the delete leaves a line with its period and its amount.

**Money that moves leaves a line.** The money log holds one row per event: a check-out settlement, a deduction, a deleted bill, a deleted expense and each change of a balance adjustment. A line cannot be changed or removed by any role. The RPCs that write it are the only writers. The log explains the Finance totals; it does not change them.

**A stay cannot end on the day it starts.** A zero-night stay is not a stay, so `check_out_contract` refuses it with that sentence. `contracts` keeps `check (end_date > start_date)` as the last line of defence.

**The plan and the day the stay ended are two columns.** `end_date` holds the plan: the check-in and `set_contract_end_date` write it. `checked_out_on` holds the day the stay really ended, and only the check-out writes it. The check-out does not move an existing `end_date`; it only fills the end date of a stay that had none. A closed row therefore states both dates: the plan, and the day it ended.

The day in `checked_out_on` is the day the stay ended, not the day the owner pressed the button. The check-out dialog asks for it, holds `business_today()` as its value, and offers the plan instead when the plan has passed. The function refuses a day before the start, a day on the start, and a day after today.

**Readers of the stay window use the recorded day first.** The occupancy of a month, the contracts of a month and the arrears of a month read `coalesce(checked_out_on, end_date)`. A stay that closed before its plan therefore stops counting in the month after it left, while the plan stays readable on the row.

**A booking can be cancelled while its stay has not started.** A check-in accepts a start date in the future, so the room reads `upcoming` and the contract holds it. `cancel_booking` removes that contract and its bills, and the room returns to the list by itself, because the room state follows the active contracts (#396).

The function refuses two calls. A stay whose start date has arrived belongs to the check-out, which owns the refund, the leaving day and the bills after it. A bill that already holds a payment stops the cancel and names the period, so money never leaves with a booking. The app has no way to return a payment yet, so such a booking stays until the money is settled outside it.

**A cancelled booking leaves no row.** The row is deleted, not closed. A closed row with a future start would still draw a bar in the timeline, and its bills would sit on a contract that never ran. A stay that never started has no occupied day to keep.

**A check-in day can move, and the bills move with it.** `shift_contract` writes a new check-in day for a stay that is still open. The owner corrects the day after a handover, or after a wrong entry.
A bill keeps its amount, its status and its payments. The month of the bill and its due date move by the same number of months as the check-in day. The day of the month comes from the new check-in day, through `due_date_for`.
The stays that hold money pin the direction. A move forward stops at a bill that already holds a payment, because the money log keeps the month it wrote. A move backward passes that bill and keeps its money.
`end_date` does not move. The new check-in day must stay before it. A bill that the move pushes to the end date is not owed, so the call removes it. A bill that holds money stays with its receipt.

**The owner can move an end date in either direction.** `set_contract_end_date` writes the day the stay is planned to end.
It refuses a date on or before the start day, with the sentence the check-out uses. It accepts an earlier day and a later day.
An open-ended stay has no current end, so any date after its start sets one.
An empty day makes a bounded stay indefinite again, so the plan can be withdrawn.
A later end date writes no bill. The periods the longer stay covers wait for `Generate bills`.
A clear writes no bill and removes none, because the stay window only grows.

**A shorter stay keeps every bill it still covers.** A bill is owed while its due date is before the end date.
The new end date therefore decides which bills stay.
The call removes a bill that holds no payment. A settled bill stays with its receipt.
A bill with an open balance stops the call. That balance could never be paid once the period sits outside the stay.

**The due date does not follow the end date.** `bills.due_date` comes from the check-in day alone.
A check-in shift moves the due day. An end date edit never moves it.

**`extend_contract` stays as the narrow entry point.** It keeps its forward-only refusal for an older bundle.
It then calls `set_contract_end_date`, so one function owns the bill rule. The app no longer calls it.

## Reports

- **Occupancy** is occupied rooms ÷ total rooms. The Locations and Buildings lists show their own occupancy percentage, with the `occupied/total` room counts, from the live room status. The dashboard shows the tenant-wide figure for the selected month.
- **Monthly income** is Σ payments in that month.
- **Monthly expenses** is Σ expenses in that month.
- **Monthly net cash flow** is monthly income − monthly expenses. A negative value is a loss.
- **Contract alerts** are active contracts that end within 30/60 days, or that have no end date.

### Finance page

One page answers "how is the business doing financially?": the lifetime totals, how the balance moves, and the rows behind it.

The page closes with the **money log** of the selected range: the newest lines that explain why a number moved, each with the renter or the place, the room, the period, the reason and the signed amount. A balance adjustment line shows its reason. The card is shown even when the range has no income, because money can move in a workspace that earned nothing that month.

- **Lifetime tiles** are all-time and never range-filtered. The five tiles are:
  - **Total income** (Σ every payment)
  - **Total expenses** (Σ every expense)
  - **Net** (income − expenses, in the destructive colour when negative)
  - **Cash balance** (net + Σ every balance adjustment, in the destructive colour when negative)
  - **Months with data** (months with at least one payment, expense or adjustment)
- **Balance chart** is the running cash position over a **date range**, with one point for each day: `opening balance + Σ net so far`. The opening balance is every payment minus every expense plus every adjustment booked **before** the first day of the range (`cashflow_before_date`).
- A payment lifts the line, an expense drops it, and an adjustment moves it by its signed amount. A day without movement keeps the previous balance. It is the only series on the chart; the history rows below it explain the movement.
  - Ranges: the last **3 / 6 / 12 / 24 months** (default 3) from one compact menu. Any range from the **range calendar** also works, and the menu's `Custom range` entry opens it.
  - A menu pick only moves the two dates, and the calendar shows whatever range is active. A reversed pick is charted in calendar order. A window longer than **24 months** is clamped to its last 24 months, so the chart never builds years of daily points.
  - The line is **coloured by the sign of the balance**: green above zero, grey at exactly zero, red below it. The pure `signPieces` helper splits the series into colour runs. A segment that crosses zero is cut at the crossing, so a flat zero stretch is grey instead of green. The hover marker follows the same rule.
  - The area between the line and the zero baseline is filled with the same tone at 8% opacity: green above, red below. A profitable stretch and a loss stretch then read at a glance.
  - Days come from `daily_cashflow` and are zero-filled by the pure `fillDailyGaps` and `runningBalance` helpers (`src/lib/logic/finance.ts`), so the line is continuous instead of skipping days.
  - The y-axis always contains zero, so a negative balance is visible below the baseline.
  - The chart is inline SVG, with no charting dependency and no canvas. Its draw animation is disabled under `prefers-reduced-motion`.
  - Arrow keys, Home and End step through the days once the chart has focus.
- **Cash flow history** holds the income, expense and adjustment rows of the same date range, in one ledger table: date, type badge, description and signed amount. A payment shows its bill period, an expense shows its location and an adjustment shows its reason.
- The ledger is newest first, and it pages in PostgREST with the shared page sizes. A new range starts it again on page 1.
- **Empty state**: with no payment, no expense and no adjustment, the page shows one note. It links to Payments and Expenses instead of an empty chart.

### Balance adjustments

- **A balance adjustment is a manual cash change.** The owner uses it for the opening balance at the transition from a manual ledger. Later corrections use the same form.
- **An adjustment is not income and not an expense.** The balance is `Σ adjustments + Σ payments − Σ expenses`. The income, expense and net tiles ignore the adjustment. The **Cash balance** tile adds it to net.
- **The owner adds, edits and deletes an adjustment on the Finance page.** Only the owner can write. A member can read the rows.
- **Each change writes the money log.** A create writes one `adjustment_added` line. A delete writes one `adjustment_deleted` line. An edit on the same date writes one `adjustment_updated` line with the signed difference. An edit that moves the date writes two lines: a reversal on the old date and the amount on the new date.
- **The reason is required and the amount cannot be zero.** The date cannot be after the business day.
- **The ledger shows the adjustment.** `v_cashflow_entries` returns it with `kind = 'adjustment'`, the reason as the description and the signed amount. The history table offers the edit and delete actions on that row.
- **A range carries the earlier adjustments into its opening balance.** `cashflow_before_date` and `cashflow_before` sum the adjustments before the range. `daily_cashflow` and `monthly_cashflow` return an `adjustments` column next to income and expenses.
- **A workspace with only an adjustment is not empty.** The Finance page shows the totals and the chart. The empty state stays for a workspace with no payment, no expense and no adjustment.
- **Prepaid rent for a period that the app bills is a payment, not an adjustment.** Otherwise the cash counts twice or the bill stays open.

## Dashboard

- Each widget is evaluated "as of" the selected month. `All months` shows the live state.
- **Cash flow card** shows the income, the expenses and the net of the selected month:
  - **previous balance** is every payment minus every expense plus every balance adjustment booked **before** the selected month. That means a date strictly before the first day of the month. Postgres aggregates it with `cashflow_before`
  - **balance** is the previous balance + the net of the selected month + the balance adjustments of the selected month
  - the card shows a **Balance adjustment** row when the selected period has an adjustment. The net stays income minus expenses
  - both are hidden for `All months`, where the income, expense and adjustment rows cover the whole period
  - a negative net or balance is shown in the destructive colour, and zero renders as `Rp 0`, never blank
- **Arrears card** lists unpaid bills, both underpaid and not paid at all:
  - a past-due bill (`arrears`) and a bill inside the tenant's incoming window (`incoming`, labelled with an `incoming` badge) are visually distinct
  - an `upcoming` bill is not owed yet, and it is not listed
  - rows sort by due date ascending (oldest debt first), then by renter name
  - the card total sums past-due balances only, and the card footer reports the incoming amount separately, never in the total
  - at most 5 rows are visible, and further rows scroll inside the card, while the header total and the bill count stay visible
  - a partially paid bill shows its remaining balance, not the original amount
- **Contracts card** lists the contracts that cover the selected month (all active contracts for `All months`), and it also lists an open stay that passed its end date, in every month:
  - each row shows the arrears total of the contract, the sum of its past-due balances, or `Rp 0` when there is none
  - rows sort by arrears descending (who owes most first), then by expiry flag (ended, 30d, 60d, indefinite), then by end date
  - the expiry badge belongs to an open stay and it counts the days against today, never against the month on screen. A closed stay carries no badge, because nothing is left to do
  - a row that passed its end date while the stay is open carries the note `room locked` and a `Close stay` action, which opens the same check-out dialog as the Contracts page. The room stays locked for a new check-in until that close runs
  - at most 5 rows are visible, and further rows scroll inside the card
- Both lists are keyboard scrollable: the list becomes a focusable region with a visible focus ring only when it overflows.
- A hidden-rows hint (`+N more … · scroll`) always sits under each list, so a truncated list is never mistaken for the whole list.
- The list cards reserve their loading geometry (the stat line, five rows, the hint line), so data landing does not move the rows.
- The arrears card has no placeholder stat line: the stat line never wraps, its label truncates, and the incoming total rides in the fixed-height footer next to the `+N more` hint.
- The occupancy card counts the rooms with a contract in the selected month (`status = occupied` for `All months`), and it groups them by location and building. Empty rooms are managed on the Rooms page.

## Input validation

- The check-out date is ≥ the check-in date.
- The payment amount is > 0.
- No payment may exceed the remaining bill balance, and the sum of the installments for a bill may never exceed the bill amount. `record_payment` rejects an overpayment.
