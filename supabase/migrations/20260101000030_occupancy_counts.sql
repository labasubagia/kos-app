-- Occupancy counts for the Locations and Buildings lists.
--
-- Both pages now show how full a location or a building is. Counting rooms and
-- occupied rooms client-side would mean loading every room of the tenant, so the
-- counts join into the same flat views the lists already page over.
--
-- Occupancy is the live room status (`rooms.status = 'occupied'`), the same rule
-- the dashboard uses for its "All months" view: a room is occupied exactly while
-- an active contract keeps it so. The lists carry no month filter, so a
-- period-based occupancy would have nothing to anchor on.
--
-- `building_count` needs `distinct`: joining rooms multiplies the building rows.
-- `security_invoker` stays on so RLS applies as if the tables were read directly.
create or replace view public.v_locations_list
with (security_invoker = on) as
select
	l.id,
	l.tenant_id,
	l.name,
	count(distinct b.id)::int as building_count,
	count(r.id)::int as room_count,
	count(r.id) filter (where r.status = 'occupied')::int as occupied_room_count
from public.locations l
left join public.buildings b on b.location_id = l.id
left join public.rooms r on r.building_id = b.id
group by l.id;

create or replace view public.v_buildings_list
with (security_invoker = on) as
select
	b.id,
	b.tenant_id,
	b.location_id,
	b.name,
	l.name as location_name,
	count(r.id)::int as room_count,
	count(r.id) filter (where r.status = 'occupied')::int as occupied_room_count
from public.buildings b
join public.locations l on l.id = b.location_id
left join public.rooms r on r.building_id = b.id
group by b.id, l.name;

comment on view public.v_locations_list is
	'Locations with their building count and room/occupied-room counts, for the paged locations list.';
comment on view public.v_buildings_list is
	'Buildings with their room/occupied-room counts, for the paged buildings list.';
