# Open issues: implementation assessment

Baseline: `cf3526d` (`v0.1.0-113-gcf3526d`, main), 2026-12-04. Nine issues are open
(`gh issue list --state open`). This document checks each one against the code as
it is today, not against the roadmap: what already exists, what the acceptance
criteria actually require, where an issue is under-specified, and what order the
work should land in.

## Baseline verified

| Check | Result |
| --- | --- |
| `npm run check` | green — svelte-check 0 errors / 0 warnings, e2e `tsc` clean |
| `npm run lint` | green — oxlint + oxvelte, 0 warnings, 0 errors |
| `npm run format:check` | green — 321 files |
| `npx vitest run tests/unit` | 89 passed (11 files) |
| `npm test` (unit + DB flows) | not completed here — integration blocks skip without the local stack (`requireCreds`), and the run was stopped |
| e2e suite | specs counted, not run (stack down); no smoke subset (`docs/06-deployment.md`) |

The app is feature-complete for the P0 scope in `docs/05-roadmap.md`: locations,
buildings, rooms, renters, contracts (check-in / extend / check-out), due-date
driven bills, FIFO or pinned payments, expenses, dashboard, finance, members and
settings. The open issues are therefore refinements and coverage, not missing
features — except the two that need a schema change (#179 and #191).

## Summary

| # | Issue | Verdict | Size | Depends on | Touches |
| --- | --- | --- | --- | --- | --- |
| 199 | Local Playwright can test another checkout | Ready | S | — | `playwright.config.ts`, docs |
| 216 | Scan secrets in the `check` job | Ready | S–M | — | CI workflow, `.gitleaks.toml`, `AGENTS.md` |
| 224 | Finance presets use the browser clock | Ready, but scope is wider than the title | M | — | 5 routes, shared month filter, store, e2e config |
| 191 | `record_payment` returns ids | Ready; needs a migration | M | #229 (done) | migration, `payments.ts`, payments page |
| 187 | Free-text search on four lists | Ready, one wording gap | M | — | 4 routes, 4 data modules, `list-query.ts` |
| 177 | Create the renter in check-in | Needs one design decision | M | — | contracts page (+ maybe RPC) |
| 179 | Contract policy as workspace defaults | Ready; needs a migration | M–L | — | migration, settings, contracts page, doc |
| 200 | Create a run of rooms | Needs one design decision | L | — | rooms page (+ maybe RPC), tests |
| 230 | E2E for five uncovered journeys | Ready; land after the above | M–L | #199, #224; #191 if receipts | 5 e2e specs, helpers |

Recommended order: **199 → 224 → 191 → 230**, with **216 in parallel**, then
**187 → 177 → 179 → 200**. Rationale in the last section.

---

## #199 — A local Playwright run can test another checkout's server

**Baseline.** The defect is exactly as described. `playwright.config.ts` has
`const port = 5173`, `baseURL` derived from it, `reuseExistingServer: !isCI`, and
the dev command carries `--strictPort`. The compose e2e stack sidesteps this with
`E2E_APP_EXTERNAL`, so CI is unaffected.

**Work.**

- `const port = Number(process.env.PW_PORT ?? 5173)` and reject a non-finite value
  (a typo in the env var must fail loudly, not start on `NaN`).
- `reuseExistingServer` must become opt-in: `process.env.PW_REUSE === "1"`. The
  `E2E_APP_EXTERNAL` path (compose) keeps `webServer` undefined and is untouched.
- The busy-port message is the only acceptance criterion that does not follow from
  the config change alone: Playwright's own error names the port but not
  `PW_PORT`. Add a small preflight in `globalSetup` (or a wrapper command for
  `webServer`) that answers "port 5173 is in use; stop that server or set
  `PW_PORT`" before the suite spends its 180 s timeout.
- `AGENTS.md` Testing section: a local run with a shared port is testing another
  tree unless `PW_PORT` is set; `PW_REUSE=1` is the only way to trust an existing
  server, and it must be your own.

**Tests.** No app-level test. The change is verified by the e2e suite still passing
on its own server and by a manual two-worktree run. No migration.

---

## #224 — Finance range presets use the browser clock

**Baseline.** Confirmed, and larger than the title. These all turn the browser
clock into a civil business date:

- `src/routes/(app)/finance/+page.svelte` — `const today = new Date()`, then
  `currentMonth`, `todayIso`, every `presetRange()` and the lifetime load.
- `src/routes/(app)/bills/+page.svelte` — `selectedMonth`, the add-bill period.
- `src/routes/(app)/payments/+page.svelte` — current period, month filter,
  pre-filled payment date.
- `src/routes/(app)/expenses/+page.svelte` — month filter.
- `src/routes/(app)/dashboard/+page.svelte` — `const now = new Date()`.
- `src/lib/components/month-filter.svelte` — its default period.
- `src/lib/logic/finance.ts` — `trailingRange(count, today = new Date())`.

`public.business_today()` already exists and is granted to `authenticated`
(`20260101000016_due_date_billing.sql`), so no migration is needed: expose it
through the data layer (e.g. `getBusinessToday()` in `overview.ts` or `tenant.ts`)
and call it once after auth resolves in `src/lib/stores/auth.svelte.ts`, or from
the app layout. Every page reads that value. `new Date()` stays only for
formatting an instant, and even then through the timezone helpers.

**Acceptance-criteria notes.**

- AC2 ("no UI code derives a business date from `new Date()`") covers all five
  pages above plus `month-filter.svelte`, not just `/finance`. The issue title
  should say so, or the issue should be split; otherwise a PR can satisfy AC1 and
  leave bills/payments/expenses on the browser clock.
- AC3 removes `timezoneId: "Asia/Jakarta"` from `playwright.config.ts` and the
  Jakarta branches in `e2e/support/helpers.ts` `pickDate`. `tests/support/dates.ts`
  stays: it is a DB assertion helper, not a browser clock. `businessDay()` stays
  only where a test must name what the database considers today.
- AC4: `docs/02-business-rules.md` already says "Today is the business day in
  `Asia/Jakarta`" (line 47); add the four-line policy as requested, not just
  repeat that sentence.

**Risk.** The initial render happens before the async business today resolves; the
pages must render a loading state or an empty month, never a browser-derived
month. This is the issue's whole point, so a test with the browser in UTC after
17:00 (the current harness already has the DB-side helper) is the real proof. No
schema change.

---

## #216 — Scan for secrets in the `check` job, not via GitGuardian's verdict

**Baseline.** `.gitleaks.toml` does not exist; `.github/workflows/ci.yml`'s
`check (24)` job runs `check`, `lint`, `format:check`, `build` and an online
`npm audit` only. `AGENTS.md` already explains why GitGuardian's `neutral` is not
a signal.

**Work.**

- Pin a gitleaks binary (version and checksum/vendored) in the `check` job. No
  floating `:latest`.
- `actions/checkout` currently uses the default shallow checkout. Scanning
  `origin/main..HEAD` needs the base ref; add `fetch-depth: 0` or fetch
  `origin/main` explicitly. On `merge_group` the base is still `main`; do not let
  the required check scan an empty range and pass silently.
- `.gitleaks.toml`: default rules, allowlist the Supabase local demo pair by its
  `supabase-demo` issuer fragment (not by path, no tokens copied), and
  `*.env.local`. Log the allowlist reason so a reviewer can challenge it.
- Full history on push to `main` and on the nightly; PR range on pull requests.
- `AGENTS.md`: `check (24)` is the gate; GitGuardian's summary is corroboration.
- Exercise it with a throwaway PR adding a fake `ghp_…` / `sk-…`, and one that only
  removes the demo values.

**Acceptance-criteria notes.** AC "runtime under ~15 s" is realistic: the repo is
~16k source lines + ~6k test lines. Downloading the binary per run is the cost;
cache it or vendor it. AC "a PR that only removes a known-public value passes" is
the interesting one: it proves the allowlist is scoped by the value's issuer, not
by the diff side. No app code, no migration.

---

## #191 — `record_payment` returns the inserted payment ids

**Baseline.** `public.record_payment(...)` is `returns void`. The six-argument
signature was last redefined in `20260101000025_tenant_scoped_foreign_keys.sql`
(tenant scoping added on top of `20260101000019_record_payment_bill.sql`), so the
rewrite must start from that body, not the #127 one. `src/lib/data/payments.ts`
wraps it as `recordPayment` and keeps `latestPaymentForBill(billId, amount)` purely
to guess the row a pinned run created. The payments page only offers "Print
receipt" when `payBill` is pinned; an oldest-first run shows the filtered list
instead (`payments/+page.svelte`, comments around lines 457–483). #229 (same-name
renters collapsing in the picker) is fixed, so the ids can now name a row exactly.

