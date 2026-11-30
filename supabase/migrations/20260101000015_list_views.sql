-- Flat list views for the paged list pages.
--
-- Why: the list pages filter, sort and page in PostgREST. Sorting by a renamed
-- column (renter/room/building/location), by a bill's paid/balance aggregate, or
-- by bills' unpaid-first default is not expressible through resource embedding,
-- so each list reads a flat view instead.
--
-- security_invoker = on keeps the underlying tables' RLS in force; without it a
-- view runs as its owner and would leak rows across tenants. Views are not
-- covered by the tables' grants, so each one is granted to `authenticated`.
--
-- Enums are cast to text so alphabetical sorting in the UI stays what it was
-- when the browser did the sorting.

create or replace view public.v_locations_list
with (security_invoker = on) as
select
	l.id,
	l.tenant_id,
	l.name,
	count(b.id)::int as building_count
from public.locations l
left join public.buildings b on b.location_id = l.id
group by l.id;

create or replace view public.v_buildings_list
with (security_invoker = on) as
select
	b.id,
	b.tenant_id,
	b.location_id,
	b.name,
	l.name as location_name,
	count(r.id)::int as room_count
from public.buildings b
join public.locations l on l.id = b.location_id
left join public.rooms r on r.building_id = b.id
group by b.id, l.name;

create or replace view public.v_rooms_list
with (security_invoker = on) as
select
	r.id,
	r.tenant_id,
	r.building_id,
	r.name,
	r.type::text as type,
	r.capacity,
	r.monthly_rent,
	r.status::text as status,
	b.name as building_name,
	l.name as location_name
from public.rooms r
join public.buildings b on b.id = r.building_id
join public.locations l on l.id = b.location_id;

create or replace view public.v_contracts_list
with (security_invoker = on) as
select
	c.id,
	c.tenant_id,
	c.renter_id,
	c.room_id,
	c.start_date,
	c.end_date,
	c.active,
	c.monthly_rent,
	c.deposit,
	c.due_day,
	c.grace_days,
	c.late_fee_per_period,
	rn.name as renter_name,
	rm.name as room_name,
	bd.name as building_name,
	lc.name as location_name
from public.contracts c
join public.renters rn on rn.id = c.renter_id
join public.rooms rm on rm.id = c.room_id
join public.buildings bd on bd.id = rm.building_id
join public.locations lc on lc.id = bd.location_id;

-- paid/balance are the sum of the bill's payments; status_weight is the
-- unpaid-first ordering the bills page falls back to when no sort is chosen.
create or replace view public.v_bills_list
with (security_invoker = on) as
select
	b.id,
	b.tenant_id,
	b.contract_id,
	b.period,
	b.amount,
	b.due_date,
	b.status::text as status,
	coalesce(p.paid, 0)::numeric(12, 2) as paid,
	(b.amount - coalesce(p.paid, 0))::numeric(12, 2) as balance,
	case b.status when 'unpaid' then 0 when 'partial' then 1 else 2 end as status_weight,
	rn.name as renter_name,
	rm.name as room_name,
	bd.name as building_name,
	lc.name as location_name
from public.bills b
join public.contracts c on c.id = b.contract_id
join public.renters rn on rn.id = c.renter_id
join public.rooms rm on rm.id = c.room_id
join public.buildings bd on bd.id = rm.building_id
join public.locations lc on lc.id = bd.location_id
left join (
	select bill_id, sum(amount) as paid
	from public.payments
	group by bill_id
) p on p.bill_id = b.id;

create or replace view public.v_payments_list
with (security_invoker = on) as
select
	p.id,
	p.tenant_id,
	p.bill_id,
	p.date,
	p.amount,
	p.method::text as method,
	p.notes,
	b.period as bill_period,
	rn.name as renter_name,
	rm.name as room_name,
	bd.name as building_name,
	lc.name as location_name
from public.payments p
join public.bills b on b.id = p.bill_id
join public.contracts c on c.id = b.contract_id
join public.renters rn on rn.id = c.renter_id
join public.rooms rm on rm.id = c.room_id
join public.buildings bd on bd.id = rm.building_id
join public.locations lc on lc.id = bd.location_id;

create or replace view public.v_expenses_list
with (security_invoker = on) as
select
	e.id,
	e.tenant_id,
	e.category::text as category,
	e.amount,
	e.date,
	e.notes,
	e.location_id,
	e.building_id,
	l.name as location_name,
	b.name as building_name
from public.expenses e
left join public.locations l on l.id = e.location_id
left join public.buildings b on b.id = e.building_id;

grant select on public.v_locations_list to authenticated;
grant select on public.v_buildings_list to authenticated;
grant select on public.v_rooms_list to authenticated;
grant select on public.v_contracts_list to authenticated;
grant select on public.v_bills_list to authenticated;
grant select on public.v_payments_list to authenticated;
grant select on public.v_expenses_list to authenticated;

comment on view public.v_bills_list is
	'Bills with paid/balance totals and flat location/building/room/renter names, for the paged bills list.';
comment on view public.v_payments_list is
	'Payments with their bill period and flat location/building/room/renter names, for the paged payments list.';
