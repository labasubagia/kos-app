-- Arrears summary for the bills page.
--
-- The bills page lists every past-due bill above the selected month's table. That
-- table is capped (a tenant can be years behind, and an unbounded list would push
-- the month table off the page), so the header's "N bills · Rp X" cannot be
-- counted or summed from the rows that reach the browser. Both numbers are
-- aggregated here instead, under the same renter/location/building/room filters
-- as the list, so the header always describes the whole arrears set.
--
-- `security_invoker` plus the `security_invoker` view means the caller's RLS
-- policies apply exactly as if the rows were read directly.
create or replace function public.arrears_summary(
	p_renter text default null,
	p_location text default null,
	p_building text default null,
	p_room text default null
)
returns table (bill_count bigint, total_balance numeric)
language sql
stable
security invoker
set search_path = public
as $$
	select count(*)::bigint,
	       coalesce(sum(v.balance), 0)::numeric as total_balance
	  from public.v_bills_list v
	 where v.due_stage = 'arrears'
	   and (p_renter is null or v.renter_name = p_renter)
	   and (p_location is null or v.location_name = p_location)
	   and (p_building is null or v.building_name = p_building)
	   and (p_room is null or v.room_name = p_room);
$$;

comment on function public.arrears_summary(text, text, text, text) is
	'Exact count and outstanding balance of past-due bills, under the same renter/location/building/room filters as the bills-page arrears table.';

grant execute on function public.arrears_summary(text, text, text, text) to authenticated;

-- The arrears table sorts by due date; the partial index from the due-date
-- migration (bills_open_due_idx) already covers the status filter. The list view
-- is the source, so no further index is needed here.
