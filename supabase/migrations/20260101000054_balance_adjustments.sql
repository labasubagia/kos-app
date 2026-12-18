-- Manual balance adjustments for the transition from a manual ledger (#439).
--
-- Before the app, an owner collected rent and paid expenses without a record.
-- The remaining cash is real, but no payment row exists to carry it.
-- `balance_adjustments` holds a date, a signed amount and a reason.
--
-- An adjustment is not income and not an expense. The balance is:
--   adjustment + payments - expenses.
--
-- Every change goes through a security definer RPC, so every change writes a
-- line to the append-only money log. The table has a SELECT policy only.

create table public.balance_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  date date not null default public.business_today(),
  amount numeric(12,2) not null check (amount <> 0),
  reason text not null check (length(btrim(reason)) > 0),
  actor uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index balance_adjustments_tenant_date_idx on public.balance_adjustments (tenant_id, date);

alter table public.balance_adjustments enable row level security;

create policy business_select on public.balance_adjustments
  for select using (public.is_member(tenant_id));

revoke all on public.balance_adjustments from anon, authenticated;
grant select on public.balance_adjustments to authenticated;

comment on table public.balance_adjustments is
  'Manual cash balance adjustments. Written by the RPCs only; the amount is a cash effect and never income or expense.';
comment on column public.balance_adjustments.amount is
  'Signed effect on the workspace cash. A negative value lowers the balance.';

-- The money log carries three new kinds. One row for each create, update and
-- delete of an adjustment.
alter table public.money_events drop constraint money_events_kind_check;
alter table public.money_events add constraint money_events_kind_check
  check (kind in (
    'checked_out', 'deduction', 'bill_deleted', 'expense_deleted',
    'adjustment_added', 'adjustment_updated', 'adjustment_deleted'
  ));

-- ------------------------------------------------------------------ RPCs ---

create or replace function public.create_balance_adjustment(
  p_date date,
  p_amount numeric,
  p_reason text
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_today date := public.business_today();
  v_date date;
  v_amount numeric(12,2);
  v_reason text;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select m.tenant_id into v_tenant_id
    from public.memberships m where m.user_id = auth.uid();
  if v_tenant_id is null then raise exception 'not a member of any tenant'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not public.is_owner(v_tenant_id) then raise exception 'only the owner can change the balance'; end if;

  v_date := coalesce(p_date, v_today);
  if v_date > v_today then
    raise exception 'the balance date (%) is after today (%)', v_date, v_today;
  end if;
  if p_amount is null then raise exception 'the amount is required'; end if;
  v_amount := round(p_amount, 2);
  if v_amount = 0 then raise exception 'the amount cannot be zero'; end if;
  v_reason := btrim(coalesce(p_reason, ''));
  if v_reason = '' then raise exception 'the reason is required'; end if;

  insert into public.balance_adjustments (tenant_id, date, amount, reason, actor)
  values (v_tenant_id, v_date, v_amount, v_reason, auth.uid())
  returning id into v_id;

  insert into public.money_events (tenant_id, kind, amount, note, actor, at)
  values (v_tenant_id, 'adjustment_added', v_amount, v_reason, auth.uid(), v_date);

  return v_id;
end;
$$;

grant execute on function public.create_balance_adjustment(date, numeric, text) to authenticated;

create or replace function public.update_balance_adjustment(
  p_id uuid,
  p_date date,
  p_amount numeric,
  p_reason text
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_old_date date;
  v_old_amount numeric(12,2);
  v_old_reason text;
  v_today date := public.business_today();
  v_date date;
  v_amount numeric(12,2);
  v_reason text;
  v_note text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select a.tenant_id, a.date, a.amount, a.reason
    into v_tenant_id, v_old_date, v_old_amount, v_old_reason
    from public.balance_adjustments a where a.id = p_id;
  if v_tenant_id is null then raise exception 'balance adjustment not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not public.is_owner(v_tenant_id) then raise exception 'only the owner can change the balance'; end if;

  v_date := coalesce(p_date, v_old_date);
  if v_date > v_today then
    raise exception 'the balance date (%) is after today (%)', v_date, v_today;
  end if;
  if p_amount is null then raise exception 'the amount is required'; end if;
  v_amount := round(p_amount, 2);
  if v_amount = 0 then raise exception 'the amount cannot be zero'; end if;
  v_reason := btrim(coalesce(p_reason, ''));
  if v_reason = '' then raise exception 'the reason is required'; end if;

  if v_date = v_old_date and v_amount = v_old_amount and v_reason = v_old_reason then
    return;
  end if;

  v_note := format(
    'changed from %s on %s (%s) to %s on %s (%s)',
    v_old_amount, v_old_date, v_old_reason,
    v_amount, v_date, v_reason
  );

  update public.balance_adjustments
     set date = v_date, amount = v_amount, reason = v_reason,
         actor = auth.uid(), updated_at = now()
   where id = p_id and tenant_id = v_tenant_id;

  -- A new date moves the cash effect from one day to another. Two lines
  -- explain the balance of both days. One date keeps one line with the delta.
  if v_date = v_old_date then
    insert into public.money_events (tenant_id, kind, amount, note, actor, at)
    values (v_tenant_id, 'adjustment_updated', v_amount - v_old_amount, v_note, auth.uid(), v_date);
  else
    insert into public.money_events (tenant_id, kind, amount, note, actor, at)
    values (v_tenant_id, 'adjustment_updated', -v_old_amount, v_note, auth.uid(), v_old_date);
    insert into public.money_events (tenant_id, kind, amount, note, actor, at)
    values (v_tenant_id, 'adjustment_updated', v_amount, v_note, auth.uid(), v_date);
  end if;
end;
$$;

grant execute on function public.update_balance_adjustment(uuid, date, numeric, text) to authenticated;

create or replace function public.delete_balance_adjustment(p_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_date date;
  v_amount numeric(12,2);
  v_reason text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select a.tenant_id, a.date, a.amount, a.reason
    into v_tenant_id, v_date, v_amount, v_reason
    from public.balance_adjustments a where a.id = p_id;
  if v_tenant_id is null then raise exception 'balance adjustment not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not public.is_owner(v_tenant_id) then raise exception 'only the owner can change the balance'; end if;

  delete from public.balance_adjustments a
   where a.id = p_id and a.tenant_id = v_tenant_id;

  insert into public.money_events (tenant_id, kind, amount, note, actor, at)
  values (
    v_tenant_id, 'adjustment_deleted', -v_amount,
    concat_ws(' · ', 'Balance adjustment deleted', v_reason),
    auth.uid(), v_date
  );
end;
$$;

grant execute on function public.delete_balance_adjustment(uuid) to authenticated;

-- ----------------------------------------------------------- aggregates ---
--
-- The return type gains one column, so each function is dropped and created
-- again. The adjustment stays in its own column: it is never income.

drop function if exists public.monthly_cashflow(date, date);
create function public.monthly_cashflow(p_from date, p_to date)
returns table (month text, income numeric, expenses numeric, adjustments numeric)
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
    ),
    adj as (
      select to_char(date_trunc('month', a.date), 'YYYY-MM') as month,
             sum(a.amount)::numeric as adjustments
      from public.balance_adjustments a
      where a.date >= date_trunc('month', p_from)::date
        and a.date < (date_trunc('month', p_to) + interval '1 month')::date
      group by 1
    )
    select coalesce(pay.month, exp.month, adj.month),
           coalesce(pay.income, 0)::numeric,
           coalesce(exp.expenses, 0)::numeric,
           coalesce(adj.adjustments, 0)::numeric
    from pay
    full join exp on exp.month = pay.month
    full join adj on adj.month = coalesce(pay.month, exp.month)
    order by 1;
end;
$$;

comment on function public.monthly_cashflow(date, date) is
	'Income, expenses and balance adjustments grouped by month over an inclusive month range; months without activity are omitted and gap-filled with zeroes by the Finance page.';

grant execute on function public.monthly_cashflow(date, date) to authenticated;

drop function if exists public.daily_cashflow(date, date);
create function public.daily_cashflow(p_from date, p_to date)
returns table (day date, income numeric, expenses numeric, adjustments numeric)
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
    ),
    adj as (
      select a.date as day, sum(a.amount)::numeric as adjustments
      from public.balance_adjustments a
      where a.date >= p_from and a.date <= p_to
      group by 1
    )
    select coalesce(pay.day, exp.day, adj.day),
           coalesce(pay.income, 0)::numeric,
           coalesce(exp.expenses, 0)::numeric,
           coalesce(adj.adjustments, 0)::numeric
    from pay
    full join exp on exp.day = pay.day
    full join adj on adj.day = coalesce(pay.day, exp.day)
    order by 1;
end;
$$;

comment on function public.daily_cashflow(date, date) is
	'Income, expenses and balance adjustments grouped by day over an inclusive date range; days without activity are omitted and gap-filled with zeroes by the Finance page.';

grant execute on function public.daily_cashflow(date, date) to authenticated;

drop function if exists public.cashflow_before_date(date);
create function public.cashflow_before_date(p_date date)
returns table (income_before numeric, expenses_before numeric, adjustments_before numeric)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if p_date is null then raise exception 'p_date is required'; end if;

  return query
    select coalesce((select sum(p.amount) from public.payments p where p.date < p_date), 0)::numeric,
           coalesce((select sum(e.amount) from public.expenses e where e.date < p_date), 0)::numeric,
           coalesce((select sum(a.amount) from public.balance_adjustments a where a.date < p_date), 0)::numeric;
end;
$$;

comment on function public.cashflow_before_date(date) is
	'Income, expenses and balance adjustments booked before a date; the balance carried into that day is income minus expenses plus adjustments (Finance balance chart).';

grant execute on function public.cashflow_before_date(date) to authenticated;

drop function if exists public.cashflow_before(text);
create function public.cashflow_before(p_period text)
returns table (income_before numeric, expenses_before numeric, adjustments_before numeric)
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
           coalesce((select sum(e.amount) from public.expenses e where e.date < v_start), 0)::numeric,
           coalesce((select sum(a.amount) from public.balance_adjustments a where a.date < v_start), 0)::numeric;
end;
$$;

comment on function public.cashflow_before(text) is
	'Income, expenses and balance adjustments booked before the first day of a YYYY-MM period; the balance carried into that month is income minus expenses plus adjustments (dashboard cash flow).';

grant execute on function public.cashflow_before(text) to authenticated;

-- The ledger gains the adjustment rows, so a reader sees why the balance moved.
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
left join public.locations l on l.id = e.location_id
union all
select
	a.id,
	a.tenant_id,
	'adjustment'::text as kind,
	a.date,
	a.amount,
	a.reason as description,
	null::text as detail
from public.balance_adjustments a;

grant select on public.v_cashflow_entries to authenticated;

comment on view public.v_cashflow_entries is
	'Payments (income), expenses (expense) and balance adjustments (adjustment) as one ledger with a description, for the Finance history table.';

-- ------------------------------------------------------------ guard report ---
--
-- The policy inventory gains the new table. The reviewed snapshot is the one
-- from `20260101000046`, plus the balance adjustment SELECT policy.

create or replace function public.schema_guard_report()
returns table (kind text, object text, detail text)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_expected_policies constant text[][] := array[
    ['tenants', 'tenants_select', 'SELECT'],
    ['tenants', 'tenants_update', 'UPDATE'],
    ['memberships', 'memberships_select', 'SELECT'],
    ['memberships', 'memberships_insert', 'INSERT'],
    ['memberships', 'memberships_update', 'UPDATE'],
    ['memberships', 'memberships_delete', 'DELETE'],
    ['rooms', 'business_select', 'SELECT'],
    ['rooms', 'business_insert', 'INSERT'],
    ['rooms', 'business_update', 'UPDATE'],
    ['rooms', 'business_delete', 'DELETE'],
    ['renters', 'business_select', 'SELECT'],
    ['renters', 'business_insert', 'INSERT'],
    ['renters', 'business_update', 'UPDATE'],
    ['renters', 'business_delete', 'DELETE'],
    ['contracts', 'business_select', 'SELECT'],
    ['contracts', 'business_insert', 'INSERT'],
    ['contracts', 'business_update', 'UPDATE'],
    ['contracts', 'business_delete', 'DELETE'],
    ['bills', 'business_select', 'SELECT'],
    ['bills', 'business_insert', 'INSERT'],
    ['bills', 'business_update', 'UPDATE'],
    ['bills', 'business_delete', 'DELETE'],
    ['payments', 'business_select', 'SELECT'],
    ['payments', 'business_insert', 'INSERT'],
    ['payments', 'business_update', 'UPDATE'],
    ['payments', 'business_delete', 'DELETE'],
    ['locations', 'locations_select', 'SELECT'],
    ['locations', 'locations_insert', 'INSERT'],
    ['locations', 'locations_update', 'UPDATE'],
    ['locations', 'locations_delete', 'DELETE'],
    ['buildings', 'buildings_select', 'SELECT'],
    ['buildings', 'buildings_insert', 'INSERT'],
    ['buildings', 'buildings_update', 'UPDATE'],
    ['buildings', 'buildings_delete', 'DELETE'],
    ['expenses', 'business_select', 'SELECT'],
    ['money_events', 'business_select', 'SELECT'],
    ['expenses', 'business_insert', 'INSERT'],
    ['expenses', 'business_update', 'UPDATE'],
    ['expenses', 'business_delete', 'DELETE'],
    ['balance_adjustments', 'business_select', 'SELECT']
  ];
  v_definer_allowlist constant text[] := array[
    'is_member', 'is_owner', 'create_tenant_as_owner',
    'memberships_guard_last_owner', 'schema_guard_report',
    'generate_bills_in_scope', 'rls_auto_enable'
  ];
  v_internal_functions constant text[] := array[
    'generate_bills', 'generate_bills_in_scope',
    'memberships_guard_last_owner', 'schema_guard_report'
  ];
  v_view text;
begin
  return query
    select 'rls_disabled', c.relname::text, 'row level security is off'
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

  return query
    select 'missing_policy', e.tbl || '.' || e.pol, 'expected ' || e.cmd || ' policy is absent'
      from (select distinct v_expected_policies[s.i][1] as tbl,
                   v_expected_policies[s.i][2] as pol,
                   v_expected_policies[s.i][3] as cmd
              from generate_subscripts(v_expected_policies, 1) as s(i)) e
      left join pg_policies p
        on p.schemaname = 'public' and p.tablename = e.tbl
       and p.policyname = e.pol and p.cmd = e.cmd
     where p.policyname is null;

  return query
    select 'unexpected_policy', p.tablename::text || '.' || p.policyname::text,
           'policy ' || p.cmd || ' is not in the reviewed inventory'
      from pg_policies p
     where p.schemaname = 'public'
       and not exists (
         select 1
           from generate_subscripts(v_expected_policies, 1) as s(i)
          where v_expected_policies[s.i][1] = p.tablename
            and v_expected_policies[s.i][2] = p.policyname
            and v_expected_policies[s.i][3] = p.cmd
       );

  return query
    select 'policy_without_membership_guard', p.tablename::text || '.' || p.policyname::text,
           'policy expression does not reference is_member/is_owner'
      from pg_policies p
     where p.schemaname = 'public'
       and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not like '%is_member%'
       and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not like '%is_owner%';

  return query
    select 'update_policy_without_check', p.tablename::text || '.' || p.policyname::text,
           'UPDATE policy has no WITH CHECK, so tenant_id could be reassigned'
      from pg_policies p
     where p.schemaname = 'public' and p.cmd = 'UPDATE' and p.with_check is null;

  return query
    select 'view_not_invoker', c.relname::text, 'view is not security_invoker'
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
       and not exists (
         select 1 from unnest(coalesce(c.reloptions, '{}'::text[])) o
          where o = 'security_invoker=on'
       );

  return query
    select 'definer_without_search_path', p.proname::text, 'security definer without a pinned search_path'
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
          where c like 'search_path=%'
       );

  return query
    select 'definer_without_membership', p.proname::text,
           'security definer function has no is_member/is_owner check'
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and p.proname <> all (v_definer_allowlist)
       and not exists (select 1 from pg_event_trigger e where e.evtfoid = p.oid)
       and pg_get_functiondef(p.oid) not like '%is_member%'
       and pg_get_functiondef(p.oid) not like '%is_owner%';

  return query
    select 'internal_function_exposed', f, 'anon/authenticated/public may execute this internal function'
      from unnest(v_internal_functions) as f
     where exists (
       select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = f
          and (has_function_privilege('anon', p.oid, 'EXECUTE')
            or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
     );

  return query
    select 'fk_not_tenant_bound', con.conname::text,
           format('%s -> %s does not include tenant_id', child.relname, parent.relname)
      from pg_constraint con
      join pg_class child on child.oid = con.conrelid
      join pg_class parent on parent.oid = con.confrelid
      join pg_namespace n on n.oid = child.relnamespace
     where con.contype = 'f' and n.nspname = 'public'
       and exists (select 1 from pg_attribute a where a.attrelid = child.oid and a.attname = 'tenant_id' and not a.attisdropped)
       and exists (select 1 from pg_attribute a where a.attrelid = parent.oid and a.attname = 'tenant_id' and not a.attisdropped)
       and not (
         exists (select 1 from pg_attribute a where a.attrelid = child.oid and a.attname = 'tenant_id' and a.attnum = any (con.conkey))
         and exists (select 1 from pg_attribute a where a.attrelid = parent.oid and a.attname = 'tenant_id' and a.attnum = any (con.confkey))
       );

  for v_view in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
  loop
    if not has_table_privilege('authenticated', format('public.%I', v_view), 'SELECT') then
      kind := 'view_grant_missing';
      object := v_view;
      detail := 'authenticated cannot select this view';
      return next;
    end if;
  end loop;

  return;
end;
$$;

revoke all on function public.schema_guard_report() from public, anon, authenticated;
grant execute on function public.schema_guard_report() to service_role;

-- A new function is visible to PostgREST only after a schema-cache reload.
select pg_notify('pgrst', 'reload schema');
