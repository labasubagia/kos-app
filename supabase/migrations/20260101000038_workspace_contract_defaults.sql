-- Workspace defaults for contract policy (issue #179).
--
-- Grace days and the late fee are workspace policy, not a fact about one
-- contract. They live on `tenants`; a check-in that leaves either argument null
-- inherits the workspace value, while an explicit number (including 0) still
-- overrides it for that contract. The old client sends 0, so its behaviour does
-- not change.
alter table public.tenants
	add column if not exists grace_days int not null default 0 check (grace_days >= 0),
	add column if not exists late_fee_per_period numeric(12,2) not null default 0 check (late_fee_per_period >= 0);

-- Same argument list as 20260101000025, only the two defaults change. A replaced
-- default does not change the function identity, so no drop is needed.
create or replace function public.check_in_contract(
	p_renter_id uuid,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_due_day int default null, -- deprecated: ignored, derived from p_start_date
	p_grace_days int default null,
	p_late_fee_per_period numeric default null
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
	v_grace_days int;
	v_late_fee_per_period numeric;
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
	if p_grace_days is not null and p_grace_days < 0 then
		raise exception 'grace days cannot be negative';
	end if;
	if p_late_fee_per_period is not null and p_late_fee_per_period < 0 then
		raise exception 'late fee cannot be negative';
	end if;

	select coalesce(p_grace_days, t.grace_days), coalesce(p_late_fee_per_period, t.late_fee_per_period)
		into v_grace_days, v_late_fee_per_period
		from public.tenants t where t.id = v_tenant_id;

	insert into public.contracts (
		tenant_id, renter_id, room_id, start_date, end_date,
		monthly_rent, deposit, grace_days, late_fee_per_period
	) values (
		v_tenant_id, p_renter_id, p_room_id, p_start_date, p_end_date,
		p_monthly_rent, p_deposit, v_grace_days, v_late_fee_per_period
	) returning id into v_contract_id;

	update public.rooms set status = 'occupied' where id = p_room_id and tenant_id = v_tenant_id;
	return v_contract_id;
end;
$$;

grant execute on function public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, int, numeric) to authenticated;

-- The combined renter+contract path gets the same nullable defaults.
create or replace function public.check_in_contract_with_renter(
	p_renter_name text,
	p_renter_phone text,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_grace_days int default null,
	p_late_fee_per_period numeric default null,
	p_renter_email text default null,
	p_renter_nik text default null
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_renter_id uuid;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;

	select tenant_id into v_tenant_id from public.rooms where id = p_room_id;
	if v_tenant_id is null then raise exception 'room not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	if p_renter_name is null or btrim(p_renter_name) = '' then
		raise exception 'renter name required';
	end if;
	if p_renter_phone is null or btrim(p_renter_phone) = '' then
		raise exception 'renter phone required';
	end if;

	insert into public.renters (tenant_id, name, phone, email, nik)
	values (
		v_tenant_id,
		btrim(p_renter_name),
		btrim(p_renter_phone),
		nullif(btrim(p_renter_email), ''),
		nullif(btrim(p_renter_nik), '')
	) returning id into v_renter_id;

	return public.check_in_contract(
		p_renter_id := v_renter_id,
		p_room_id := p_room_id,
		p_start_date := p_start_date,
		p_end_date := p_end_date,
		p_monthly_rent := p_monthly_rent,
		p_deposit := p_deposit,
		p_grace_days := p_grace_days,
		p_late_fee_per_period := p_late_fee_per_period
	);
end;
$$;

grant execute on function public.check_in_contract_with_renter(
	text, text, uuid, date, date, numeric, numeric, int, numeric, text, text
) to authenticated;

select pg_notify('pgrst', 'reload schema');
