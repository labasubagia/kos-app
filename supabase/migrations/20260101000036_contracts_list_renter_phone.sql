-- Distinguish renters who share a name in the payment picker (issue #229).
--
-- `v_contracts_list` carries `renter_id` but not the phone, and the Record-payment
-- dialog groups contracts by `renter_name` (it did not even select `renter_id`).
-- Two renters called "Ibu Rina" in one boarding house therefore collapsed into one
-- option with their arrears added together, and choosing the contract was the only
-- way to tell them apart - so a run could pay the wrong person's bill.
--
-- The picker needs an identifier and a human disambiguator on every row. `renter_id`
-- is already there; this migration appends `renter_phone` (the column the Renters
-- list already shows) so the option can skip the name and spend the hint on the
-- phone when a name is not unique.
--
-- `create or replace view` may append columns at the end and nothing else, so the
-- existing columns keep their order, names and types and every consumer that does
-- not select `renter_phone` is untouched. The view keeps `security_invoker = on`,
-- and `create or replace` keeps its owner and the `authenticated` grant.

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
	lc.name as location_name,
	rn.phone as renter_phone
from public.contracts c
join public.renters rn on rn.id = c.renter_id
join public.rooms rm on rm.id = c.room_id
join public.buildings bd on bd.id = rm.building_id
join public.locations lc on lc.id = bd.location_id;

-- The view already grants select to authenticated; `create or replace` keeps the
-- ACL, so no re-grant is needed. PostgREST caches the view's column list, so it
-- has to reload before the client can select `renter_phone`.
select pg_notify('pgrst', 'reload schema');
