-- Check the demo dataset against the business rules. Local stack only.
--
--   npm run demo:check
--
-- The session carries the owner's claims and `authenticated` is the role, so every
-- view and aggregate below is scoped by RLS to the Demo tenant. A rule that the
-- seed stopped satisfying raises an exception that names the case.
--
-- This file writes nothing. `set role` is session-wide and ends with the session.

select set_config('request.jwt.claims', '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', false);
set role authenticated;

-- 1. The hierarchy and the workspace.
do $$
begin
	if (select count(*) from public.memberships where role = 'admin') < 1 then
		raise exception 'case A2: the tenant has no admin';
	end if;
	if (select count(distinct status) from public.v_rooms_list) < 4 then
		raise exception 'case B6: a room state is missing (available, upcoming, occupied, maintenance)';
	end if;
	if (select count(distinct location_id) from public.buildings) < 2 then
		raise exception 'case B1: the tenant owns one location only';
	end if;
	if not exists (select 1 from public.rooms where type = 'vip' and capacity > 1) then
		raise exception 'case B7: no vip room with a capacity above one';
	end if;
end $$;

-- 2. One active contract for each room, and the derived due day.
do $$
begin
	if exists (
		select room_id from public.contracts where active group by room_id having count(*) > 1
	) then
		raise exception 'case C15: a room holds two active contracts';
	end if;
	if exists (select 1 from public.contracts where due_day <> extract(day from start_date)::int) then
		raise exception 'case C1: due_day is not derived from start_date';
	end if;
	-- A room holds one stay at a time (#412). The real end of a stay is
	-- coalesce(checked_out_on, end_date), and a null end is open-ended.
	if exists (
		select 1
		  from public.contracts a
		  join public.contracts b on b.room_id = a.room_id and b.start_date > a.start_date
		 where a.start_date < coalesce(b.checked_out_on, b.end_date, 'infinity'::date)
		   and coalesce(a.checked_out_on, a.end_date, 'infinity'::date) > b.start_date
	) then
		raise exception 'case C16: a room holds two stays on the same day';
	end if;
	-- The room state is derived from the contract (#396), so this can only fail if the
	-- view stops reading the contract: a started stay must read `occupied`, a later one
	-- `upcoming`, and a room with no active stay must not read either.
	if exists (
		select 1 from public.contracts c join public.v_rooms_list r on r.id = c.room_id
		 where c.active
		   and (
			   (c.start_date <= public.business_today() and r.status <> 'occupied')
			   or (c.start_date > public.business_today() and r.status <> 'upcoming')
		   )
	) then
		raise exception 'case C9: a room state does not follow its active contract';
	end if;
	if exists (
		select 1 from public.v_rooms_list r
		 where r.status in ('occupied', 'upcoming')
		   and not exists (select 1 from public.contracts c where c.room_id = r.id and c.active)
	) then
		raise exception 'case C9: a room reads occupied or upcoming with no active contract';
	end if;
	if not exists (select 1 from public.renters r
	                where not exists (select 1 from public.contracts c where c.renter_id = r.id)) then
		raise exception 'case S12: no renter without a contract';
	end if;
	if not exists (select renter_id from public.contracts group by renter_id having count(*) > 1) then
		raise exception 'case S8: no renter holds two contracts (the moved renter)';
	end if;
	-- Optional fields: most rows carry an email and a NIK, and a few rows leave them
	-- empty, so the column filter and the empty cell both have a case.
	if (select count(email)::numeric / count(*) from public.renters) < 0.8
	   or not exists (select 1 from public.renters where email is null) then
		raise exception 'case S23: the optional email is on every row or on none';
	end if;
	if (select count(nik)::numeric / count(*) from public.renters) < 0.8
	   or not exists (select 1 from public.renters where nik is null) then
		raise exception 'case S23: the optional NIK is on every row or on none';
	end if;
	-- The check-in day spreads around today, so the due days of this month do too.
	if (select count(distinct extract(day from start_date)) from public.contracts where active) < 8 then
		raise exception 'case C1: the check-in days do not spread across the month';
	end if;
end $$;

-- 3. Every bill stage is present, and the money on each bill matches its payments.
do $$
declare
	v_month text := to_char(public.business_today(), 'YYYY-MM');
	v_bad record;
begin
	if not exists (select 1 from public.bills where status = 'paid') then
		raise exception 'case D1: no paid bill';
	end if;
	if not exists (select 1 from public.bills where status = 'partial') then
		raise exception 'case D2: no partial bill';
	end if;
	if not exists (select 1 from public.bills where status = 'unpaid') then
		raise exception 'case D3: no unpaid bill';
	end if;
	if not exists (select 1 from public.v_bills_list where due_stage = 'upcoming' and status <> 'paid') then
		raise exception 'case D5: no upcoming bill';
	end if;
	if not exists (select 1 from public.v_bills_list where due_stage = 'arrears' and period <> v_month) then
		raise exception 'case D6: no arrears bill from an earlier period';
	end if;
	if not exists (select 1 from public.v_bills_list where due_stage = 'arrears' and period = v_month) then
		raise exception 'case D7: no bill of this month in arrears, so the two tables never overlap';
	end if;
	if not exists (select 1 from public.v_bills_list where status = 'partial' and period = v_month) then
		raise exception 'case S2: the current month has no partial bill';
	end if;
	-- A payment fills the oldest open bill first (#413): no later bill holds money while
	-- an earlier bill still has a balance.
	if exists (
		select 1
		  from public.bills b
		 where b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
		   and exists (
			   select 1
			     from public.bills later
			     join public.payments p on p.bill_id = later.id
			    where later.contract_id = b.contract_id
			      and later.due_date > b.due_date
		   )
	) then
		raise exception 'case D8: a later bill holds money while an earlier bill is open';
	end if;
	-- The due date of every bill is derived from the check-in day, clamped to the
	-- billed month. A contract that started on the 31st therefore has a bill whose
	-- due day is not the 31st.
	if exists (
		select 1 from public.bills b join public.contracts c on c.id = b.contract_id
		 where b.due_date <> public.due_date_for(b.period, c.start_date)
	) then
		raise exception 'case C2: a due date does not follow the check-in day';
	end if;
	if not exists (
		select 1 from public.bills b join public.contracts c on c.id = b.contract_id
		 where extract(day from c.start_date) > extract(day from b.due_date)
	) then
		raise exception 'case C2: no bill shows the clamp of a late check-in day';
	end if;
	if (select count(distinct extract(day from due_date)) from public.bills
	     where period = to_char(public.business_today(), 'YYYY-MM')) < 8 then
		raise exception 'case C1: the due days of this month do not spread across the month';
	end if;
	if not exists (select 1 from public.v_bills_list where due_stage = 'incoming' and status <> 'paid') then
		raise notice 'case D4: no incoming bill this run (the due date falls too late in the month)';
	end if;

	for v_bad in
		select b.id, b.amount, coalesce(sum(p.amount), 0) as paid, b.status
		  from public.bills b
		  left join public.payments p on p.bill_id = b.id
		 group by b.id, b.amount, b.status
		having coalesce(sum(p.amount), 0) > b.amount
		    or (b.status = 'paid') <> (coalesce(sum(p.amount), 0) = b.amount)
		    or (b.status = 'partial') <> (coalesce(sum(p.amount), 0) > 0 and coalesce(sum(p.amount), 0) < b.amount)
		    or (b.status = 'unpaid' and coalesce(sum(p.amount), 0) <> 0)
	loop
		raise exception 'case E8: bill % holds % of % and reads %', v_bad.id, v_bad.paid, v_bad.amount, v_bad.status;
	end loop;
end $$;

-- 4. The late fee, the advance payment and the deposit.
do $$
begin
	if not exists (
		select 1 from public.bills b join public.contracts c on c.id = b.contract_id
		 where c.late_fee_per_period > 0 and b.amount >= c.monthly_rent + c.late_fee_per_period
	) then
		raise exception 'case S7: no bill carries a late fee';
	end if;
	if not exists (
		select 1 from public.bills where period > to_char(public.business_today(), 'YYYY-MM') and status = 'paid'
	) then
		raise exception 'case S5: no bill of a later period is paid';
	end if;
	if (select count(*) from public.bills where period > to_char(public.business_today(), 'YYYY-MM')) < 3 then
		raise exception 'case S6: fewer than three periods ahead are billed';
	end if;
	if not exists (select 1 from public.contracts where deposit = 0) then
		raise exception 'case S15: no contract without a deposit';
	end if;
	-- The workspace default reaches every contract, and one contract overrides it.
	if not exists (
		select 1 from public.contracts c, public.tenants t
		 where c.tenant_id = t.id and c.grace_days <> t.grace_days
	) then
		raise exception 'case C13: no contract overrides the workspace grace period';
	end if;
	-- The two alerts the contracts card looks for.
	if not exists (
		select 1 from public.contracts
		 where active and end_date between public.business_today() and public.business_today() + 30
	) then
		raise exception 'case C5: no active contract ends within the 30 day alert';
	end if;
	if not exists (
		select 1 from public.contracts
		 where active and end_date between public.business_today() + 31 and public.business_today() + 60
	) then
		raise exception 'case C5: no active contract ends within the 60 day alert';
	end if;
	if not exists (select 1 from public.contracts where active and end_date is null) then
		raise exception 'case C1: no open-ended contract';
	end if;
	if not exists (select 1 from public.contracts where active and end_date is not null) then
		raise exception 'case C5: no bounded contract';
	end if;
	if not exists (
		select 1 from public.contracts c
		 where not c.active and not exists (
			select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S9: no closed contract is fully paid';
	end if;
	if not exists (
		select 1 from public.contracts c
		 where not c.active and exists (
			select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S10: no closed contract left a debt';
	end if;
	-- A stay that left on or after the day its rent fell due. The check-out removed
	-- the three periods ahead, so the leaving month is the last one billed and nothing
	-- is owed. The rule itself is in `check_out_contract` (#381). The check reads the
	-- dates of the contract only, so a run a day after the seed gives the same answer.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Sari Wulandari' and r.phone = '0812-1000-0029'
		   and not c.active
		   and c.end_date is not null
		   and c.end_date >= public.due_date_for(to_char(c.end_date, 'YYYY-MM'), c.start_date)
		   and (select count(*) from public.bills b where b.contract_id = c.id) = 3
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period > to_char(c.end_date, 'YYYY-MM'))
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S24: the stay that left with nothing owed does not hold its bills';
	end if;
	-- A stay that ended before the check-out. The bill for its leaving month starts on
	-- the end date, so it covers no time of the stay and the check-out removes it. The
	-- expected day is the day before the seed, so the case reads `end_date` against
	-- today without pinning the seed day.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Wulan Sari' and r.phone = '0812-1000-0030'
		   and not c.active
		   and c.end_date < public.business_today()
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period >= to_char(c.end_date, 'YYYY-MM'))
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S25: the stay that ended before the check-out still holds a bill for its leaving month';
	end if;
	-- A stay that ran past its contract end and was never closed. The dashboard flags it
	-- as ended, the room stays occupied, the end month carries a bill, and no later
	-- month does.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Bambang Sutejo' and r.phone = '0812-1000-0031'
		   and c.active
		   and c.end_date < public.business_today()
		   and exists (select 1 from public.bills b where b.contract_id = c.id)
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id
				  and b.period >= to_char(c.end_date, 'YYYY-MM'))
		   and exists (
			   select 1 from public.v_rooms_list rm where rm.id = c.room_id and rm.status = 'occupied')
	) then
		raise exception 'case S26: the stay that passed its end date is not open with its last month billed';
	end if;
	-- A stay that was closed before its planned end month. The row keeps the later end
	-- date, and the month it never reached carries no bill.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Rizky Pratama' and r.phone = '0812-1000-0032'
		   and not c.active
		   and c.end_date is not null
		   and c.checked_out_on = public.business_today()
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period >= to_char(c.end_date, 'YYYY-MM'))
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S27: no stay is closed before its end month with nothing owed';
	end if;
	-- A closed stay that owes more than its deposit. The refund floors at zero and the
	-- rest stays as an open bill on a contract that no page can pay.
	if not exists (
		select 1 from public.contracts c
		 where not c.active
		   and c.deposit < coalesce((
			   select sum(b.amount - coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0))
			     from public.bills b where b.contract_id = c.id and b.status <> 'paid'), 0)
	) then
		raise exception 'case S28: no closed stay owes more than its deposit';
	end if;
	-- A stay closed with the leaving day corrected in the dialog. The plan stays in the
	-- future and the day it ended is written apart, so the month view counts the room up
	-- to that day only. Case S29.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Yuliana Sari' and r.phone = '0812-1000-0033'
		   and not c.active
		   and c.checked_out_on = public.business_today() - 5
		   and c.end_date > public.business_today()
		   and not exists (select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S29: no stay is closed with a corrected leaving day and its plan kept';
	end if;
	-- A stay that ran past its plan and was closed later. The leaving day is the plan,
	-- not the day of the click. Case S30.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Hasan Basri' and r.phone = '0812-1000-0034'
		   and not c.active
		   and c.checked_out_on = c.end_date
		   and c.end_date < public.business_today()
		   and not exists (select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S30: no stay closed after its plan records the plan as its leaving day';
	end if;
	-- A stay that passed its end date, still open, and it owes money. The dashboard row
	-- carries the flag, the arrears and the close action, and the room is held. Case S31.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Firman Nugroho' and r.phone = '0812-1000-0035'
		   and c.active
		   and c.end_date < public.business_today()
		   and exists (select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
		   and exists (select 1 from public.v_rooms_list rm where rm.id = c.room_id and rm.status = 'occupied')
	) then
		raise exception 'case S31: no open stay past its end date owes money while holding its room';
	end if;
	-- A stay that passed its end date before the timeline's default window. It holds its
	-- room, it owes nothing, and its bar reaches today only because a held stay draws to
	-- today. Case S32.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Bagas Prasetya' and r.phone = '0812-1000-0036'
		   and c.active
		   and c.end_date < (public.business_today() - interval '3 months')::date
		   and not exists (select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
		   and exists (select 1 from public.v_rooms_list rm where rm.id = c.room_id and rm.status = 'occupied')
	) then
		raise exception 'case S32: no open stay past its end date from before the timeline window holds its room';
	end if;
	-- A booking that starts later and already holds a payment. The cancel refuses it
	-- and names the period, and the room stays with the booking. Case S33.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Siti Aminah' and r.phone = '0812-1000-0037'
		   and c.active
		   and c.start_date > public.business_today()
		   and exists (
				select 1 from public.bills b
				 where b.contract_id = c.id
				   and exists (select 1 from public.payments p where p.bill_id = b.id))
		   and exists (select 1 from public.v_rooms_list rm where rm.id = c.room_id and rm.status = 'upcoming')
	) then
		raise exception 'case S33: no booking ahead carries a paid bill while holding its room';
	end if;
	-- A check-out that withheld part of the deposit keeps the settlement, the deduction
	-- and the reason, and the two lines name the renter and the room. Case S29.
	if not exists (
		select 1 from public.money_events e
		 where e.kind = 'deduction'
		   and e.renter_name = 'Yuliana Sari'
		   and e.room_name = 'E-104'
		   and e.amount = -200000
		   and e.note = 'Broken window latch'
	) then
		raise exception 'case S29: no money log line for a withheld deposit';
	end if;
	if not exists (
		select 1 from public.money_events e
		 where e.kind = 'checked_out'
		   and e.renter_name = 'Yuliana Sari'
		   and e.amount = -575000
		   and e.note like '%deposit 775000.00%deduction 200000%'
	) then
		raise exception 'case S29: no settlement line for the refund and the numbers behind it';
	end if;
	-- A stay of one year from a mid-month check-in. Twelve bills, all paid, the last one for
	-- the month before the leaving day, and no bill for the month the stay ends in. Case S36.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Ayu Lestari' and r.phone = '0812-1000-0038'
		   and c.active
		   and (select count(*) from public.bills b where b.contract_id = c.id) = 12
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period >= to_char(c.end_date, 'YYYY-MM'))
		   and not exists (
			   select 1 from public.bills b where b.contract_id = c.id and b.status <> 'paid')
	) then
		raise exception 'case S36: no one-year stay from a mid-month check-in with twelve paid bills';
	end if;
	-- A stay whose check-in day the owner moved forward after the handover. Its bills
	-- followed the day: they start on the month of the new day, they fall due on its day
	-- of the month, and no bill was left behind in an earlier month. Case S37.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Dian Puspita' and r.phone = '0812-1000-0039'
		   and c.active
		   and c.start_date = (date_trunc('month', public.business_today()) - interval '1 month')::date + 14
		   and c.due_day = 15
		   and not exists (select 1 from public.bills b where b.contract_id = c.id and b.status = 'paid')
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id
				  and b.period < to_char(c.start_date, 'YYYY-MM'))
		   and exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period = to_char(c.start_date, 'YYYY-MM'))
	) then
		raise exception 'case S37: no stay carries a check-in day that moved forward with its bills';
	end if;
	-- A stay the owner shortened after the check-in day moved. The bills whose due day
	-- comes after the new end date are gone, so one period is left, and its due date is
	-- still the check-in day. Case S38.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Dian Puspita' and r.phone = '0812-1000-0039'
		   and c.active
		   and c.end_date = (date_trunc('month', public.business_today()))::date + 9
		   and (select count(*) from public.bills b where b.contract_id = c.id) = 1
		   and not exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.due_date >= c.end_date)
		   and exists (
			   select 1 from public.bills b
				where b.contract_id = c.id and b.period = to_char(c.start_date, 'YYYY-MM'))
	) then
		raise exception 'case S38: no shortened stay keeps its bills inside the new end date';
	end if;
	-- A stay whose planned end date the owner cleared. The row reads no end date again,
	-- and every bill it already had stays. Case S39.
	if not exists (
		select 1 from public.contracts c join public.renters r on r.id = c.renter_id
		 where r.name = 'Taufik Hidayat' and r.phone = '0812-1000-0040'
		   and c.active
		   and c.end_date is null
		   and c.due_day = extract(day from c.start_date)::int
		   and exists (select 1 from public.bills b where b.contract_id = c.id)
	) then
		raise exception 'case S39: no stay carries a cleared end date with its bills';
	end if;
	-- Every check-out the RPC performed leaves one settlement line. The five stays that
	-- closed before the log existed leave none, which the dataset documents. Case S35.
	if (select count(*) from public.money_events where kind = 'checked_out') <> 5 then
		raise exception 'case S35: the number of settlement lines does not match the five check-outs of the dataset';
	end if;
