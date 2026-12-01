-- Bind the tenant into every cross-table reference (issue #138, audit S2).
--
-- RLS checks the row being written, never the rows it points at. With id-only
-- foreign keys a member of tenant A could insert a row of A that references a
-- row of tenant B (a payment on B's bill, a contract on B's renter), and the
-- privileged SECURITY DEFINER aggregates (`record_payment`,
-- `check_out_contract`) would then count it: B's outstanding balance, payment
-- eligibility and deposit refund changed without a single B row being writable.
--
-- A foreign id has to be known to be abused (a removed admin keeps old ids), so
-- this is an integrity defect rather than a read leak (`security_invoker` views
-- hide the foreign row). It is still fixed at the strongest layer: each parent
-- gets a `(id, tenant_id)` unique key and each child references that pair, so
-- Postgres itself rejects a cross-tenant reference and no policy, RPC or future
-- client can reintroduce one.
--
-- Nothing here is backward compatible in the "old rows stay valid" sense only:
-- existing rows already satisfy the composite keys (every child row was written
-- with a tenant_id matching its parent's), so the constraints validate in place.

-- --- 1. the key each child references -----------------------------------------
-- contracts already has contracts_id_tenant_unique (20260101000002).
alter table public.renters add constraint renters_id_tenant_unique unique (id, tenant_id);
alter table public.rooms add constraint rooms_id_tenant_unique unique (id, tenant_id);
alter table public.locations add constraint locations_id_tenant_unique unique (id, tenant_id);
alter table public.buildings add constraint buildings_id_tenant_unique unique (id, tenant_id);
alter table public.bills add constraint bills_id_tenant_unique unique (id, tenant_id);

-- --- 2. replace the id-only references ----------------------------------------
-- Names kept from the inline `references` in the original CREATE TABLEs.

-- contracts.renter_id -> renters: a contract may only name a renter of its own tenant.
alter table public.contracts drop constraint contracts_renter_id_fkey;
alter table public.contracts add constraint contracts_renter_tenant_fkey
  foreign key (renter_id, tenant_id) references public.renters (id, tenant_id) on delete restrict;

-- contracts.room_id -> rooms: same, plus the 1-active-contract index stays on (room_id, tenant_id).
alter table public.contracts drop constraint contracts_room_id_fkey;
alter table public.contracts add constraint contracts_room_tenant_fkey
  foreign key (room_id, tenant_id) references public.rooms (id, tenant_id) on delete restrict;

-- payments.bill_id -> bills: a payment can only pay a bill of its own tenant.
alter table public.payments drop constraint payments_bill_id_fkey;
alter table public.payments add constraint payments_bill_tenant_fkey
  foreign key (bill_id, tenant_id) references public.bills (id, tenant_id) on delete cascade;

-- buildings.location_id -> locations.
alter table public.buildings drop constraint buildings_location_id_fkey;
alter table public.buildings add constraint buildings_location_tenant_fkey
  foreign key (location_id, tenant_id) references public.locations (id, tenant_id) on delete cascade;

-- rooms.building_id -> buildings.
alter table public.rooms drop constraint rooms_building_id_fkey;
alter table public.rooms add constraint rooms_building_tenant_fkey
  foreign key (building_id, tenant_id) references public.buildings (id, tenant_id) on delete restrict;

-- expenses.location_id / building_id -> locations / buildings. Both stay
-- nullable and keep their old behaviour: deleting the parent clears just that
-- column, not the tenant_id (PostgreSQL 15 column list on SET NULL).
alter table public.expenses drop constraint expenses_location_id_fkey;
alter table public.expenses add constraint expenses_location_tenant_fkey
  foreign key (location_id, tenant_id) references public.locations (id, tenant_id)
  on delete set null (location_id);

alter table public.expenses drop constraint expenses_building_id_fkey;
alter table public.expenses add constraint expenses_building_tenant_fkey
  foreign key (building_id, tenant_id) references public.buildings (id, tenant_id)
  on delete set null (building_id);

-- --- 3. privileged aggregates: never count a foreign tenant -------------------
-- The composite keys already make a cross-tenant payment impossible. The tenant
-- predicates below are defence in depth: these functions run as the definer, so
-- they are the one place where a future RLS/FK regression would go unnoticed.

create or replace function public.check_out_contract(p_contract_id uuid, p_deductions numeric default 0)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_room_id uuid;
  v_deposit numeric;
  v_arrears numeric;
  v_refund numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, room_id, deposit into v_tenant_id, v_active, v_room_id, v_deposit
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract already closed'; end if;
  if p_deductions < 0 then raise exception 'deductions cannot be negative'; end if;

  select coalesce(sum(b.amount - coalesce(
    (select sum(p.amount) from public.payments p
      where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
    into v_arrears
    from public.bills b
    where b.contract_id = p_contract_id
      and b.tenant_id = v_tenant_id
      and b.status <> 'paid';

  v_refund := greatest(0, v_deposit - v_arrears - p_deductions);

  update public.contracts set active = false, end_date = coalesce(end_date, current_date)
    where id = p_contract_id and tenant_id = v_tenant_id;
  update public.rooms set status = 'available' where id = v_room_id and tenant_id = v_tenant_id;

  return v_refund;
end;
$$;

grant execute on function public.check_out_contract(uuid, numeric) to authenticated;

create or replace function public.record_payment(
	p_contract_id uuid,
	p_amount numeric,
	p_method public.payment_method default 'cash',
	p_date date default public.business_today(),
	p_notes text default null,
	p_bill_id uuid default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_outstanding numeric;
	v_bill_status public.bill_status;
	v_bill_balance numeric;
	v_remaining numeric;
	v_bill record;
	v_applied numeric;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;
	if p_amount <= 0 then raise exception 'payment amount must be > 0'; end if;

	select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
	if v_tenant_id is null then raise exception 'contract not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	if p_bill_id is null then
		-- FIFO: the payment must fit into the contract's total outstanding balance.
		select coalesce(sum(b.amount - coalesce(
				(select sum(p.amount) from public.payments p
				  where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
			into v_outstanding
			from public.bills b
		 where b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id
		   and b.status <> 'paid';

		if p_amount > v_outstanding then
			raise exception 'overpayment: payment exceeds total outstanding balance by %',
				p_amount - v_outstanding;
		end if;
	else
		-- One chosen bill: it must belong to the contract and cover the amount.
		select b.status,
		       b.amount - coalesce((select sum(p.amount) from public.payments p
		                             where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)
			into v_bill_status, v_bill_balance
			from public.bills b
		 where b.id = p_bill_id
		   and b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id;

		if not found then
			raise exception 'bill not found for this contract';
		end if;
		if v_bill_status = 'paid' or v_bill_balance <= 0 then
			raise exception 'bill is already paid';
		end if;
		if p_amount > v_bill_balance then
			raise exception 'overpayment: payment exceeds the bill balance by %',
				p_amount - v_bill_balance;
		end if;
	end if;

	v_remaining := p_amount;

	for v_bill in
		select b.id, b.amount,
		       coalesce((select sum(p.amount) from public.payments p
		                  where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0) as paid
		  from public.bills b
		 where b.contract_id = p_contract_id
		   and b.tenant_id = v_tenant_id
		   and b.status <> 'paid'
		   and (p_bill_id is null or b.id = p_bill_id)
		 order by b.period, b.due_date
	loop
		exit when v_remaining <= 0;
		v_applied := least(v_remaining, v_bill.amount - v_bill.paid);
		if v_applied <= 0 then continue; end if;

		insert into public.payments (tenant_id, bill_id, date, amount, method, notes)
		values (v_tenant_id, v_bill.id, p_date, v_applied, p_method, p_notes);

		update public.bills
		   set status = (case
		     when (select coalesce(sum(p.amount), 0) from public.payments p
		            where p.bill_id = v_bill.id and p.tenant_id = v_tenant_id) >= amount then 'paid'
		     else 'partial'
		   end)::public.bill_status
		 where id = v_bill.id and tenant_id = v_tenant_id;

		v_remaining := v_remaining - v_applied;
	end loop;
end;
$$;

grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text, uuid)
	to authenticated;

-- Late-fee lookup in bill generation: keep it inside the contract's tenant even
-- though contract_id alone is already unambiguous.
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

-- Internal only: no direct HTTP role may call the scoped loop.
revoke all on function public.generate_bills_in_scope(text, uuid, uuid[])
  from public, anon, authenticated;

-- --- 4. check-in must not accept a renter of another tenant -------------------
-- The room's tenant was validated before the insert, but p_renter_id was taken
-- as given; the composite FK now rejects it too. The explicit check keeps the
-- error readable ("renter belongs to another tenant") instead of a raw FK
-- violation.
create or replace function public.check_in_contract(
	p_renter_id uuid,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_due_day int default null, -- deprecated: ignored, derived from p_start_date
	p_grace_days int default 0,
	p_late_fee_per_period numeric default 0
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_renter_tenant_id uuid;
	v_room_status public.room_status;
	v_contract_id uuid;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;

	select tenant_id into v_tenant_id from public.rooms where id = p_room_id;
	if v_tenant_id is null then raise exception 'room not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	select tenant_id into v_renter_tenant_id from public.renters where id = p_renter_id;
	if v_renter_tenant_id is null then raise exception 'renter not found'; end if;
	if v_renter_tenant_id <> v_tenant_id then raise exception 'renter belongs to another tenant'; end if;

	select status into v_room_status from public.rooms where id = p_room_id;
	if v_room_status <> 'available' then raise exception 'room is not available'; end if;

	if p_start_date is null then raise exception 'start date required'; end if;
	if p_end_date is not null and p_end_date <= p_start_date then
		raise exception 'end date must be after start date';
	end if;
	if p_monthly_rent < 0 then raise exception 'monthly rent cannot be negative'; end if;
	if p_deposit < 0 then raise exception 'deposit cannot be negative'; end if;

	insert into public.contracts (
		tenant_id, renter_id, room_id, start_date, end_date,
		monthly_rent, deposit, grace_days, late_fee_per_period
	) values (
		v_tenant_id, p_renter_id, p_room_id, p_start_date, p_end_date,
		p_monthly_rent, p_deposit, p_grace_days, p_late_fee_per_period
	) returning id into v_contract_id;

	update public.rooms set status = 'occupied' where id = p_room_id and tenant_id = v_tenant_id;
	return v_contract_id;
end;
$$;

grant execute on function public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, int, numeric) to authenticated;

-- 'extend_contract' is already contract-scoped, but keep the tenant in the guard.
create or replace function public.extend_contract(p_contract_id uuid, p_new_end_date date)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_end_date date;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select tenant_id, active, end_date into v_tenant_id, v_active, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract is closed'; end if;
  if p_new_end_date is null or p_new_end_date <= v_end_date then
    raise exception 'new end date must be after current end date';
  end if;
  update public.contracts set end_date = p_new_end_date
    where id = p_contract_id and tenant_id = v_tenant_id;
end;
$$;

grant execute on function public.extend_contract(uuid, date) to authenticated;

-- A replaced function is visible to PostgREST only after a schema-cache reload.
select pg_notify('pgrst', 'reload schema');
