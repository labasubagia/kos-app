-- The Rooms page needs the billing state of a room (#433).
--
-- A payer names the room number, not the renter name. The room row therefore has
-- to name its active contract and renter, and it has to say two facts:
--
--   has_current_bill: the active contract holds a bill for the business month
--   has_open_bill:    a contract of this room holds a bill that is not paid
--
-- `has_open_bill` covers closed contracts too: a former renter can leave an open
-- balance behind, and that debt stays payable from the room (#388).
--
-- The view is the one place that derives room state (#396), so the page reads the
-- same contract row that decides `occupied` and `upcoming`.

drop view if exists public.v_rooms_list cascade; -- dependents (v_locations_list, v_buildings_list) are rebuilt below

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
	l.name as location_name,
	c.id as contract_id,
	c.renter_id,
	rn.name as renter_name,
	exists (
		select 1
		from public.bills bl
		where bl.contract_id = c.id
			and bl.period = to_char(public.business_today(), 'YYYY-MM')
	) as has_current_bill,
	exists (
		select 1
		from public.bills bl
		join public.contracts rc on rc.id = bl.contract_id
		where rc.room_id = r.id
			and bl.status <> 'paid'
			and bl.amount > coalesce(
				(select sum(p.amount) from public.payments p where p.bill_id = bl.id and p.tenant_id = bl.tenant_id),
				0
			)
	) as has_open_bill
from public.rooms r
join public.buildings b on b.id = r.building_id
join public.locations l on l.id = b.location_id
-- At most one row joins: `contracts_single_active_idx` allows one active contract
-- for each room.
left join public.contracts c on c.room_id = r.id and c.active
left join public.renters rn on rn.id = c.renter_id;

grant select on public.v_rooms_list to authenticated;

create or replace view public.v_buildings_list
with (security_invoker = on) as
select
	b.id,
	b.tenant_id,
	b.location_id,
	b.name,
	l.name as location_name,
	(count(rl.id))::integer as room_count,
	(count(rl.id) filter (where rl.status = 'occupied'))::integer as occupied_room_count,
	coalesce(
		(count(rl.id) filter (where rl.status = 'occupied'))::numeric / nullif(count(rl.id), 0),
		0
	) as occupancy_rate
from public.buildings b
join public.locations l on l.id = b.location_id
left join public.v_rooms_list rl on rl.building_id = b.id
group by b.id, l.name;

create or replace view public.v_locations_list
with (security_invoker = on) as
select
	l.id,
	l.tenant_id,
	l.name,
	(count(distinct b.id))::integer as building_count,
	(count(rl.id))::integer as room_count,
	(count(rl.id) filter (where rl.status = 'occupied'))::integer as occupied_room_count,
	coalesce(
		(count(rl.id) filter (where rl.status = 'occupied'))::numeric / nullif(count(rl.id), 0),
		0
	) as occupancy_rate
from public.locations l
left join public.buildings b on b.location_id = l.id
left join public.v_rooms_list rl on rl.building_id = b.id
group by l.id;

grant select on public.v_buildings_list to authenticated;
grant select on public.v_locations_list to authenticated;