**Work.**

- Migration: `drop function public.record_payment(uuid, numeric, public.payment_method, date, text, uuid)`
  then `create ... returns uuid[]` (Postgres refuses `create or replace` across a
  return type). Keep the tenant scoping from migration 25 (`is_member`,
  `tenant_id` on every read and write) while adding the ids: append each inserted
  `payments.id` in allocation order and return the array (an empty array when
  nothing was inserted, which cannot happen today but keeps the contract total).
  Reapply `grant execute … to authenticated` with the six-argument signature, and
  `pg_notify('pgrst','reload schema')` because the signature changed.
- Type the wrapper as `{ data: string[] | null; error }`.
- Remove `latestPaymentForBill` and its comment; the dialog receives the ids.
- Payment dialog: offer a receipt per row for an oldest-first run (the receipt
  layout itself is a non-goal, so reuse `openReceipt` with each payment row), and
  make the result line state the real split.
- DB-flow test: one FIFO run that touches two bills, assert both ids come back and
  belong to those bills.

**Risk.** The callers that ignore the return value (`e2e/payments-period.spec.ts`,
`e2e/user-paid-billing-*.spec.ts`, `bills.spec.ts`) keep working because PostgREST
still returns a body; only the TypeScript type changes. The pinned-bill path
returns one id. The `record_payment` argument defaults (`p_date`) must not be
lost in the rewrite; the current body is the source of truth, and the migration
must be tested with and without `p_bill_id`.

