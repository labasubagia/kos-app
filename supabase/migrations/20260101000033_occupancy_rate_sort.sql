-- Sortable occupancy rate for the Locations and Buildings lists.
--
-- Both pages show occupancy as a percentage (occupied rooms / total rooms),
-- but PostgREST can only order by a column, not by an expression, so the ratio
-- becomes a view column the sort menus map their "Occupancy" option to.
-- Locations/buildings with no rooms sort as 0%.
create or replace view public.v_locations_list
with (security_invoker = on) as
select
	l.id,
	l.tenant_id,
	l.name,
	count(distinct b.id)::int as building_count,
	count(r.id)::int as room_count,
	count(r.id) filter (where r.status = 'occupied')::int as occupied_room_count,
	coalesce(
		count(r.id) filter (where r.status = 'occupied')::numeric / nullif(count(r.id), 0),
		0
	) as occupancy_rate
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
	count(r.id) filter (where r.status = 'occupied')::int as occupied_room_count,
	coalesce(
		count(r.id) filter (where r.status = 'occupied')::numeric / nullif(count(r.id), 0),
		0
	) as occupancy_rate
from public.buildings b
join public.locations l on l.id = b.location_id
left join public.rooms r on r.building_id = b.id
group by b.id, l.name;

grant select on public.v_locations_list to authenticated;
grant select on public.v_buildings_list to authenticated;
