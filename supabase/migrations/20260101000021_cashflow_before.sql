-- Cash position carried into a month, for the dashboard cash-flow card.
--
-- The card shows the selected month's income, expenses and net. On its own that
-- says nothing about the running cash position, so the card also reports the
-- balance carried in (every payment minus every expense booked before the first
-- day of the month) and the balance carried out. Summing this in the browser
-- would mean loading every historical row, so both sides are aggregated here in
-- one grouped call.
--
-- `security invoker` means the caller's RLS policies apply exactly as if the
-- rows were read directly: no cross-tenant totals.
create or replace function public.cashflow_before(p_period text)
returns table (income_before numeric, expenses_before numeric)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_start date;
begin
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  v_start := to_date(p_period || '-01', 'YYYY-MM-DD');

  return query
    select coalesce((select sum(p.amount) from public.payments p where p.date < v_start), 0)::numeric,
           coalesce((select sum(e.amount) from public.expenses e where e.date < v_start), 0)::numeric;
end;
$$;

comment on function public.cashflow_before(text) is
	'Income and expenses booked before the first day of a YYYY-MM period; their difference is the balance carried into that month (dashboard cash flow).';

grant execute on function public.cashflow_before(text) to authenticated;

-- A new RPC exists only after PostgREST reloads its schema cache; without this,
-- clients get "Could not find the function ... in the schema cache" until the
-- next reload (see docs/06-deployment.md → Supabase migrations).
select pg_notify('pgrst', 'reload schema');
