# Data Model

PostgreSQL schema, on Supabase.
**Multi-tenant (SaaS)**: each user belongs to exactly one tenant, and all data belongs to a tenant.
RLS enforces the isolation.

## `tenants` — data unit per owner
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| name | varchar | Boarding house/tenant name |
| created_at | timestamptz | Default now() |
| invoice_incoming_days | int | Days before a due date a bill counts as `incoming`; default 7, allowed 0–90 (Settings) |
| grace_days | int | Workspace default grace period; a check-in inherits it unless it sends an explicit override |
| late_fee_per_period | numeric | Workspace default late fee; inherited the same way |

## `memberships` — user ↔ tenant link + role
| Column | Type | Notes |
|---|---|---|
| user_id | uuid | fk→auth.users; part of PK |
| tenant_id | uuid | fk→tenants; part of PK |
| role | enum | `owner` \| `admin` |
| created_at | timestamptz | |

- PK `(user_id, tenant_id)`.
- `owner`: manages members + settings. `admin`: daily operations (rooms, renters, contracts, bills).
- **One user, one membership row.** A user is `owner` *or* `admin` of exactly one tenant. The user is never both roles, and never in two tenants.
- The app resolves the workspace from `auth.uid()` alone, so there is no workspace picker. `loadTenant` reads `memberships` with `maybeSingle()` in `src/lib/stores/auth.svelte.ts`.
- `memberships_one_per_user_idx` enforces the rule: a unique index on `memberships (user_id)` for every role (`20260101000034_memberships_one_per_user.sql`). It subsumes the earlier partial `memberships_single_owner_idx`.
- A guard in `invite_member` names the workspace that the invitee already belongs to.
- The rule, its rationale and its reopen criteria are in `docs/02-business-rules.md` → *Workspace model*.
- **A tenant always keeps at least one owner.** The `memberships_guard_last_owner` trigger rejects a delete, a demotion or a move of the last owner (`20260101000026_memberships_last_owner_guard.sql`).
- The UI also hides self-removal, but the database is the boundary. RLS only authorizes *who* may write, and never decides what the write leaves behind. Promote or invite another owner first. Deleting the tenant itself (cascade) is still allowed.

## Business tables
All data tables carry **`tenant_id`** (fk→tenants): `locations`, `buildings`, `rooms`, `renters`, `contracts`, `bills`, `payments`, `expenses` and `balance_adjustments`.

### `locations`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| name | varchar | Location/property name; unique per tenant |

### `buildings`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| location_id | uuid | fk→locations |
| name | varchar | Building name within location; unique per location |

