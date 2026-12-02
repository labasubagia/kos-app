-- Make the unscoped billing path service-role only (issue #161, follow-up to #157).
--
-- `generate_bills(text, uuid)` keeps a branch for the monthly cron: when
-- `auth.uid()` is null it bills every tenant. That is intentional for the
-- scheduler, but the function was also granted to `authenticated`, so the only
-- thing preventing a signed-in request from reaching that branch was the JWT
-- being present. The app no longer calls it — the UI goes through
-- `generate_bills_for_tenant` / `generate_bills_for_contract`, which derive the
-- tenant in Postgres and check `is_member` — so the grant can go. The cron runs
-- as the function owner, and `service_role` keeps its execute grant.
revoke execute on function public.generate_bills(text, uuid) from authenticated;

-- Belt and braces: the helper below is the only thing that writes bills, so it
-- should refuse an unscoped call whenever a user is signed in, whichever caller
-- it is reached through.
create or replace function public.generate_bills_in_scope(
  p_period text,
  p_contract_id uuid default null,
  p_tenant_ids uuid[] default null
)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  v_created int := 0;
  v_contract record;
  v_amount numeric;
  v_late boolean;
  v_prior_period text;
  v_due_date date;
begin
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  -- Only the scheduler (no JWT) may generate for every tenant.
  if auth.uid() is not null and p_tenant_ids is null then
    raise exception 'scoped callers must pass tenant ids';
  end if;

  v_prior_period := to_char(
    (to_date(p_period || '-01', 'YYYY-MM-DD') - interval '1 month'),
    'YYYY-MM');

  for v_contract in
    select c.id as contract_id, c.tenant_id, c.monthly_rent, c.late_fee_per_period,
           c.grace_days, c.start_date
      from public.contracts c
     where c.active
       and (p_contract_id is null or c.id = p_contract_id)
       and (p_tenant_ids is null or c.tenant_id = any (p_tenant_ids))
       and p_period between to_char(c.start_date, 'YYYY-MM')
                        and coalesce(to_char(c.end_date, 'YYYY-MM'), '9999-12')
  loop
    -- The due date belongs to the contract, so it is computed inside the loop.
    v_due_date := public.due_date_for(p_period, v_contract.start_date);

    v_late := exists (
      select 1
        from public.bills b
       where b.contract_id = v_contract.contract_id
         and b.tenant_id = v_contract.tenant_id
         and b.period = v_prior_period
         and b.status <> 'paid'
         and (public.business_today() - b.due_date) > v_contract.grace_days
    );
    v_amount := v_contract.monthly_rent + case when v_late then v_contract.late_fee_per_period else 0 end;

    insert into public.bills (tenant_id, contract_id, period, amount, due_date)
    values (v_contract.tenant_id, v_contract.contract_id, p_period, v_amount, v_due_date)
    on conflict (contract_id, period) do nothing;

    if found then v_created := v_created + 1; end if;
  end loop;

  return v_created;
end;
$$;
revoke all on function public.generate_bills_in_scope(text, uuid, uuid[])
  from public, anon, authenticated;

-- The guard report now asserts the legacy entry point is internal too, so the
-- grant cannot come back unnoticed.
create or replace function public.schema_guard_report()
returns table (kind text, object text, detail text)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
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
$$;

comment on function public.schema_guard_report() is
	'Compares the applied schema with the reviewed guard inventory (RLS, policies, grants, definer functions, tenant-bound FKs). No rows = no drift.';

revoke all on function public.schema_guard_report() from public, anon, authenticated;
grant execute on function public.schema_guard_report() to service_role;

-- A replaced function is visible to PostgREST only after a schema-cache reload.

select pg_notify('pgrst', 'reload schema');
