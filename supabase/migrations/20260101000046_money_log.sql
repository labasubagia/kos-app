-- Money that leaves the workspace now leaves a line behind (#393).
--
-- Two actions took money out and recorded nothing. A check-out with a deduction
-- returned less than the deposit and stored neither the deduction nor the refund, so
-- the owner could not answer "why did this renter get 750000 of a 950000 deposit?"
-- one month later. A deleted bill took its payments with it, because
-- `payments.bill_id` is ON DELETE CASCADE, so a month's income dropped and no page
-- explained the drop.
--
-- This migration adds one append-only table and makes the two actions write to it.
-- It does not move money: it records the decision.
--
-- Read `money_events.amount` as the effect on the workspace's cash. A refund leaves
-- the workspace, so it is negative. A deleted charge never became income, so it is
-- negative. A deleted expense was spending that never happened, so it is positive. A
-- deduction is negative because the renter did not get that money back. The log
-- explains the totals on the Finance page; it does not add to them.

create table public.money_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null
    check (kind in ('checked_out', 'deduction', 'bill_deleted', 'expense_deleted')),
  -- The row these events describe may go away, and the line must survive it. The
  -- snapshot columns below are why a deleted bill still reads with a renter and a
  -- period. Both references are tenant-bound, so a line can never point at the row of
  -- another workspace; the `tenant_id` of a line and of its contract cannot differ.
  contract_id uuid,
  bill_id uuid,
  renter_name text,
  room_name text,
  period text,
  amount numeric(12, 2) not null,
  note text,
  actor uuid,
  constraint money_events_contract_tenant_fkey
    foreign key (contract_id, tenant_id) references public.contracts (id, tenant_id)
    on delete set null (contract_id),
  constraint money_events_bill_tenant_fkey
    foreign key (bill_id, tenant_id) references public.bills (id, tenant_id)
    on delete set null (bill_id),
  -- The day the money moved, which is not always the day of the click: a check-out
  -- records the day the stay ended.
  at date not null default public.business_today(),
  recorded_at timestamptz not null default now()
);

comment on table public.money_events is
  'Append-only record of money that leaves the workspace. Written by the RPCs only; no app role can insert, update or delete a row.';
comment on column public.money_events.amount is
  'Signed effect on the workspace cash: a refund, a deleted charge and a deduction are negative, a deleted expense is positive.';
comment on column public.money_events.renter_name is
  'Snapshot of the renter, so the line reads after the contract or the bill is gone. Null for an expense, which has no renter.';
comment on column public.money_events.period is
  'The bill period, or the month of the event.';

create index money_events_tenant_at_idx on public.money_events (tenant_id, at desc);

alter table public.money_events enable row level security;

-- A member reads the log of the workspace. There is no insert, update or delete
-- policy: the only writer is a `security definer` function, and the guard below stops
-- even a definer from changing a line after it is written.
create policy business_select on public.money_events
  for select using (public.is_member(tenant_id));

revoke all on public.money_events from anon, authenticated;
grant select on public.money_events to authenticated;

create or replace function public.money_events_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- A deleted tenant takes its log with it, which is correct. A row that still has
    -- a tenant is a row somebody is trying to erase.
    if exists (select 1 from public.tenants t where t.id = old.tenant_id) then
      raise exception 'the money log is append-only; a line cannot be deleted';
    end if;
    return old;
  end if;

  -- `contract_id` and `bill_id` are `on delete set null`, and that is the foreign key
  -- keeping its own book: a row this line described is gone. Nothing else may move. An
  -- update that changes any readable column is refused.
  if (new.id, new.tenant_id, new.kind, new.renter_name, new.room_name, new.period,
      new.amount, new.note, new.actor, new.at, new.recorded_at)
     is not distinct from
     (old.id, old.tenant_id, old.kind, old.renter_name, old.room_name, old.period,
      old.amount, old.note, old.actor, old.at, old.recorded_at)
     and (new.contract_id is null or new.contract_id is not distinct from old.contract_id)
     and (new.bill_id is null or new.bill_id is not distinct from old.bill_id)
  then
    return new;
  end if;

  raise exception 'the money log is append-only; a line cannot be changed';
