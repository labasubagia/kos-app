-- A correctly migrated hosted project must report zero deviations
-- (issue #151).
--
-- 20260101000027 compared the applied schema with the reviewed inventory, but it
-- only saw the local Docker stack where CI runs. Hosted Supabase creates its own
-- `public.rls_auto_enable()` (SECURITY DEFINER, bound to an event trigger, turns
-- RLS on for newly created tables), so the report flagged a platform object as a
-- missing membership check — a false positive that would fail the guard test on
-- any hosted project.
--
-- Two changes, both narrow: event-trigger functions are skipped generically
-- (they run at DDL time, never as an app RPC), and the platform name is also
-- allowlisted in case the binding is not visible to a database owner. The report
-- otherwise behaves exactly as in 20260101000027.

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
    'generate_bills_in_scope', 'memberships_guard_last_owner', 'schema_guard_report'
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

-- A new function is visible to PostgREST only after a schema-cache reload.

comment on function public.schema_guard_report() is
	'Compares the applied schema with the reviewed guard inventory (RLS, policies, grants, definer functions, tenant-bound FKs). No rows = no drift.';

revoke all on function public.schema_guard_report() from public, anon, authenticated;
grant execute on function public.schema_guard_report() to service_role;

-- A replaced function is visible to PostgREST only after a schema-cache reload.
select pg_notify('pgrst', 'reload schema');
