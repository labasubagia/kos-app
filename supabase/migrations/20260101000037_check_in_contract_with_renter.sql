-- Create the renter and the contract together (issue #177).
--
-- The check-in dialog used to require the renter to exist first: an owner with a
-- first-time renter had to leave the dialog, create the renter on the Renters
-- page, come back, and pick them again. The new RPC writes both rows in one
-- statement, so Cancel/Escape/outside-click can never leave an orphan renter
-- behind - nothing is written until the dialog is submitted.
--
-- The contract insert stays in `check_in_contract`: this function only resolves
-- the tenant from the room, checks membership, inserts the renter, then delegates.
-- An error from the delegate rolls the renter insert back with it.

create or replace function public.check_in_contract_with_renter(
	p_renter_name text,
	p_renter_phone text,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_grace_days int default 0,
	p_late_fee_per_period numeric default 0,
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

	-- Named arguments: the contract RPC still carries a trailing
	-- `p_due_day` default between deposit and grace days, so a positional
	-- 8-argument call would bind the late fee to the integer grace parameter.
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

-- A new function is visible to PostgREST only after a schema-cache reload.
select pg_notify('pgrst', 'reload schema');