---

## #187 — Free-text search on Contracts, Bills, Payments and Expenses

**Baseline.** `FilterBar` already supports a `searchField` snippet (rendered
outside the filter popover) and four pages use it: locations, buildings, rooms,
renters. Contracts, bills, payments and expenses have no text filter. The data
layer can already express `ilike` (`ListFilter`) and a raw PostgREST `or`
expression; `likePattern()` escapes `%`, `_` and the delimiters.

**Work.**

- One search argument per list function (`search?: string`) and one OR predicate
  over the text columns of its view:
  - contracts: `renter_name`, `room_name`, `building_name`, `location_name`
  - bills: same four
  - payments: same four, plus `notes` (and arguably `bill_period`)
  - expenses: `notes`, `category`, `location_name`, `building_name`
- A small helper (e.g. `searchFilter(columns, value)`) that builds the
  `or=(col.ilike."%x%",…)` expression from `likePattern`, unit-tested with a value
  containing a comma/quote. Do not repeat the raw string in four pages.
- Toolbar: a `searchField` snippet bound to a debounced value (`debouncedValue`),
  as the existing four pages do. Changing it resets to page 1 through the existing
  filter signature.
- Include the search in `hasActiveFilters()` and in the active count so the
  filtered-empty state and "N rows match" stay correct; clearing restores the
  unfiltered list.
- E2E: one case on at least one of the four pages; extend the table-views fixture
  if it is cheap.

**Wording gap.** The issue mentions "receipt number". There is no receipt number
column; the receipt dialog shows `payment.id.slice(-6)`. Either search `id`/`notes`
and say so, or drop that phrase. Searching a uuid prefix is not useful to an owner;
`notes` and the renter/room names are. A second gap: the paged list views are
`security_invoker` with RLS, so no new policy is needed — but a new `or` predicate
must stay inside the tenant-scoped view.

**Risk.** Low. The OR predicate is one extra `and`-joined filter; existing
dropdown filters keep working. No migration.

---

## #177 — Create the renter inside the check-in dialog

**Baseline.** The check-in dialog (`contracts/+page.svelte`) picks the renter with
`FieldCombobox` (a searchable bits-ui single-select) fed by
`listRentersWithoutActiveContract()`. `createRenter()` exists in `renters.ts`.
There is no inline form and no "Add new" option. The issue's problem is real:
a new renter needs the Renters page first, then the Contracts dialog.

**Design decision the issue leaves open.** "Cancel leaves no orphan renter row
behind" rules out the naive "create the renter as soon as the option is picked".
Two shapes work:

1. **Create on submit, in one transaction.** Add a `check_in_contract_with_renter`
   (or accept a nullable `p_renter_id` plus renter fields in `check_in_contract`):
   the contract and the renter are written together or not at all. This satisfies
   cancel/escape/outside-click for free, and matches the #191 pattern of a
   server function returning what it wrote.
2. **N inserts with cleanup.** `createRenter()` immediately, remember the id,
   delete it on any dialog close before the contract is saved. Cheaper, but the
   cleanup has to cover every close path (Cancel, X, Escape, route change, failed
   contract insert) — exactly the orphan-risk the AC is written against.

Recommendation: option 1. It costs one migration/RPC but removes a whole class of
bug. If the team wants no migration, option 2 must add a `beforeunload`/dialog
`onOpenChange` cleanup and an integration test for the cancel path.

