-- Renters list view and renter detail read.
--
-- Why: the renters table now shows, sorts and filters by a renter's past-due
-- balance, and the renter detail dialog needs the active contract plus every
-- bill of that renter. Neither is a column of `renters`, and summing in the
-- browser would only see one capped page (PostgREST stops at 1000 rows), so both
-- are aggregated here.
--
-- Arrears means the same thing as everywhere else (docs/02-business-rules.md):
-- an open bill whose due date has arrived. The current period's balance is kept
-- apart from arrears, so the two totals never count the same bill twice.
--
-- `security_invoker = on` keeps the underlying tables' RLS in force; without it
-- a view runs as its owner and would leak rows across tenants.

create or replace view public.v_renters_list
with (security_invoker = on) as
select
	r.id,
	r.tenant_id,
	r.name,
	r.phone,
	r.email,
	r.nik,
	r.notes,
	c.id as contract_id,
	rm.name as room_name,
	bd.name as building_name,
	lc.name as location_name,
	c.monthly_rent,
	c.deposit,
	c.start_date,
	c.end_date,
	c.due_day,
	a.arrears_total,
	a.arrears_count,
	a.current_total,
	a.last_due_date,
	a.last_payment_date,
	-- The list filters on this instead of comparing a numeric in the browser.
	case when a.arrears_total > 0 then 'arrears' else 'clear' end as arrears_status
from public.renters r
-- At most one row per renter: a renter normally has a single active contract,
-- but the list must never repeat a renter if a tenant ends up with two.
left join lateral (
	select ct.id, ct.room_id, ct.monthly_rent, ct.deposit, ct.start_date, ct.end_date, ct.due_day
	from public.contracts ct
	where ct.renter_id = r.id and ct.active
	order by ct.start_date desc
	limit 1
) c on true
left join public.rooms rm on rm.id = c.room_id
left join public.buildings bd on bd.id = rm.building_id
left join public.locations lc on lc.id = bd.location_id
-- Every bill of the renter, whatever contract it belongs to: a former renter
-- still owes the bills of the contract they left.
left join lateral (
	select
		coalesce(sum(v.balance) filter (where v.is_arrears), 0)::numeric(12, 2) as arrears_total,
		count(*) filter (where v.is_arrears)::int as arrears_count,
		coalesce(sum(v.balance) filter (
			where v.period = to_char(public.business_today(), 'YYYY-MM') and not v.is_arrears
		), 0)::numeric(12, 2) as current_total,
		max(v.due_date) filter (where v.is_arrears) as last_due_date,
		max(v.last_payment_date) as last_payment_date
	from (
		select
			b.period,
			b.due_date,
			(b.amount - coalesce(p.paid, 0)) as balance,
			b.status <> 'paid'
				and b.due_date <= public.business_today()
				and b.amount > coalesce(p.paid, 0) as is_arrears,
			p.last_payment_date
		from public.bills b
		join public.contracts ct on ct.id = b.contract_id
		left join lateral (
			select sum(pay.amount) as paid, max(pay.date) as last_payment_date
			from public.payments pay
			where pay.bill_id = b.id
		) p on true
		where ct.renter_id = r.id
	) v
) a on true;

grant select on public.v_renters_list to authenticated;

comment on view public.v_renters_list is
	'Renters with their active contract and arrears/current-period totals, for the paged renters list.';

comment on column public.v_renters_list.arrears_total is
	'Open balance of past-due bills. 0 when nothing is late.';
comment on column public.v_renters_list.arrears_count is
	'Number of past-due bills behind arrears_total.';
comment on column public.v_renters_list.current_total is
	'Open balance of the current business month not counted as arrears.';
comment on column public.v_renters_list.last_due_date is
	'The most recent due date the renter missed; NULL when not in arrears.';
comment on column public.v_renters_list.last_payment_date is
	'Date of the renter''s latest payment, all contracts, all time.';
comment on column public.v_renters_list.arrears_status is
	'''arrears'' or ''clear'': the arrears filter of the renters list.';

-- --- renter detail ------------------------------------------------------------
-- One row per renter: the same summary as the list row plus every bill (stage
-- included) as JSON. One call per opened dialog instead of one query per tab,
-- and the stage comes from v_bills_list so it matches the bills page.
create or replace function public.renter_detail(p_renter_id uuid)
returns table (
	id uuid,
	name text,
	phone text,
	email text,
	nik text,
	notes text,
	contract_id uuid,
	room_name text,
	building_name text,
	location_name text,
	monthly_rent numeric,
	deposit numeric,
	start_date date,
	end_date date,
	due_day int,
	arrears_total numeric,
	arrears_count int,
	current_total numeric,
	current_period text,
	last_due_date date,
	last_payment_date date,
	bills jsonb
)
language sql
stable
security invoker
set search_path = public
as $$
	select
		v.id,
		v.name::text,
		v.phone::text,
		v.email::text,
		v.nik::text,
		v.notes,
		v.contract_id,
		v.room_name::text,
		v.building_name::text,
		v.location_name::text,
		v.monthly_rent,
		v.deposit,
		v.start_date,
		v.end_date,
		v.due_day,
		v.arrears_total,
		v.arrears_count,
		v.current_total,
		to_char(public.business_today(), 'YYYY-MM'),
		v.last_due_date,
		v.last_payment_date,
		coalesce((
			select jsonb_agg(
					jsonb_build_object(
						'id', b.id,
						'period', b.period,
						'due_date', b.due_date,
						'amount', b.amount,
						'paid', b.paid,
						'balance', b.balance,
						'status', b.status,
						'due_stage', b.due_stage
					)
					order by b.due_date desc, b.id
				)
			from public.v_bills_list b
			join public.contracts c on c.id = b.contract_id
			where c.renter_id = v.id
		), '[]'::jsonb) as bills
	from public.v_renters_list v
	where v.id = p_renter_id;
$$;

comment on function public.renter_detail(uuid) is
	'One renter with the active contract summary and every bill (stage included) as JSON, for the renter detail dialog.';

grant execute on function public.renter_detail(uuid) to authenticated;

-- The renters list sorts on arrears_total and filters on arrears_status, both
-- derived from the bills of the renter. The partial index from the due-date
-- migration (bills_open_due_idx) already covers the open bills.

-- A new view and RPC exist only after PostgREST reloads its schema cache;
-- without this, clients get "Could not find the function ... in the schema cache"
-- until the next reload (see docs/06-deployment.md → Supabase migrations).
select pg_notify('pgrst', 'reload schema');
