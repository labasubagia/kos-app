-- A room holds one stay at a time (#412).
--
-- `check_in_contract` refused a room only while another contract of it was `active`.
-- A check-in with a past start date therefore entered a room whose earlier stay was
-- already closed, and the two date ranges could overlap. The timeline then painted two
-- bars on one lane: the lower bar hid the upper bar, and the two colors mixed.
--
-- The guard now reads the dates of every contract of the room. The real end of a stay is
-- `coalesce(checked_out_on, end_date)`, the same end that the dashboard, the timeline and
-- the views read (#390). A null end is open-ended, so it overlaps every later stay.
--
-- `end_date` is the day the stay ends and the renter does not occupy it, so two stays meet
-- without a gap when the second one starts on the first one's end date. The test is
-- therefore half-open: an overlap needs a start before the other end and an end after the
-- other start.
--
-- The active-hold message stays: a running contract stops the call with the sentence the
-- app already shows. The new sentence covers a closed stay, and it names the renter and
-- the days, so the owner can see which stay blocks the room.

create or replace function public.check_in_contract(
	p_renter_id uuid,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_due_day integer default null,
	p_grace_days integer default null,
	p_late_fee_per_period numeric default null
)
returns uuid
language plpgsql security definer
set search_path to 'public'
as $$
declare
	v_tenant_id uuid;
	v_renter_tenant_id uuid;
	v_room_service public.room_status;
	v_contract_id uuid;
	v_grace_days int;
	v_late_fee_per_period numeric;
	v_other_name text;
	v_other_start date;
	v_other_end date;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;

	select tenant_id into v_tenant_id from public.rooms where id = p_room_id;
	if v_tenant_id is null then raise exception 'room not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	select tenant_id into v_renter_tenant_id from public.renters where id = p_renter_id;
	if v_renter_tenant_id is null then raise exception 'renter not found'; end if;
	if v_renter_tenant_id <> v_tenant_id then raise exception 'renter belongs to another tenant'; end if;

	select status into v_room_service from public.rooms where id = p_room_id;
	if v_room_service = 'maintenance' then raise exception 'room is out of service'; end if;
	if exists (select 1 from public.contracts c where c.room_id = p_room_id and c.active) then
		raise exception 'a stay already holds this room';
	end if;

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

	-- A closed stay keeps its days, so the new stay must not share them (#412).
	select r.name, c.start_date, coalesce(c.checked_out_on, c.end_date)
		into v_other_name, v_other_start, v_other_end
		from public.contracts c
		join public.renters r on r.id = c.renter_id
	 where c.room_id = p_room_id
	   and c.start_date < coalesce(p_end_date, 'infinity'::date)
	   and (
		   coalesce(c.checked_out_on, c.end_date) is null
		   or coalesce(c.checked_out_on, c.end_date) > p_start_date
	   )
	 order by c.start_date
	 limit 1;

	if found then
		raise exception 'the stay overlaps the stay of % from % to %',
			v_other_name,
			v_other_start,
			coalesce(v_other_end::text, 'no end date');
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

	-- The first bill exists the moment the stay does. A stay booked ahead gets it too,
	-- with a due date in the future, which is what the Bills page shows as upcoming.
	perform public.generate_bills_in_scope(
		to_char(p_start_date, 'YYYY-MM'), v_contract_id, array[v_tenant_id]::uuid[]);

	return v_contract_id;
end;
$$;
