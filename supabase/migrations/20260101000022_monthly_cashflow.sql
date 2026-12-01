-- Monthly cash flow for the Finance page.
--
-- The page shows lifetime totals and a line chart of monthly net cash flow over
-- a selected window. Summing every historical payment and expense in the browser
-- is not an option (the response cap and the row count would both bite), so the
-- months are grouped here in one call.
--
-- The range is inclusive of both endpoint months: a row is returned for every
-- month that has at least one payment or expense inside [p_from, p_to]. Months
-- without activity are intentionally not returned; the page gap-fills them with
-- zeros in a pure helper (src/lib/logic/finance.ts) so the x-axis stays even.
--
-- `security invoker` means the caller's RLS policies apply exactly as if the
-- rows were read directly: no cross-tenant totals.
create or replace function public.monthly_cashflow(p_from date, p_to date)
returns table (month text, income numeric, expenses numeric)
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
      select to_char(date_trunc('month', p.date), 'YYYY-MM') as month,
             sum(p.amount)::numeric as income
      from public.payments p
      where p.date >= date_trunc('month', p_from)::date
        and p.date < (date_trunc('month', p_to) + interval '1 month')::date
      group by 1
    ),
    exp as (
      select to_char(date_trunc('month', e.date), 'YYYY-MM') as month,
             sum(e.amount)::numeric as expenses
      from public.expenses e
      where e.date >= date_trunc('month', p_from)::date
        and e.date < (date_trunc('month', p_to) + interval '1 month')::date
      group by 1
    )
    select coalesce(pay.month, exp.month),
           coalesce(pay.income, 0)::numeric,
           coalesce(exp.expenses, 0)::numeric
    from pay
    full join exp on exp.month = pay.month
    order by 1;
end;
$$;

comment on function public.monthly_cashflow(date, date) is
	'Income and expenses grouped by month over an inclusive month range; months without activity are omitted and gap-filled with zeroes by the Finance page.';

grant execute on function public.monthly_cashflow(date, date) to authenticated;

-- A new RPC exists only after PostgREST reloads its schema cache; without this,
-- clients get "Could not find the function ... in the schema cache" until the
-- next reload (see docs/06-deployment.md → Supabase migrations).
select pg_notify('pgrst', 'reload schema');
