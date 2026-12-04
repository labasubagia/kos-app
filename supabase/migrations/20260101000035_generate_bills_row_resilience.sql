-- A sweep is not all-or-nothing (issue #201).
--
-- `generate_bills_in_scope` walks every active contract, one insert per row.
-- Deleting a tenant mid-sweep (an owner closes the boarding house at month-end,
-- exactly when the cron fires) makes the next insert fail a foreign key:
-- `bills_contract_tenant_fkey` when the contract went with the tenant,
-- `bills_tenant_id_fkey` when only the tenant row is gone. In plpgsql an
-- unhandled exception aborts the function, so the remaining contracts never get
-- billed - for every other owner, not just the one who left.
--
-- Handling the violation per row keeps the sweep going and the count honest: the
-- skipped row is not counted, the other tenants are billed. The handler is scoped
-- to those two keys, so any other foreign key violation (a real data bug) still
-- aborts loudly. A warning names how many rows were skipped, so a silently
-- unbilled tenant is visible in the Postgres log instead of being inferred from
-- a missing bill.
--
-- Not rewritten as one `insert ... select`: a single statement would still see
-- the concurrent delete at its foreign key check and abort the whole sweep, and
-- it would lose the per-row name this warning carries.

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
  v_skipped int := 0;
  v_constraint text;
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
    -- One contract that vanished mid-sweep must not take the rest with it.
    begin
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
    exception when foreign_key_violation then
      get stacked diagnostics v_constraint = constraint_name;
      -- Only the tenant/contract keys mean "the workspace left while we were
      -- billing"; anything else is a data defect and must stay loud.
      if v_constraint not in ('bills_contract_tenant_fkey', 'bills_tenant_id_fkey') then
        raise;
      end if;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  if v_skipped > 0 then
    raise warning 'generate_bills: skipped % contract(s) whose tenant disappeared during the % sweep; the remaining contracts were billed',
      v_skipped, p_period;
  end if;

  return v_created;
end;
$$;

-- Internal only: no direct HTTP role may call the scoped loop.
revoke all on function public.generate_bills_in_scope(text, uuid, uuid[])
  from public, anon, authenticated;

-- The function body changed, not its signature, so the existing grants on
-- `generate_bills` / `generate_bills_for_tenant` / `generate_bills_for_contract`
-- still stand. PostgREST keeps serving the cached body until it reloads.
select pg_notify('pgrst', 'reload schema');