end;
$$;

create trigger money_events_append_only
  before update or delete on public.money_events
  for each row execute function public.money_events_guard();

-- ------------------------------------------------------------------ check-out ---
--
-- The check-out now keeps its settlement: one `checked_out` line that names the
-- deposit, the arrears and the deduction, and one `deduction` line when the owner
-- withholds something. The note is the owner's own sentence, and it is optional, so
-- an older caller keeps working.

drop function if exists public.check_out_contract(uuid, numeric, date);

create or replace function public.check_out_contract(
  p_contract_id uuid,
  p_deductions numeric default 0,
  p_leaving_day date default null,
  p_note text default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_deposit numeric;
  v_start_date date;
  v_end_date date;
  v_today date := public.business_today();
  v_leaving date;
  v_open_period text;
  v_arrears numeric;
  v_refund numeric;
  v_renter_name text;
  v_room_name text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, deposit, start_date, end_date
    into v_tenant_id, v_active, v_deposit, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract already closed'; end if;
  if p_deductions < 0 then raise exception 'deductions cannot be negative'; end if;
  if v_today < v_start_date then
    raise exception 'the stay has not started yet (starts %)', v_start_date;
  end if;

  v_leaving := coalesce(p_leaving_day, least(v_today, coalesce(v_end_date, v_today)));

  if v_leaving < v_start_date then
    raise exception 'the day the stay ends (%) is before the day it starts (%)', v_leaving, v_start_date;
  end if;
  if v_leaving = v_start_date then
    raise exception 'a stay cannot end on the day it starts';
  end if;
  if v_leaving > v_today then
    raise exception 'the day the stay ends (%) is after today (%); a later day is not a check-out', v_leaving, v_today;
  end if;

  select b.period into v_open_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_open_period is not null then
    raise exception 'the bill for % starts on or after the day the stay ends (%) and still has an open balance; settle or delete that bill before the check-out', v_open_period, v_leaving;
  end if;

  delete from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and not exists (select 1 from public.payments p where p.bill_id = b.id);

  select coalesce(sum(b.amount - coalesce(
    (select sum(p.amount) from public.payments p
      where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
    into v_arrears
    from public.bills b
    where b.contract_id = p_contract_id
      and b.tenant_id = v_tenant_id
      and b.status <> 'paid'
      and b.due_date < v_leaving;

  v_refund := greatest(0, v_deposit - v_arrears - p_deductions);

  select rn.name, rm.name
    into v_renter_name, v_room_name
    from public.contracts c
    join public.renters rn on rn.id = c.renter_id
    join public.rooms rm on rm.id = c.room_id
   where c.id = p_contract_id;

  update public.contracts
     set active = false,
         checked_out_on = v_leaving,
         end_date = coalesce(end_date, v_today)
   where id = p_contract_id and tenant_id = v_tenant_id;

  -- One line carries the whole settlement, so the reader needs no second query: the
  -- deposit, the arrears, the deduction and what went back. The deduction gets its own
  -- line because it is the number a renter asks about.
  insert into public.money_events
    (tenant_id, kind, contract_id, renter_name, room_name, amount, note, actor, at)
  values (
    v_tenant_id, 'checked_out', p_contract_id, v_renter_name, v_room_name, -v_refund,
    concat_ws(' · ',
      nullif(btrim(coalesce(p_note, '')), ''),
      format('deposit %s, arrears %s, deduction %s', v_deposit, v_arrears, p_deductions)),
    auth.uid(), v_leaving
  );

  if p_deductions > 0 then
    insert into public.money_events
      (tenant_id, kind, contract_id, renter_name, room_name, amount, note, actor, at)
    values (
      v_tenant_id, 'deduction', p_contract_id, v_renter_name, v_room_name, -p_deductions,
      nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_leaving
    );
  end if;

  return v_refund;
end;
$$;

grant execute on function public.check_out_contract(uuid, numeric, date, text) to authenticated;

-- --------------------------------------------------------------- bill delete ---
--
-- A paid bill no longer disappears with its payments. The owner reverses the money
-- first; the reversal belongs to the money log (#393), which this migration starts.
-- A bill with no payment deletes as before, and writes one line that keeps its period,
-- its amount and the renter it was charged to.
--
-- One line per bill and not one per payment, because a bill that holds money never
-- reaches the delete: the guard answers with the total it holds, and the owner has to
-- reverse that money before the question can be asked again.

create or replace function public.delete_bill(p_bill_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_period text;
  v_amount numeric;
  v_contract_id uuid;
  v_paid numeric;
  v_renter_name text;
  v_room_name text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, period, amount, contract_id
    into v_tenant_id, v_period, v_amount, v_contract_id
    from public.bills where id = p_bill_id;
  if v_tenant_id is null then raise exception 'bill not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

  select coalesce(sum(p.amount), 0) into v_paid
    from public.payments p where p.bill_id = p_bill_id;
  if v_paid > 0 then
    raise exception 'this bill holds % in payments; reverse the payment before the delete', v_paid;
  end if;

  select rn.name, rm.name
    into v_renter_name, v_room_name
    from public.contracts c
    join public.renters rn on rn.id = c.renter_id
    join public.rooms rm on rm.id = c.room_id
   where c.id = v_contract_id;

  delete from public.bills b where b.id = p_bill_id and b.tenant_id = v_tenant_id;

  insert into public.money_events
    (tenant_id, kind, contract_id, renter_name, room_name, period, amount, note, actor, at)
  values (
    v_tenant_id, 'bill_deleted', v_contract_id, v_renter_name, v_room_name, v_period,
    -v_amount, 'Bill deleted before it was paid', auth.uid(), public.business_today()
  );
end;
$$;

grant execute on function public.delete_bill(uuid) to authenticated;

-- ------------------------------------------------------------ expense delete ---
--
-- The same loss, in the other direction: an expense delete lowers the spending on the
-- Finance page and left no line. One row per delete, and the amount is positive here
-- because the spending never happened.

create or replace function public.delete_expense(p_expense_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_amount numeric;
  v_date date;
  v_category text;
  v_place text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select e.tenant_id, e.amount, e.date, e.category::text,
         coalesce(bd.name, lc.name)
    into v_tenant_id, v_amount, v_date, v_category, v_place
    from public.expenses e
    left join public.buildings bd on bd.id = e.building_id
    left join public.locations lc on lc.id = e.location_id
   where e.id = p_expense_id;
  if v_tenant_id is null then raise exception 'expense not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

  delete from public.expenses e where e.id = p_expense_id and e.tenant_id = v_tenant_id;

  insert into public.money_events
    (tenant_id, kind, renter_name, room_name, period, amount, note, actor, at)
  values (
    v_tenant_id, 'expense_deleted', null, v_place, to_char(v_date, 'YYYY-MM'),
    v_amount, concat_ws(' · ', 'Expense deleted', v_category), auth.uid(), public.business_today()
  );
end;
$$;

grant execute on function public.delete_expense(uuid) to authenticated;

-- ------------------------------------------------------------- guard report ---
--
-- `schema_guard_report` carries the policy inventory, so a new table joins it in the
-- migration that adds the table. One policy only: a member reads its own lines, and
-- no role writes them.

CREATE OR REPLACE FUNCTION public.schema_guard_report()
 RETURNS TABLE(kind text, object text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  -- The reviewed policy inventory: every policy a migration is expected to
  -- leave behind. A new policy must be added here in the same PR, which is what
  -- makes this a snapshot instead of a guess.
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
    ['expenses', 'business_delete', 'DELETE']
  ];
  -- SECURITY DEFINER functions that are allowed not to check a membership:
  -- the two policy helpers (they are the check), the bootstrap RPC (no tenant
  -- exists yet), the memberships trigger (it only counts owners), this report,
  -- the internal billing helper — its two user-facing callers check `is_member`
  -- before delegating, and no HTTP role may execute it (check 7) — and the
  -- Supabase platform function that turns RLS on for newly created tables
  -- (`rls_auto_enable`; it is bound to an event trigger, touches no tenant data,
  -- and is not part of this app's API). Event-trigger functions are skipped
  -- generically in check 6 as well; the name is listed because the platform may
  -- create it without the binding visible to a database owner.
  v_definer_allowlist constant text[] := array[
    'is_member', 'is_owner', 'create_tenant_as_owner',
    'memberships_guard_last_owner', 'schema_guard_report',
    'generate_bills_in_scope', 'rls_auto_enable'
  ];
  -- Internal functions no HTTP role may execute.
  v_internal_functions constant text[] := array[
    'generate_bills', 'generate_bills_in_scope',
    'memberships_guard_last_owner', 'schema_guard_report'
  ];
  v_view text;
begin
  -- 1. RLS must be on for every table in public.
  return query
    select 'rls_disabled', c.relname::text, 'row level security is off'
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;

  -- 2. The policy inventory must match: nothing missing, nothing extra.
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

  -- 2b. Every policy must be a membership check. Presence alone is not enough:
  --     a rewrite to `using (true)` would keep the inventory matching while
  --     exposing every tenant's rows.
  return query
    select 'policy_without_membership_guard', p.tablename::text || '.' || p.policyname::text,
           'policy expression does not reference is_member/is_owner'
      from pg_policies p
     where p.schemaname = 'public'
       and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not like '%is_member%'
       and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not like '%is_owner%';

  -- 3. A tenant row must not be movable to another tenant by an UPDATE.
  return query
    select 'update_policy_without_check', p.tablename::text || '.' || p.policyname::text,
           'UPDATE policy has no WITH CHECK, so tenant_id could be reassigned'
      from pg_policies p
     where p.schemaname = 'public' and p.cmd = 'UPDATE' and p.with_check is null;

  -- 4. Every list/aggregate view must run with the caller's RLS.
  return query
    select 'view_not_invoker', c.relname::text, 'view is not security_invoker'
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
       and not exists (
         select 1 from unnest(coalesce(c.reloptions, '{}'::text[])) o
          where o = 'security_invoker=on'
       );

  -- 5. SECURITY DEFINER functions must pin search_path.
  return query
    select 'definer_without_search_path', p.proname::text, 'security definer without a pinned search_path'
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
          where c like 'search_path=%'
       );

  -- 6. A SECURITY DEFINER function that writes must check membership, unless it
  --    is on the allowlist above (audit finding: an RPC without `is_member`).
  return query
    select 'definer_without_membership', p.proname::text,
           'security definer function has no is_member/is_owner check'
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and p.proname <> all (v_definer_allowlist)
       -- A function bound to an event trigger runs at DDL time (platform or
       -- tooling — Supabase's `rls_auto_enable`, for one), never as an app RPC.
       and not exists (select 1 from pg_event_trigger e where e.evtfoid = p.oid)
       and pg_get_functiondef(p.oid) not like '%is_member%'
       and pg_get_functiondef(p.oid) not like '%is_owner%';

  -- 7. Internal functions must not be callable by an HTTP role or PUBLIC.
  return query
    select 'internal_function_exposed', f, 'anon/authenticated/public may execute this internal function'
      from unnest(v_internal_functions) as f
     where exists (
       select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = f
          and (has_function_privilege('anon', p.oid, 'EXECUTE')
            or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
     );

  -- 8. Every cross-table reference between two tenant tables carries tenant_id
  --    on both sides (audit finding S2: id-only foreign keys).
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

  -- 9. Every list view must stay readable by `authenticated` (PostgREST needs
  --    the grant; RLS still filters the rows).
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
$function$