**Work.** Inline fields (name and phone required; email/NIK optional, mirroring
`renters`), a sentinel "Add new renter…" item or a small switch between picker and
form, then select the new id in the combobox. Refresh `listRentersWithoutActiveContract()`
after success. E2E: a first-time renter check-in through the dialog, and the
existing `contracts.spec.ts` still green.

**Risk.** Creating a renter with the same name as an existing one is allowed today
(no unique constraint on `renters`), so no duplicate guard is needed for this
issue; the new renter appears on the Renters page with the entered fields.

---

## #179 — Contract policy as workspace defaults, and a derived schedule

**Baseline.** `tenants` has `name` and `invoice_incoming_days` only
(`20260101000000_init_schema.sql`, `20260101000016`). `contracts` stores per-row
`grace_days` and `late_fee_per_period`, and `check_in_contract` takes both as
parameters defaulting to `0` (last signature in `20260101000025`). `due_day` is
generated from `start_date` (the `due_date_for` SQL function); the check-in dialog
shows due day nowhere, and there is no JS equivalent of `due_date_for` in
`src/lib/logic/bills.ts`.

**Work.**

- Migration: add `grace_days int not null default 0 check (grace_days >= 0)` and
  `late_fee_per_period numeric(12,2) not null default 0 check (… >= 0)` to
  `tenants`; update `TenantRow`/`TenantInsert`/`TenantUpdate`.
- Make the defaults real, not just prefill: change `check_in_contract`'s
  `p_grace_days` / `p_late_fee_per_period` to nullable and `coalesce` against the
  tenant row, so a contract that never sends the fields inherits the workspace
  policy. A DB-flow test should cover exactly that inheritance (AC6). This is a
  signature change (defaults), so the grant and PostgREST cache need the same care
  as #191.
- Settings page: owner-only fields for grace days and late fee (the page already
  gates on `isOwner` and uses `invoice_incoming_days` as the pattern).
- Check-in dialog: prefill from the workspace defaults, show the resolved value in
  a read-only disclosure ("change" reveals the override), keep `Deposit` default 0,
  and collapse `Monthly rent` behind "change rent" (it already prefills from the
  room). Show "First bill due YYYY-MM-DD · due day N" under the start date.
- Add a pure `dueDateFor(period, startDate)` in `src/lib/logic/bills.ts` that
  mirrors the SQL clamp, and use it for the preview; unit-test the 31 Jan → 28/29
  Feb → 31 Mar cases. Do not duplicate the rule in a component.
- `docs/02-business-rules.md`: workspace defaults and the derived due day.

**Risk.** The due-date rule already exists in SQL and is the authority; the JS
helper is display-only and must be tested against the same cases. The RPC nullable
defaults change how an older bundle behaves if it sends explicit `0` values (it
keeps its per-contract 0, which is the correct back-compat). Settings is a new
write path on `tenants`, which already has an update policy
(`20260101000014_tenant_update_policy.sql`).

---

## #200 — Create a run of rooms in one submit

**Baseline.** The room dialog creates one row per submit (`createRoom`), and
"Save and add another" keeps building/type/capacity/rent/status while clearing
the name (`rooms/+page.svelte`, `submit(addAnother)`). `rooms` has
`unique (building_id, name)` (`20260101000003`), so the database already refuses
duplicates. The rooms list is paged, so the dialog cannot rely on the page's
loaded rows for a complete conflict check.

**Design decision the issue leaves open.** Two shapes, with different AC3
semantics:

1. **N sequential inserts, client-side run.** Keep `createRoom` per row, report
   each result: "created A-101…A-106, A-108…A-112; A-107 already exists". Meets AC3
   literally, costs N round trips (12 rooms ~ a few seconds), and leaves the
   already-created rows if row 7 fails — which the report must state. The
   pre-check needs one query for existing names in the building (the paged list is
   not enough).
2. **`create_rooms(...)` RPC, one transaction.** All-or-nothing: a conflict means
   none land, and AC3 becomes "none created, A-107 already exists" rather than a
   partial split. Cheaper and matches #191's "return what you wrote", but it
   reinterprets AC3. It needs a migration, grant, and the `schema_guard_report`
   inventory update.

Recommendation: option 1 for this issue, because AC3 is written for the partial
report and it needs no schema change. If the team prefers option 2, update AC3
before starting (the issue currently allows either, and a PR cannot satisfy both
"one transaction" and "row 7 of 12 landed").

**Work.** A pure name generator (prefix/start/count/padding: `A-101` + 12 →
`A-101`…`A-112`) with unit tests for padding, a non-numeric tail, and a count that
would overflow the pattern. A "create a run" mode inside the dialog; one
pre-request conflict query; a result panel naming created, skipped and failed
rows; one list reload at the end. E2E: 12 rooms in one submit with the right names
and rent, plus a partial-failure case.