### `rooms`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| name | varchar | Room number/name, unique per tenant+building |
| building_id | uuid | fk→buildings; room name unique per building |
| type | enum | `regular` \| `vip` |
| capacity | int | Default 1 |
| monthly_rent | numeric | IDR/month |
| status | enum | The **service state**: `available` (in service) or `maintenance` (out of service), enforced by `rooms_service_state_check`. Occupancy is not stored here: `v_rooms_list` derives `occupied` and `upcoming` from the active contract (#396). The enum still carries the retired labels `reserved` and `occupied` because Postgres cannot remove one |

### `renters`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| name | varchar | |
| phone | varchar | |
| nik | varchar | nullable, optional |
| notes | text | nullable |

### `contracts`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| renter_id | fk→renters | |
| room_id | fk→rooms | |
| start_date | date | Check-in date |
| end_date | date | nullable; null = indefinite. The **plan**: written by the check-in and `set_contract_end_date` |
| checked_out_on | date | nullable; the day the stay really ended. Written by `check_out_contract` only; `>= start_date`. Readers of the stay window use `coalesce(checked_out_on, end_date)` |
| monthly_rent | numeric | |
| deposit | numeric | Security deposit |
| due_day | int | **Derived**: `extract(day from start_date)`, a generated column. `start_date` is the source of truth; do not write |
| _p_due_day_ | — | `check_in_contract` still accepts the retired argument for older clients and ignores it, so a half-rolled-out deploy cannot break check-in |
| grace_days | int | Default 0 (can be 7) |
| late_fee_per_period | numeric | Default 0 |
| active | bool | The single active one per room |

### `bills`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| contract_id | fk→contracts | |
| period | varchar | `YYYY-MM` |
| amount | numeric | Rent + late fee |
| due_date | date | `due_date_for(period, start_date)` — check-in day clamped to the period's last day |
| status | enum | `unpaid` \| `partial` \| `paid` |

### `payments`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| bill_id | fk→bills | |
| date | date | |
| amount | numeric | >0 |
| method | enum | `cash` \| `transfer` |
| notes | text | nullable |

### `balance_adjustments`
| Column | Type | Notes |
|---|---|---|
| id | pk | |
| tenant_id | uuid | fk→tenants |
| date | date | Default `business_today()`; not after today |
| amount | numeric(12,2) | Signed cash effect; never zero |
| reason | text | Required |
| actor | uuid | The last user that wrote the row |
| created_at | timestamptz | Default now() |
| updated_at | timestamptz | Default now() |

- An adjustment is a manual cash change, for example the opening balance at the transition from a manual ledger.
- The amount is never income and never an expense. The balance is `Σ adjustments + Σ payments − Σ expenses`.
- RLS gives a member a SELECT on its own tenant only. No app role has INSERT, UPDATE or DELETE. The three RPCs below are the only writers.
- The index `balance_adjustments (tenant_id, date)` backs the aggregates.

## Relations
```mermaid
erDiagram
    TENANTS ||--o{ MEMBERSHIPS : "user↔tenant"
    TENANTS ||--o{ LOCATIONS : ""
    LOCATIONS ||--o{ BUILDINGS : ""
    BUILDINGS ||--o{ ROOMS : ""
    ROOMS ||--o{ CONTRACTS : "1 active"
    RENTERS ||--o{ CONTRACTS : ""
    CONTRACTS ||--o{ BILLS : ""
    BILLS ||--o{ PAYMENTS : ""
```

## Security (RLS)

- **The guards are asserted, not just documented.** `public.schema_guard_report()` (migration `20260101000027`) is the reviewed inventory. It holds the RLS flags, the exact policy list and its membership expressions, `WITH CHECK`, `security_invoker` views and `SECURITY DEFINER` functions (pinned `search_path`, membership check). It also holds the tenant-bound foreign keys and the view grants.
- `tests/integration/schema-guards.test.ts` fails on any drift. A new policy, RPC or foreign key means updating the inventory in the same PR.
- **RLS is the only data boundary.** Three things are UX state: the client's `$user` / `$tenant` stores, the auth gate in the app layout and the `?redirect=` parameter.
- UX state decides which screen to show, and never which rows are readable.
- Anyone can call the Supabase API with their own token, so every table, view and RPC re-checks membership in Postgres.
- **Business tables**: policy `tenant_id IN (SELECT tenant_id FROM memberships WHERE user_id = auth.uid())`.
- **`memberships`**: members can read their tenant's memberships. Only `owner` may insert or delete (manage admins). A role update is owner-only.
- **`tenants`**: readable by users who are members.
- **Bootstrap**: the first user creates the tenant and a membership row with role `owner`. The `owner` adds an `admin`.
- `tenant_id` on business tables: it defaults from the user's tenant, and it cannot be changed to another tenant.
- `locations` and `buildings` follow the same membership policy as the business tables.

## Integrity notes

- `contracts.active` plus a **partial unique index** on `(room_id, tenant_id) WHERE active` guarantees the 1-active-contract invariant for each tenant.
- `bills` is unique on `(contract_id, period)`.
- **Every cross-table reference is tenant-bound** (`supabase/migrations/20260101000025_tenant_scoped_foreign_keys.sql`). Each parent carries a unique `(id, tenant_id)` key, and each child references that pair. A row of tenant A therefore cannot point at a row of tenant B, even when the foreign id is known.
- These references are covered: `contracts.renter_id`/`room_id`, `bills.contract_id`, `payments.bill_id`, `buildings.location_id`, `rooms.building_id`, `expenses.location_id`/`building_id`. A nullable parent keeps `ON DELETE SET NULL` for that column only.
- The `SECURITY DEFINER` aggregates (`record_payment`, `check_out_contract`, `generate_bills_in_scope`) also filter each related row on the contract's `tenant_id`. A foreign row can therefore never move an outstanding balance, a payment cap or a deposit refund.
- `balance_adjustments` has one SELECT policy and no write grant for an app role. Each write goes through an RPC and adds its money log line in the same transaction.
- `check_in_contract` validates that `p_renter_id` and `p_room_id` belong to the same tenant, and it says so in the error.
- `check_in_contract` refuses a stay that shares a day with any contract of the room, and it names the renter and the days (`supabase/migrations/20260101000051_check_in_no_overlap.sql`). The test reads `coalesce(checked_out_on, end_date)`, so a closed stay keeps its days and a null end reads as open-ended.
- `check_in_contract_with_renter` inserts the renter and delegates to `check_in_contract` in the same transaction. A first-time renter is therefore created only when the contract is written. Cancel or a failed check-in leaves no renter row.
- The room `status` stays in sync through application logic when a contract opens or closes.
- The hierarchy foreign key chain enforces `location` > `building` > `room`, with a unique `(tenant_id,name)` / `(location_id,name)` / `(building_id,name)`. One tenant may hold multiple locations.
- Payment cap: `record_payment` rejects a payment that would push the sum of payments on a bill above the bill amount. That is the overpayment exception, and it holds for one payment and for the cumulative installments.
- With `p_bill_id` set, the cap is that bill's remaining balance. Without it, the cap is the contract's total outstanding balance.
- With `p_bill_id` set, `record_payment` also refuses a bill that a later one would pass: the oldest bill with an open balance must be the chosen one (`supabase/migrations/20260101000052_payment_oldest_first.sql`).

## List views (paged lists)
The list pages filter, sort and page in PostgREST. They therefore read flat read-only views instead of joining through `bills → contracts → rooms → buildings → locations` (see `supabase/migrations/20260101000015_list_views.sql`):

- `v_locations_list`, `v_buildings_list`, `v_rooms_list` hold the hierarchy names and the child counts.
- `v_locations_list` carries `building_count`, `room_count`, `occupied_room_count` and `occupancy_rate`. `v_buildings_list` carries `room_count`, `occupied_room_count` and `occupancy_rate` (`20260101000030_occupancy_counts.sql`, `20260101000033_occupancy_rate_sort.sql`).
- Occupancy is the live room status (`rooms.status = 'occupied'`), the same rule that the dashboard uses for `All months`. The reason: these lists have no month filter to anchor a period on.
- `occupancy_rate` is the occupied/total ratio that the pages display. It is a stored column, because PostgREST cannot order by an expression.
- `v_contracts_list`, `v_bills_list`, `v_payments_list`, `v_expenses_list` hold flat renter, room, building and location names.
- `v_rooms_list` also carries the active contract of the room: `contract_id`, `renter_id` and `renter_name`.
  It carries two billing flags (`20260101000053_room_billing_state.sql`): `has_current_bill` is true when the active contract holds a bill for the business month, and `has_open_bill` is true when any contract of the room holds a bill whose status is not `paid`.
  The Rooms page shows its bill and payment row actions from these flags.
- `v_contracts_list` also carries `renter_id` (since `20260101000016_due_date_billing.sql`), so the payment picker can tell two same-name renters apart. It reads the disambiguating phone from `renters` (`listRenters`), rather than adding a view column that a deployed bundle could race.
- `v_bills_list` also carries `paid`, `balance` and `status_weight` (unpaid < partial < paid weight). It carries `due_stage` (`upcoming` / `incoming` / `arrears` / `paid`) and `due_stage_weight` for ordering, both computed from `public.bill_stage()` and `business_today()`.
- `v_renters_list` (`supabase/migrations/20260101000020_renters_list_view.sql`) holds the renter's own fields and its active contract: `contract_id`, `room_name`, `building_name`, `location_name`, `monthly_rent`, `deposit`, `start_date`, `end_date` and `due_day`. Those columns are NULL when there is no active contract.
- The same view holds the money aggregates that the renters list sorts and filters on:
  - `arrears_total` / `arrears_count` — open balance and number of bills whose due date has arrived
  - `current_total` — open balance of the current business month **not** already in `arrears_total`, so the two never count the same bill twice
  - `last_due_date` — the latest due date the renter missed (NULL when none)
  - `last_payment_date` — the latest payment date across all their bills
  - `arrears_status` — `'arrears'` / `'clear'`, the list's arrears filter
- The aggregates cover every contract of the renter, so a former renter keeps the bills they left behind. There is one row per renter: the active contract is joined through a `lateral … limit 1`.
- `v_cashflow_entries` (`20260101000031_cashflow_daily_ledger.sql`, extended by `20260101000054`) is the Finance page's ledger: one row for each payment (`kind = 'income'`), one for each expense (`kind = 'expense'`) and one for each balance adjustment (`kind = 'adjustment'`).
- A ledger row carries `date`, `amount`, `description` and `detail`.
- `description` is the renter name for a payment. For an expense it is the note, the category or `Expense`. For an adjustment it is the reason.
- `detail` is the bill period for a payment, the location name for an expense and null for an adjustment.
- The ledger is flat, so it filters by date range and pages in PostgREST like every other list.
- All of these views are `security_invoker = on`, so the RLS of the underlying tables still applies. Each is granted to `authenticated`.
- Enums are cast to text to keep alphabetical sorting. Writes still go to the base tables.

### Aggregates
The bills page cannot sum a capped list, so its arrears header reads an aggregate instead (`supabase/migrations/20260101000018_arrears_summary.sql`):

- `arrears_summary(p_renter, p_location, p_building, p_room)` → `(bill_count bigint, total_balance numeric)` for every `due_stage = 'arrears'` row of `v_bills_list` under the same filters as the arrears table. It is `security invoker` and granted to `authenticated`, so the caller's RLS applies.
- `renter_detail(p_renter_id uuid)` (`20260101000020_renters_list_view.sql`) → one row: the `v_renters_list` columns above, plus `current_period` (the server's `business_today()` month) and `bills jsonb`.
- `bills jsonb` holds every bill of the renter, of every contract, with `amount`, `paid`, `balance`, `status` and `due_stage`. That is one read for each opened renter dialog, not one query per tab, and the stage still comes from `bill_stage()`.
- It is `stable`, `security invoker` and granted to `authenticated`, so the caller's RLS applies.
- `monthly_cashflow(p_from date, p_to date)` (`20260101000022_monthly_cashflow.sql`, extended by `20260101000054`) → `(month text, income numeric, expenses numeric, adjustments numeric)` for the Finance page. It groups payments, expenses and balance adjustments by month over an inclusive month range, with one row for each month that has activity.
- A month without a payment, an expense and an adjustment is omitted on purpose. The page zero-fills it with `fillMonthlyGaps` (`src/lib/logic/finance.ts`), so the chart keeps an even x-axis. A reversed range raises an error.
- It is `stable`, `security invoker` and granted to `authenticated`, so the caller's RLS applies. The page calls it once over all time (`1900-01-01` → current month) for its lifetime tiles, so the tiles can never disagree with each other.
- `daily_cashflow(p_from date, p_to date)` (`20260101000031_cashflow_daily_ledger.sql`, extended by `20260101000054`) → `(day date, income numeric, expenses numeric, adjustments numeric)`, the same grouping for each day, for the Finance balance chart.
- A day without activity is omitted and zero-filled by `fillDailyGaps`. A reversed range raises an error. It is `stable`, `security invoker` and granted to `authenticated`.
- `cashflow_before_date(p_date date)` → `(income_before numeric, expenses_before numeric, adjustments_before numeric)` holds every payment, expense and balance adjustment that was booked strictly before the day.
- `income_before − expenses_before + adjustments_before` is the balance that the running-balance chart starts from. It is `stable`, `security invoker` and granted to `authenticated`.
- The indexes `payments (tenant_id, date)`, `expenses (tenant_id, date)` (`20260101000032_cashflow_date_indexes.sql`) and `balance_adjustments (tenant_id, date)` back the aggregates and the ledger filter. A range change therefore never scans the whole history of a tenant.

## RPCs
Each RPC is `security definer`, `set search_path = public`, and granted to `authenticated`. It validates membership with `public.is_member(tenant_id)` on every write.

- `record_payment(p_contract_id uuid, p_amount numeric, p_method
  public.payment_method default 'cash', p_date date default
  public.business_today(), p_notes text default null, p_bill_id uuid default
  null)` → `uuid[]` (`supabase/migrations/20260101000036_record_payment_ids.sql`).
- A null `p_bill_id` applies the amount **FIFO** across the contract's open bills. It rejects a payment above their total outstanding balance.
- A non-null id pays that bill only. It first checks that the bill belongs to the contract, that it is not fully paid, and that it covers the amount.
- One `payments` row is written for each allocated bill share, and the `status` of each touched bill is recomputed from its payments.
- The return value is the inserted payment ids in allocation order (oldest bill first). A FIFO run can therefore offer a receipt per row instead of guessing with bill + amount.
- All guard checks run before the first insert, so a rejected payment has no side effect.
- **The five-argument signature is dropped.** A sixth parameter would otherwise make a named-argument call ambiguous.

### Balance adjustment RPCs

Three `security definer` functions write `balance_adjustments` and `money_events` together. Each sets `search_path = public`, checks `is_member` and allows only the owner with `is_owner`.

- `create_balance_adjustment(p_date date, p_amount numeric, p_reason text)` → `uuid`. It refuses a zero amount, an empty reason and a date after `business_today()`. It writes one `adjustment_added` line with the signed amount.
- `update_balance_adjustment(p_id uuid, p_date date, p_amount numeric, p_reason text)` → `void`. It writes nothing when no field changes. A change on the same date writes one `adjustment_updated` line with the signed difference. A change that moves the date writes two `adjustment_updated` lines: a reversal on the old date and the new amount on the new date.
- `delete_balance_adjustment(p_id uuid)` → `void`. It writes one `adjustment_deleted` line with the reversed signed amount.

### The money log
`money_events` (`20260101000046`, kinds extended by `20260101000054`) is the append-only record of money that moves. One row per event, with seven kinds: `checked_out`, `deduction`, `bill_deleted`, `expense_deleted`, `adjustment_added`, `adjustment_updated` and `adjustment_deleted`.

- `amount` is signed by its effect on the workspace cash. A refund, a deleted charge, a deduction and a removed adjustment are negative; a deleted expense is positive. An added adjustment keeps its sign.
- `renter_name`, `room_name` and `period` are snapshots, so a line reads after its contract or its bill is gone. `contract_id` and `bill_id` are `on delete set null`, and the guard below is the only thing that may clear them.
- `at` is the day the money moved, which is the leaving day for a check-out, and `recorded_at` orders two lines of the same day.
- RLS gives a member a SELECT on its own tenant only. No app role has INSERT, UPDATE or DELETE, so the RPCs below are the only writers.
- `money_events_guard` refuses every UPDATE and every DELETE, except two cases: the foreign key clearing `contract_id` or `bill_id`, and the cascade of a deleted tenant.

Seven RPCs write it: `check_out_contract` (`checked_out`, and `deduction` when the owner withholds something), `delete_bill`, `delete_expense`, `create_balance_adjustment`, `update_balance_adjustment` and `delete_balance_adjustment`. No other function writes it. `delete_bill` refuses a bill that holds a payment and names the amount, so the log holds one line per deleted bill and never a line for money that already moved.

### The check-in bill
`check_in_contract` writes the bill of the month it starts in, through `generate_bills_in_scope`, so the first month exists the moment the stay does (#382). `(contract_id, period)` makes the call idempotent, so the sweep and *Generate bills* add nothing for that month.

### Cancelling a booking
`cancel_booking(p_contract_id)` (`20260101000045`) removes a contract whose stay has not started, with its bills. It is `security definer`, sets `search_path = public`, and checks `public.is_member` on the contract's tenant.
It refuses a contract that is already closed, a stay whose start date has arrived, and a bill that holds a payment, naming that bill's period. It writes no room state: `v_rooms_list` derives the room from the active contracts, so the delete frees the room.

### Moving the check-in day
`shift_contract(p_contract_id uuid, p_new_start date)` (`20260101000048`) moves a stay's check-in day, and the periods and due dates of its bills with it. It is `security definer`, sets `search_path = public`, and checks `public.is_member` on the contract's tenant.
The schedule hangs off the check-in day, so one column drives all of it:

- `contracts.due_day` is a generated column of `start_date`, so no write touches it.
- `bills.period` moves by the number of months between the two check-in days, and `bills.due_date` is `due_date_for` of the new period and the new day.
- `bills.amount`, `bills.status` and the `payments` rows do not change. The call writes no line of the money log.

The function writes the periods one bill at a time, newest first for a move forward and oldest first for a move backward. The unique constraint on `(contract_id, period)` stays as it is, so the order carries that rule.
It refuses a closed contract, a new day on or after `end_date`, and a new day after a bill that already holds a payment. It removes a bill that falls due on or after `end_date` when that bill holds no payment. It refuses such a bill while an open balance remains.
A period that the new window leaves without a bill is not written here, because `Generate bills` owns that action.

### Editing the end date
`set_contract_end_date(p_contract_id uuid, p_new_end date)` (`20260101000049`) writes the day a stay is planned to end, earlier or later. It is `security definer`, sets `search_path = public`, and checks `public.is_member` on the contract's tenant.
It refuses a date on or before `start_date` and a closed contract.
A null day is the indefinite stay, so the call writes `end_date = null` and the row reads no plan (#409).
It returns without a write when the value it receives is the one already stored.
The end date is the planning day, so the stay window decides which bills survive:
- a bill whose `due_date` is on or after the new end date and that holds no payment is deleted;
- such a bill that is settled stays with its receipt;
- such a bill that still has an open balance stops the call, and the message names the period.

`bills.due_date` is never written here, because the due date comes from the check-in day alone.
A later end date writes no bill: the periods the longer stay now covers wait for `Generate bills`.
`extend_contract` (`20260101000005`) keeps its forward-only refusal for an older bundle and then calls this function, so one function owns the bill rule.
It refuses a null day, because a clear is not a forward move. The app no longer calls it.

### Bill generation RPCs
`generate_bills(p_period, p_contract_id)` (`20260101000016`) keeps its signature for the monthly cron. With no JWT (cron or service role) it iterates every active contract.
It is **service-role only** since `20260101000029_service_role_only_bills.sql`, because the unscoped branch must not be reachable from a browser. `authenticated` lost its EXECUTE grant, and that holds for the caller's own tenants too. An older cached bundle gets `permission denied`, which is the intended outcome.
The UI uses two explicit tenant-scoped entry points. Both are `security definer`, set `search_path = public`, and check `public.is_member` before any INSERT:

- `generate_bills_for_contract(p_period, p_contract_id)` — one contract; derives the tenant from the contract.
- `generate_bills_for_tenant(p_period, p_tenant_id default null)` — the named tenant when supplied (still checked with `is_member`), otherwise every tenant the caller belongs to. The Bills page passes the active workspace id from `20260101000024_bulk_bill_active_tenant.sql`.

Both delegate to a private `generate_bills_in_scope` helper that holds the due-date and late-fee rules, so the calculation stays single-source. The helper also holds the stay window (#382): a period is billable when `due_date_for(period, start_date)` is not before `start_date` and is before `end_date`. The window reads the due date, never the calendar month, so a stay of one year from a mid-month check-in carries twelve bills.
The helper has no EXECUTE grant for `anon`/`authenticated`/`PUBLIC`, and it refuses an unscoped call while a JWT is present. The "every tenant" loop is therefore reachable only from the scheduler.
`schema_guard_report()` lists `generate_bills` with the internal functions, so a returning grant fails the guard check.
