-- A bill follows the stay, not the calendar (#382).
--
-- `bills.due_date` follows the check-in day: the bill of a period falls due on the same
-- day of that month, clamped to a short month. The window that allowed a period was
-- written in calendar months instead:
--
--   p_period between to_char(c.start_date, 'YYYY-MM') and to_char(c.end_date, 'YYYY-MM')
--
-- The two units agree only for a stay that starts on the first day of a month and ends
-- on the last. A stay of one year from 02 Oct 2026 to 02 Oct 2027 therefore received
-- thirteen bills, and the thirteenth covered a month that starts after the renter left.
--
-- The window reads the due date now: a period is billable when its due date falls inside
-- the stay. `contracts.end_date` is the day the stay ends, so the day the renter leaves
-- and the last day the stay does not cover. That is the same reading the check-out
-- applies to its leaving day, so one rule answers both questions.
--
-- The check-in also writes the bill of its own month. The sweep runs on the first day of
-- a month, so a check-in on any other day had no bill for its first month until the owner
-- pressed "Generate bills" by hand.
--
-- The final partial month is charged in full: this workspace has no proration rule, and
-- the app states that instead of inventing one.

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
       -- The stay window in the unit of the bill: the period's due date. A period whose
       -- due date is before the day the stay starts belongs to nobody, and one whose due
       -- date has reached the day the stay ends covers time the renter never had.
       and public.due_date_for(p_period, c.start_date) >= c.start_date
       and (c.end_date is null or public.due_date_for(p_period, c.start_date) < c.end_date)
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

-- The check-in writes the bill of the month it starts in. The helper already holds the
-- due-date and the late-fee rules, and it is idempotent on `(contract_id, period)`, so a
-- second press of "Generate bills" for the same month adds nothing.

CREATE OR REPLACE FUNCTION public.check_in_contract(p_renter_id uuid, p_room_id uuid, p_start_date date, p_end_date date, p_monthly_rent numeric, p_deposit numeric DEFAULT 0, p_due_day integer DEFAULT NULL::integer, p_grace_days integer DEFAULT NULL::integer, p_late_fee_per_period numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
	v_tenant_id uuid;
	v_renter_tenant_id uuid;
	v_room_service public.room_status;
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
$function$
