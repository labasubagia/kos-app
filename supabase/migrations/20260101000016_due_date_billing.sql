-- Due-date driven billing.
--
-- A rent is due on the check-in day, the same calendar day every month, clamped
-- to the last day of the billed month: 31 Jan → 28/29 Feb, 31 Jan → 30 Apr, and
-- back to the 31st in March. The anchor day never changes, so it must be derived
-- from contracts.start_date every time instead of being stored clamped.
--
-- The stage of a bill (upcoming / incoming / arrears) is computed in Postgres so
-- the paged lists, the arrears tables and the late fee all agree on "today".
-- See docs/02-business-rules.md.

-- --- business day -------------------------------------------------------------
-- Supabase runs in UTC; a due date is a calendar day in the owner's timezone.
-- 00:30 WIB on the 10th is still the 9th in UTC, which would leave a bill that
-- is due today outside the arrears list for seven hours.
create or replace function public.business_today()
returns date
language sql
stable
as $$
	select (now() at time zone 'Asia/Jakarta')::date;
$$;

-- --- due date -----------------------------------------------------------------
-- The due date of a period: the check-in day clamped to that month's last day.
create or replace function public.due_date_for(p_period text, p_start_date date)
returns date
language plpgsql
immutable
as $$
declare
	v_first date;
	v_last_day int;
begin
	if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
		raise exception 'invalid period';
	end if;
	if p_start_date is null then
		raise exception 'start date required';
	end if;
	v_first := to_date(p_period || '-01', 'YYYY-MM-DD');
	v_last_day := extract(day from (v_first + interval '1 month - 1 day'))::int;
	return v_first + least(extract(day from p_start_date)::int, v_last_day) - 1;
end;
$$;

-- --- stage --------------------------------------------------------------------
-- paid wins over time; otherwise today >= due is an arrear, the N days before the
-- due date are "incoming", anything earlier is "upcoming".
create or replace function public.bill_stage(
	p_status public.bill_status,
	p_due_date date,
	p_incoming_days int,
	p_today date default public.business_today()
)
returns text
language sql
stable
as $$
	select case
		when p_status = 'paid' then 'paid'
		when p_today >= p_due_date then 'arrears'
		when p_today >= p_due_date - coalesce(p_incoming_days, 7) then 'incoming'
		else 'upcoming'
	end;
$$;

-- --- tenant setting -----------------------------------------------------------
-- How many days before the due date a bill starts showing as "incoming".
alter table public.tenants
	add column if not exists invoice_incoming_days int not null default 7
	check (invoice_incoming_days between 0 and 90);

-- A payment recorded just after midnight WIB belongs to that day, not to UTC's
-- previous day.
alter table public.payments alter column "date" set default public.business_today();

-- The RPC's own parameter default overrides the column default, so it needs the
-- business day too; otherwise every payment recorded without a date is stamped
-- with UTC's current_date. Body unchanged from 20260101000011.
create or replace function public.record_payment(
	p_contract_id uuid,
	p_amount numeric,
	p_method public.payment_method default 'cash',
	p_date date default public.business_today(),
	p_notes text default null
)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_outstanding numeric;
	v_remaining numeric;
	v_bill record;
	v_applied numeric;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;
	if p_amount <= 0 then raise exception 'payment amount must be > 0'; end if;

	select tenant_id into v_tenant_id from public.contracts where id = p_contract_id;
	if v_tenant_id is null then raise exception 'contract not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	select coalesce(sum(b.amount - coalesce(
			(select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)), 0)
		into v_outstanding
		from public.bills b
	 where b.contract_id = p_contract_id and b.status <> 'paid';

	if p_amount > v_outstanding then
		raise exception 'overpayment: payment exceeds total outstanding balance by %',
			p_amount - v_outstanding;
	end if;

	v_remaining := p_amount;

	for v_bill in
		select b.id, b.amount,
		       coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0) as paid
		  from public.bills b
		 where b.contract_id = p_contract_id and b.status <> 'paid'
		 order by b.period, b.due_date
	loop
		exit when v_remaining <= 0;
		v_applied := least(v_remaining, v_bill.amount - v_bill.paid);
		if v_applied <= 0 then continue; end if;

		insert into public.payments (tenant_id, bill_id, date, amount, method, notes)
		values (v_tenant_id, v_bill.id, p_date, v_applied, p_method, p_notes);

		update public.bills
		   set status = (case
		     when (select coalesce(sum(p.amount), 0) from public.payments p where p.bill_id = v_bill.id) >= amount then 'paid'
		     else 'partial'
		   end)::public.bill_status
		 where id = v_bill.id;

		v_remaining := v_remaining - v_applied;
	end loop;
