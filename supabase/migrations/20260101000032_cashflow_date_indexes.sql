-- Date indexes for the Finance page's cash-flow reads.
--
-- `daily_cashflow` and `cashflow_before_date` scan payments/expenses by date on
-- every range change, and the `v_cashflow_entries` ledger filters by date and
-- orders by it (newest first). RLS already narrows every read to one tenant, so
-- leading the index with `tenant_id` lets Postgres use it for both the policy and
-- the range: without it a tenant with years of history pays a full scan per range
-- change.
--
-- `if not exists` keeps this migration safe to re-run and harmless on a database
-- that already has an equivalent index by another name.
create index if not exists payments_tenant_date_idx
  on public.payments (tenant_id, date);

create index if not exists expenses_tenant_date_idx
  on public.expenses (tenant_id, date);