end $$;

-- 5. The renters list, the arrears header and the cash flow.
do $$
declare
	v_head record;
	v_count bigint;
	v_total numeric;
	v_low bool;
	v_open bool;
begin
	-- One payment across two bills leaves one row for each bill, so the receipt can
	-- be printed for each allocation.
	if not exists (
		select 1 from public.payments p join public.bills b on b.id = p.bill_id
		 where p.notes = 'Two months at once'
		 group by b.contract_id, p.date
		having count(distinct p.bill_id) > 1
	) then
		raise exception 'case E4: no single payment covers more than one bill';
	end if;
	if not exists (select 1 from public.v_renters_list where arrears_total > 0 and current_total > 0) then
		raise exception 'case S19: no renter holds arrears and a current balance at once';
	end if;

	select * into v_head from public.arrears_summary(null, null, null, null);
	select count(*), coalesce(sum(balance), 0) into v_count, v_total
	  from public.v_bills_list where due_stage = 'arrears' and status <> 'paid';

	if v_head.bill_count <> v_count or v_head.total_balance <> v_total then
		raise exception 'case D6: the arrears header reads % bills and %, the table has % and %',
			v_head.bill_count, v_head.total_balance, v_count, v_total;
	end if;

	-- The running balance goes below zero and comes back above it.
	with m as (
		select sum(income - expenses) over (order by month) as balance
		  from public.monthly_cashflow('1900-01-01', public.business_today())
	)
	select exists (select 1 from m where balance < 0), exists (select 1 from m where balance > 0)
	  into v_low, v_open;

	if not v_low then
		raise exception 'case G4: the running balance never goes negative';
	end if;
	if not v_open then
		raise exception 'case G4: the running balance never comes back above zero';
	end if;
end $$;

-- 6. Expenses.
do $$
begin
	if (select count(distinct category) from public.expenses) < 4 then
		raise exception 'case G1: an expense category is missing';
	end if;
	if not exists (select 1 from public.expenses where location_id is null) then
		raise exception 'case G2: no expense without a location';
	end if;
	if not exists (select 1 from public.expenses where building_id is not null) then
		raise exception 'case G2: no expense with a building';
	end if;
end $$;

select 'checks passed' as result;

-- A summary for the reviewer.
select 'rooms by status' as section, status::text as label, count(*)::int as n
  from public.rooms group by status
union all
select 'bills by stage', due_stage, count(*)::int
  from public.v_bills_list group by due_stage
union all
select 'cash flow by month', month, round(income - expenses)::bigint
  from public.monthly_cashflow('1900-01-01', public.business_today())
order by 1, 2;
