-- Accept the retired p_due_day argument again (compatibility).
--
-- 20260101000016 removed the parameter. A bundle built before that change still
-- sends it, and PostgREST answers PGRST202 when no function matches the argument
-- names it was given — which breaks check-in for anyone on the old bundle while
-- a deploy rolls out (staging was migrated before the site redeployed).
--
-- The argument is accepted and ignored: contracts.due_day is a generated column
-- derived from start_date, so there is nothing to write. Remove it once no
-- client sends it any more.

drop function if exists public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, numeric);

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
	v_room_status public.room_status;
	v_contract_id uuid;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;

	select tenant_id into v_tenant_id from public.rooms where id = p_room_id;
	if v_tenant_id is null then raise exception 'room not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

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

	update public.rooms set status = 'occupied' where id = p_room_id;
	return v_contract_id;
end;
$$;

grant execute on function public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, int, numeric) to authenticated;