**Risk.** Concurrency: another admin can insert one of the names between the
pre-check and the insert; the unique constraint must be the final word and its
error must name the row, not abort the whole report. The single-room path
("Create room", "Save and add another") must not change (AC4).

---

## #230 — E2E coverage for five uncovered journeys

**Baseline.** Confirmed: no spec drives check-out, extend, expense Add/Edit/Delete,
members invite/remove, or a failed sign-in. The suite is ~2 min on 4
workers. The fixtures already create a per-test owner and tenant through
PostgREST (`ownTenantClient`), and `seedRoom` / `seedRenter` / `seedFixtures`
avoid the ~18 s form path.

**Work.**

- **Check-out**: seed room → renter → active contract + bill, check out from the
  row dialog, assert the room is `available`, the contract is closed and the
  receipt/refund line matches. The deposit refund helper already exists.
- **Extend**: seed an active contract, open Extend, pick a date, assert the row
  and that it survives a reload.
- **Expenses**: Add → Edit → Delete through the page, asserting the row text at
  each step; seed the tenant through PostgREST.
- **Members**: create a second account with `ownTenantClient`, invite its email
  from `/members`, assert the row, remove it; keep the last-owner guard covered
  (the DB already rejects it). Dispose both accounts/tenants.
- **Failed sign-in**: `testAsGuest`, wrong password on `/login`, assert the error
  and that no session was written; stays on `/login`.
- One `test.step` per phase in the longer cases; no new `@smoke` tag.

**Dependencies.** #199 first, so a local run cannot silently test another tree.
#224 before the date-picking assertions, or the cases inherit the browser clock.
#191 only if the check-out case asserts a receipt for an oldest-first run; the
pin-period receipt path already works. Land #230 after those three, and before
#177/#179/#200 (their own e2e cases then extend a trustworthy base).

**Risk.** Total runtime: five cases at 4 workers should add well under a minute,
keeping the job under the ~4 min AC. Do not seed through the UI except where the
form is the subject (AGENTS.md). The members case must create the second account
through the service role, like `ownTenantClient` does, and delete it even on
failure — the existing fixture's `dispose()` pattern is the model.

---

## Cross-cutting notes

- **Migrations and the guard report.** #191 and #179 need a migration; #200 only
  if option 2 is chosen. A new or changed `security definer` function must be
  added to the `schema_guard_report()` inventory in the same PR
  (`docs/06-deployment.md`), and a signature change needs
  `pg_notify('pgrst','reload schema')` or clients hit the schema cache.
- **Docs that move with the code.** `AGENTS.md` Testing for #199; `docs/02-business-rules.md`
  for #224 and #179; `docs/06-deployment.md` only if the e2e gates or tag wording
  change (#230 has no new tag).
- **Issue hygiene before starting.**
  - #224: title says Finance; AC2 covers five routes and the month filter. Widen
    the title/scope or split.
  - #187: "receipt number" does not exist; say which columns are searchable.
  - #177: choose the transactional renter or the cleanup path; the AC implies the
    former.
  - #200: choose N inserts (partial report) or one RPC (all-or-nothing); AC3
    currently assumes the former while the note recommends the latter.
- **No issue is blocked by the codebase.** The two server changes (#179, #191)
  follow patterns the repo already uses: a scoped RPC with a grant, a DB-flow test
  in `tests/integration/`, and a thin data wrapper.

## Why this order

1. **#199** is config-only and makes every later e2e run trustworthy. A false red
   (or a false green) while implementing the rest costs more than the change.
2. **#224** fixes what "today" means before any new test writes a date assertion.
   It is the only issue that changes shared behaviour across five pages.
3. **#191** changes a function signature and the receipt path; #230 wants to
   assert the result of a check-out/receipt, so the shape should be settled first.
4. **#216** is independent but small and CI-only; run it in parallel with the
   first PR rather than serialising it.
5. **#230** then covers the journeys that are already stable, so the suite grows
   before the three UX changes (#177, #179, #200) start moving those dialogs.
6. **#187** is independent and can be picked up by anyone at any point; it is
   placed after the money path because a regression there is cheaper than one in
   payment allocation.
7. **#177 → #179** both edit the check-in dialog. #177 is the smaller change and
   adds the inline renter; #179 then restructures the same dialog's fields and
   needs the settings page and a migration. Doing them in one PR would mix a UI
   affordance with a schema change.
8. **#200** is the largest UI change (a run mode plus a partial-result report) and
   has no dependency on the others; it can be deferred or done in parallel by a
   second person without blocking the chain.
