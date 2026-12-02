-- Daily cash flow, the balance carried into a day, and the ledger behind them.
--
-- The Finance page plots a running balance over a picked date range and lists
-- the payments and expenses inside that range. Loading every row to add them up
-- is not an option (response cap, row count), so the days are grouped in
-- Postgres and the opening balance is a single aggregate.
--
-- `security invoker` keeps the caller's RLS in force: no cross-tenant totals.

-- Income and expenses per day inside an inclusive date range. Days without
-- activity are omitted on purpose; the page zero-fills them with a pure helper
-- (src/lib/logic/finance.ts) so the x-axis stays even.
create or replace function public.daily_cashflow(p_from date, p_to date)
returns table (day date, income numeric, expenses numeric)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if p_from is null or p_to is null then raise exception 'p_from and p_to are required'; end if;
  if p_from > p_to then raise exception 'p_from must be on or before p_to'; end if;

  return query
    with pay as (
      select p.date as day, sum(p.amount)::numeric as income
      from public.payments p
      where p.date >= p_from and p.date <= p_to
      group by 1
    ),
    exp as (
      select e.date as day, sum(e.amount)::numeric as expenses
      from public.expenses e
      where e.date >= p_from and e.date <= p_to
      group by 1
    )
    select coalesce(pay.day, exp.day),
           coalesce(pay.income, 0)::numeric,
           coalesce(exp.expenses, 0)::numeric
    from pay
    full join exp on exp.day = pay.day
    order by 1;
end;
$$;

comment on function public.daily_cashflow(date, date) is
	'Income and expenses grouped by day over an inclusive date range; days without activity are omitted and gap-filled with zeroes by the Finance page.';

grant execute on function public.daily_cashflow(date, date) to authenticated;

-- Balance carried into a day: every payment minus every expense booked strictly
-- before it. The running balance in the chart starts from this figure.
create or replace function public.cashflow_before_date(p_date date)
returns table (income_before numeric, expenses_before numeric)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if p_date is null then raise exception 'p_date is required'; end if;

  return query
    select coalesce((select sum(p.amount) from public.payments p where p.date < p_date), 0)::numeric,
           coalesce((select sum(e.amount) from public.expenses e where e.date < p_date), 0)::numeric;
end;
$$;

comment on function public.cashflow_before_date(date) is
	'Income and expenses booked before a date; their difference is the balance carried into that day (Finance balance chart).';

grant execute on function public.cashflow_before_date(date) to authenticated;

-- One row per payment (income) and per expense (expense), for the Finance
-- ledger under the chart. A flat view lets the ledger filter by date range and
-- page in PostgREST exactly like the other list pages.
create or replace view public.v_cashflow_entries
with (security_invoker = on) as
select
	p.id,
	p.tenant_id,
	'income'::text as kind,
	p.date,
	p.amount,
	rn.name as description,
	b.period as detail
from public.payments p
join public.bills b on b.id = p.bill_id
join public.contracts c on c.id = b.contract_id
join public.renters rn on rn.id = c.renter_id
union all
select
	e.id,
	e.tenant_id,
	'expense'::text as kind,
	e.date,
	e.amount,
	coalesce(nullif(btrim(e.notes), ''), e.category::text, 'Expense') as description,
	l.name as detail
from public.expenses e
left join public.locations l on l.id = e.location_id;

grant select on public.v_cashflow_entries to authenticated;

comment on view public.v_cashflow_entries is
	'Payments (income) and expenses (expense) as one ledger with a description, for the Finance history table.';

-- A new RPC exists only after PostgREST reloads its schema cache; without this,
-- clients get "Could not find the function ... in the schema cache" until the
-- next reload (see docs/06-deployment.md → Supabase migrations).
select pg_notify('pgrst', 'reload schema');
