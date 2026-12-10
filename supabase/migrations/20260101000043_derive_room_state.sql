-- The occupancy of a room is a fact of its contract (#396).
--
-- `rooms.status` held four values, and three of them copied something a contract
-- already says: `occupied`, `reserved` and `available`. The RPCs, the Rooms page and
-- the seed each wrote one by hand, and nothing tied the column to `contracts`. #391
-- showed the cost: a close that forgot its write left a room locked for good, and a
-- room that read `available` while a stay ran would have let the check-in try again.
--
-- The column now keeps the one state a contract cannot state: out of service. The
-- other three are derived in `v_rooms_list` from the active contract:
--
--   no active contract                    -> available
--   active contract that starts later     -> upcoming   (booked; its first bill exists)
--   active contract that already started  -> occupied
--
-- `upcoming` replaces `reserved` in every reader: a booking is not a property of the
-- room, it is a contract whose stay has not started, and the bills page already calls
-- that stage `upcoming`.

comment on column public.rooms.status is
	'The service state only: available = in service, maintenance = out of service. Occupancy comes from contracts (#396). Do not write occupancy here.';

-- Backfill: the states that only described a contract become the in-service value.
-- `maintenance` is the one the owner decided, so it stays.
update public.rooms set status = 'available' where status in ('occupied', 'reserved');

-- The enum keeps its four labels: Postgres cannot remove a value, and the view below
-- still reads `maintenance`. The constraint stops a new write of the other two.
alter table public.rooms drop constraint if exists rooms_service_state_check;
alter table public.rooms
	add constraint rooms_service_state_check check (status in ('available', 'maintenance'));

drop view if exists public.v_rooms_list cascade; -- dev-db drift: dependents (v_locations_list, v_buildings_list) are rebuilt by 20260101000044

create view public.v_rooms_list
with (security_invoker = on) as
select
	r.id,
	r.tenant_id,
	r.building_id,
	r.name,
	(r.type)::text as type,
	r.capacity,
	r.monthly_rent,
	case
		when r.status = 'maintenance' then 'maintenance'
		when c.id is null then 'available'
		when c.start_date > public.business_today() then 'upcoming'
		else 'occupied'
	end as status,
	b.name as building_name,
	l.name as location_name
from public.rooms r
join public.buildings b on b.id = r.building_id
join public.locations l on l.id = b.location_id
-- At most one row joins: `contracts_single_active_idx` allows one active contract
-- for each room.
left join public.contracts c on c.room_id = r.id and c.active;

grant select on public.v_rooms_list to authenticated;

-- The check-in guard moves to the fact it means: the room is out of service, or a stay
-- already holds it. The room status is no longer a gate, so the column cannot drift
-- into blocking a room that is free.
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
) returns uuid
language plpgsql security definer
set search_path = public
as $$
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

	return v_contract_id;
end;
$$;

-- The check-out no longer writes the room: the derived state follows the contract.
create or replace function public.check_out_contract(
	p_contract_id uuid,
	p_deductions numeric default 0,
	p_leaving_day date default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_room_id uuid;
  v_deposit numeric;
  v_start_date date;
  v_end_date date;
  v_today date := public.business_today();
  v_leaving date;
  v_open_period text;
  v_arrears numeric;
  v_refund numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, room_id, deposit, start_date, end_date
    into v_tenant_id, v_active, v_room_id, v_deposit, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract already closed'; end if;
  if p_deductions < 0 then raise exception 'deductions cannot be negative'; end if;
  -- A start date in the future is legal (a stay booked ahead), so the two cases are
  -- told apart rather than both answered with the same sentence.
  if v_today < v_start_date then
    raise exception 'the stay has not started yet (starts %)', v_start_date;
  end if;

  -- The day the stay ends. A caller that states it owns the value; the guards below keep
  -- it inside the stay. A caller that states nothing keeps the rule of #381: the plan
  -- when it has passed, the check-out day otherwise.
  v_leaving := coalesce(p_leaving_day, least(v_today, coalesce(v_end_date, v_today)));

  if v_leaving < v_start_date then
    raise exception 'the day the stay ends (%) is before the day it starts (%)', v_leaving, v_start_date;
  end if;
  if v_leaving = v_start_date then
    raise exception 'a stay cannot end on the day it starts';
  end if;
  if v_leaving > v_today then
    raise exception 'the day the stay ends (%) is after today (%); a later day is not a check-out', v_leaving, v_today;
  end if;

  -- A bill for a period that starts on or after the day the stay ends is not owed:
  -- the renter never occupies it. A partly paid one stops the check-out, because the
  -- rest of it could never be paid after the contract is closed. The balance is read
  -- here, not `status`: the column is a cache, and a payment written outside the RPC
  -- would not have updated it.
  select b.period into v_open_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_open_period is not null then
    raise exception 'the bill for % starts on or after the day the stay ends (%) and still has an open balance; settle or delete that bill before the check-out', v_open_period, v_leaving;
  end if;

  -- The ones without money are removed: a charge for a period after the stay would
  -- sit on a closed contract, where no payment can reach it. A settled bill stays,
  -- with its receipt, and the refund filter below keeps it out of the arrears.
  delete from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and not exists (select 1 from public.payments p where p.bill_id = b.id);

  -- Arrears is the open balance of the bills that are already due: the same figure
  -- the arrears table shows. `greatest` keeps the refund at zero.
  select coalesce(sum(b.amount - coalesce(
    (select sum(p.amount) from public.payments p
      where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
    into v_arrears
    from public.bills b
    where b.contract_id = p_contract_id
      and b.tenant_id = v_tenant_id
      and b.status <> 'paid'
      and b.due_date < v_leaving;

  v_refund := greatest(0, v_deposit - v_arrears - p_deductions);

  -- `end_date` keeps the plan (#390): the row states both what the owner agreed and
  -- what happened. The one write left is the stay that had no plan, so its column is
  -- not null after the close. The room is free from the day after `checked_out_on`.
  update public.contracts
     set active = false,
         checked_out_on = v_leaving,
         end_date = coalesce(end_date, v_today)
   where id = p_contract_id and tenant_id = v_tenant_id;

  return v_refund;
end;
$$;
grant execute on function public.check_out_contract(uuid, numeric, date) to authenticated;