end;
$$;

-- --- contracts.due_day becomes derived ----------------------------------------
-- start_date is the single source of truth. A generated column cannot drift the
-- way a clamp-and-store value would (28 Feb must not turn a 31st anchor into 28).
--
-- The view and the RPC reference the column, so both are recreated below.
drop view if exists public.v_contracts_list;
drop function if exists public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, int, numeric);

alter table public.contracts drop column due_day;
alter table public.contracts
	add column due_day int generated always as (extract(day from start_date)::int) stored;

comment on column public.contracts.due_day is
	'Derived from start_date: the day of the month the rent is due. Do not write.';

create view public.v_contracts_list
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

grant select on public.v_contracts_list to authenticated;

-- check_in_contract without p_due_day: the due day now follows p_start_date.
create or replace function public.check_in_contract(
	p_renter_id uuid,
	p_room_id uuid,
	p_start_date date,
	p_end_date date,
	p_monthly_rent numeric,
	p_deposit numeric default 0,
	p_grace_days int default 0,
	p_late_fee_per_period numeric default 0
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_room_status public.room_status;
	v_contract_id uuid;
begin
	if auth.uid() is null then raise exception 'not authenticated'; end if;

	select tenant_id into v_tenant_id from public.rooms where id = p_room_id;
	if v_tenant_id is null then raise exception 'room not found'; end if;
	if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;

	select status into v_room_status from public.rooms where id = p_room_id;
	if v_room_status <> 'available' then raise exception 'room is not available'; end if;

	if p_start_date is null then raise exception 'start date required'; end if;
	if p_end_date is not null and p_end_date <= p_start_date then
		raise exception 'end date must be after start date';
	end if;
	if p_monthly_rent < 0 then raise exception 'monthly rent cannot be negative'; end if;
	if p_deposit < 0 then raise exception 'deposit cannot be negative'; end if;

	insert into public.contracts (
		tenant_id, renter_id, room_id, start_date, end_date,
		monthly_rent, deposit, grace_days, late_fee_per_period
	) values (
		v_tenant_id, p_renter_id, p_room_id, p_start_date, p_end_date,
		p_monthly_rent, p_deposit, p_grace_days, p_late_fee_per_period
	) returning id into v_contract_id;

	update public.rooms set status = 'occupied' where id = p_room_id;
	return v_contract_id;
end;
$$;

grant execute on function public.check_in_contract(uuid, uuid, date, date, numeric, numeric, int, numeric) to authenticated;

-- --- bills view: stage --------------------------------------------------------
-- Appended at the end so create-or-replace stays valid (no column may move).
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
	lc.name as location_name,
	public.bill_stage(b.status, b.due_date, t.invoice_incoming_days) as due_stage,
	-- Derived from the stage itself: the boundary rule must not exist twice.
	case public.bill_stage(b.status, b.due_date, t.invoice_incoming_days)
		when 'arrears' then 0
		when 'incoming' then 1
		when 'upcoming' then 2
		else 3
	end as due_stage_weight
from public.bills b
join public.contracts c on c.id = b.contract_id
join public.tenants t on t.id = b.tenant_id
join public.renters rn on rn.id = c.renter_id
join public.rooms rm on rm.id = c.room_id
join public.buildings bd on bd.id = rm.building_id
join public.locations lc on lc.id = bd.location_id
left join (
	select bill_id, sum(amount) as paid
	from public.payments
	group by bill_id
) p on p.bill_id = b.id;

comment on view public.v_bills_list is
	'Bills with paid/balance totals, flat names and the due stage (upcoming/incoming/arrears/paid), for the paged bills list.';

-- Arrears tables and the dashboard filter open bills by due date; keep that cheap.
create index if not exists bills_open_due_idx
	on public.bills (tenant_id, due_date)
	where status <> 'paid';

-- --- backfill -----------------------------------------------------------------
-- Only the current period and later: rewinding history would move due dates three
-- weeks earlier and charge a retroactive late fee on the next generated bill.
update public.bills b
	set due_date = public.due_date_for(b.period, c.start_date)
	from public.contracts c
where c.id = b.contract_id
	and b.period >= to_char(public.business_today(), 'YYYY-MM')
	and b.due_date <> public.due_date_for(b.period, c.start_date);

-- --- generate_bills: per-contract due date ------------------------------------
-- The default period is the business month, not UTC's: at 00:30 WIB on the 1st
-- it is still the previous month in UTC, and the cron run would bill the old one.
create or replace function public.generate_bills(
	p_period text default to_char(public.business_today(), 'YYYY-MM'),
	p_contract_id uuid default null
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
		    and p_period between to_char(c.start_date, 'YYYY-MM')
		                     and coalesce(to_char(c.end_date, 'YYYY-MM'), '9999-12')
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

grant execute on function public.generate_bills(text, uuid) to authenticated;
grant execute on function public.generate_bills(text, uuid) to service_role;
grant execute on function public.record_payment(uuid, numeric, public.payment_method, date, text) to authenticated;

-- --- grants -------------------------------------------------------------------
grant execute on function public.business_today() to authenticated;
grant execute on function public.due_date_for(text, date) to authenticated;
grant execute on function public.bill_stage(public.bill_status, date, int, date) to authenticated;

-- --- sanity fixtures -----------------------------------------------------------
-- The migration fails rather than shipping a wrong clamp. These are the cases
-- agreed in issue #120; tests/integration/due-date.test.ts re-checks them
-- against the deployed function.
do $$
declare
	v_case record;
begin
	for v_case in
		select * from (values
			('2026-02', '2026-01-31'::date, '2026-02-28'::date),
			('2026-03', '2026-01-31'::date, '2026-03-31'::date),
			('2026-04', '2026-01-31'::date, '2026-04-30'::date),
			('2026-06', '2026-01-31'::date, '2026-06-30'::date),
			('2026-05', '2026-04-30'::date, '2026-05-30'::date),
			('2027-02', '2026-04-30'::date, '2027-02-28'::date),
			('2028-03', '2028-02-29'::date, '2028-03-29'::date),
			('2029-02', '2028-02-29'::date, '2029-02-28'::date),
			('2029-03', '2028-02-29'::date, '2029-03-29'::date),
			('2026-03', '2026-02-28'::date, '2026-03-28'::date)
		) as t(period, start_date, expected)
	loop
		if public.due_date_for(v_case.period, v_case.start_date) <> v_case.expected then
			raise exception 'due_date_for(% , %) returned %, expected %',
				v_case.period, v_case.start_date,
				public.due_date_for(v_case.period, v_case.start_date), v_case.expected;
		end if;
	end loop;

	-- Stage boundaries with a 7 day window, due 2026-03-28.
	if public.bill_stage('unpaid', '2026-03-28', 7, '2026-03-20') <> 'upcoming'
		or public.bill_stage('unpaid', '2026-03-28', 7, '2026-03-21') <> 'incoming'
		or public.bill_stage('unpaid', '2026-03-28', 7, '2026-03-27') <> 'incoming'
		or public.bill_stage('unpaid', '2026-03-28', 7, '2026-03-28') <> 'arrears'
		or public.bill_stage('paid', '2026-03-28', 7, '2026-03-28') <> 'paid'
	then
		raise exception 'bill_stage fixtures failed';
	end if;
end;
$$;
