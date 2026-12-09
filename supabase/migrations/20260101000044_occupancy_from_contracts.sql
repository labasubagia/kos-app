-- The location and building lists count occupancy from the derived room state (#396).
--
-- Both views counted `rooms.status = 'occupied'`, so after `20260101000043` they would
-- count no room at all: the column now holds the service state, and occupancy lives on
-- the contracts. They read `v_rooms_list` instead, which is the one place that decides
-- what a room is, so the page, the dashboard and these counts cannot disagree.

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
