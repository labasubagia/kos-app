-- Scope bill generation by caller (issue #137).
--
-- The cron-grade `generate_bills(text, uuid)` loops over every active contract
-- in every tenant. It is a SECURITY DEFINER function and was granted to
-- `authenticated`, so any signed-in user could write bills into other tenants.
-- Keep its signature (old bundles still call it) but scope it whenever a JWT
-- is present; with no JWT it remains the scheduler/service-role path. Also
-- expose two explicit tenant-scoped entry points for the UI:
--
--   generate_bills_for_contract(p_period, p_contract_id) — one contract
--   generate_bills_for_tenant(p_period)                  — caller's tenants
--
-- Both derive the tenant from Postgres state and check `is_member` before any
-- write. The shared billing logic lives in one private helper so the due-date
-- and late-fee rules stay single-source.

-- --- shared implementation -----------------------------------------------------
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

-- Internal only: no direct HTTP role may call the scoped loop.
revoke all on function public.generate_bills_in_scope(text, uuid, uuid[])
  from public, anon, authenticated;

-- --- legacy/scheduler entry point ---------------------------------------------
-- Same signature and defaults as before: the cron schedule
-- (`select public.generate_bills()`) runs without a JWT and still covers all
-- tenants. An authenticated caller is scoped to its own memberships, which
-- keeps older UI bundles safe during a rolling deploy.
create or replace function public.generate_bills(
  p_period text default to_char(public.business_today(), 'YYYY-MM'),
  p_contract_id uuid default null
)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_ids uuid[];
  v_tenant_id uuid;
begin
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  if auth.uid() is not null then
    if p_contract_id is not null then
      select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
      if v_tenant_id is null then raise exception 'contract not found'; end if;
      if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
      v_tenant_ids := array[v_tenant_id];
    else
      select array_agg(tenant_id) into v_tenant_ids
        from public.memberships
       where user_id = auth.uid();
      if coalesce(array_length(v_tenant_ids, 1), 0) = 0 then
        raise exception 'user is not a member of any tenant';
      end if;
    end if;
  end if;

  return public.generate_bills_in_scope(p_period, p_contract_id, v_tenant_ids);
end;
$$;

revoke all on function public.generate_bills(text, uuid) from public, anon;
grant execute on function public.generate_bills(text, uuid) to authenticated, service_role;

-- --- user entry point: one contract -------------------------------------------
create or replace function public.generate_bills_for_contract(
  p_period text default to_char(public.business_today(), 'YYYY-MM'),
  p_contract_id uuid default null
)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_contract_id is null then raise exception 'contract id required'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

  return public.generate_bills_in_scope(p_period, p_contract_id, array[v_tenant_id]);
end;
$$;

revoke all on function public.generate_bills_for_contract(text, uuid) from public, anon;
grant execute on function public.generate_bills_for_contract(text, uuid) to authenticated;

-- --- user entry point: caller's tenant(s) -------------------------------------
-- A user may legitimately be an admin of more than one tenant. Generate for
-- every tenant they belong to, never for the whole database.
create or replace function public.generate_bills_for_tenant(
  p_period text default to_char(public.business_today(), 'YYYY-MM')
)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_ids uuid[];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  select array_agg(tenant_id) into v_tenant_ids
    from public.memberships
   where user_id = auth.uid();

  if coalesce(array_length(v_tenant_ids, 1), 0) = 0 then
    raise exception 'user is not a member of any tenant';
  end if;

  return public.generate_bills_in_scope(p_period, null, v_tenant_ids);
end;
$$;

revoke all on function public.generate_bills_for_tenant(text) from public, anon;
grant execute on function public.generate_bills_for_tenant(text) to authenticated;

-- New RPCs must be visible to PostgREST before the UI bundle arrives.
select pg_notify('pgrst', 'reload schema');
