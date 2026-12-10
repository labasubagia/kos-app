-- The plan and the fact are two different days (#390).
--
-- `end_date` held both. The check-in and `extend_contract` write the plan there, and
-- `check_out_contract` left it alone. Every reader of the stay window therefore read
-- the plan as if it were the fact, so a stay that closed before its plan kept the room
-- counted in every month up to the planned date. On the demo dataset a closed contract
-- of room F-107 counted for January, while the room was available.
--
-- `checked_out_on` is the day the stay really ended, and only the check-out writes it.
-- The check-out also accepts that day from the caller, because the owner can close a
-- stay days after it ended: the stay of room F-106 was planned to end on 09 Nov and the
-- owner closes it on 09 Dec. The day in the column is the day the stay ended, not the
-- day of the click. The value defaults to the rule of #381, so an unchanged caller gets
-- the same bills decision as before.
--
-- The bills rule stays where it was: a bill whose period starts on or after the day the
-- stay ends is not owed. That day is now also written down.

-- Idempotent on a dev database that already holds the column from an earlier
-- run of an earlier version of this file: `if not exists` skips it, and the
-- check constraint is dropped first so a stale one cannot fail the add.
alter table public.contracts add column if not exists checked_out_on date;
do $$
begin
	alter table public.contracts drop constraint if exists contracts_checked_out_check;
	alter table public.contracts
		add constraint contracts_checked_out_check
		check (checked_out_on is null or checked_out_on >= start_date);
end $$;

comment on column public.contracts.checked_out_on is
	'The day the stay really ended. Set by the check-out, never by an edit. Null while the stay runs.';

-- Backfill. A closed contract of today cannot say when it ended. The plan is the best
-- available value, floored at today: a row that closed with a plan still in the future
-- (the state this migration ends) keeps today, and a row that ran past its plan keeps
-- the plan. In the demo dataset 7 of the 8 closed rows are exact and 1 is an estimate.
update public.contracts
   set checked_out_on = least(public.business_today(), coalesce(end_date, public.business_today()))
 where not active;

-- The payment and bill dialogs read this view, so the new column joins it. A view cannot
-- gain a column in place, hence the drop and the recreate (the shape of
-- `20260101000016_due_date_billing.sql`).
drop view if exists public.v_contracts_list;

create view public.v_contracts_list
with (security_invoker = on) as
select
	c.id,
	c.tenant_id,
	c.renter_id,
	c.room_id,
	c.start_date,
	c.end_date,
	c.checked_out_on,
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

-- The three-argument form replaces the two-argument one. The two-argument signature is
-- dropped first, so a caller that sends only the first two names still resolves to one
-- function and not to a pair.
drop function if exists public.check_out_contract(uuid, numeric);

create or replace function public.check_out_contract(
	p_contract_id uuid,
	p_deductions numeric default 0,
	p_leaving_day date default null
)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_room_id uuid;
  v_deposit numeric;
  v_start_date date;
  v_end_date date;
  v_today date := public.business_today();
  v_leaving date;
  v_open_period text;
  v_arrears numeric;
  v_refund numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, room_id, deposit, start_date, end_date
    into v_tenant_id, v_active, v_room_id, v_deposit, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract already closed'; end if;
  if p_deductions < 0 then raise exception 'deductions cannot be negative'; end if;
  -- A start date in the future is legal (a stay booked ahead), so the two cases are
  -- told apart rather than both answered with the same sentence.
  if v_today < v_start_date then
    raise exception 'the stay has not started yet (starts %)', v_start_date;
  end if;

  -- The day the stay ends. A caller that states it owns the value; the guards below keep
  -- it inside the stay. A caller that states nothing keeps the rule of #381: the plan
  -- when it has passed, the check-out day otherwise.
  v_leaving := coalesce(p_leaving_day, least(v_today, coalesce(v_end_date, v_today)));

  if v_leaving < v_start_date then
    raise exception 'the day the stay ends (%) is before the day it starts (%)', v_leaving, v_start_date;
  end if;
  if v_leaving = v_start_date then
    raise exception 'a stay cannot end on the day it starts';
  end if;
  if v_leaving > v_today then
    raise exception 'the day the stay ends (%) is after today (%); a later day is not a check-out', v_leaving, v_today;
  end if;

  -- A bill for a period that starts on or after the day the stay ends is not owed:
  -- the renter never occupies it. A partly paid one stops the check-out, because the
  -- rest of it could never be paid after the contract is closed. The balance is read
  -- here, not `status`: the column is a cache, and a payment written outside the RPC
  -- would not have updated it.
  select b.period into v_open_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_open_period is not null then
    raise exception 'the bill for % starts on or after the day the stay ends (%) and still has an open balance; settle or delete that bill before the check-out', v_open_period, v_leaving;
  end if;

  -- The ones without money are removed: a charge for a period after the stay would
  -- sit on a closed contract, where no payment can reach it. A settled bill stays,
  -- with its receipt, and the refund filter below keeps it out of the arrears.
  delete from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= v_leaving
     and not exists (select 1 from public.payments p where p.bill_id = b.id);

  -- Arrears is the open balance of the bills that are already due: the same figure
  -- the arrears table shows. `greatest` keeps the refund at zero.
  select coalesce(sum(b.amount - coalesce(
    (select sum(p.amount) from public.payments p
      where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
    into v_arrears
    from public.bills b
    where b.contract_id = p_contract_id
      and b.tenant_id = v_tenant_id
      and b.status <> 'paid'
      and b.due_date < v_leaving;

  v_refund := greatest(0, v_deposit - v_arrears - p_deductions);

  -- `end_date` keeps the plan (#390): the row states both what the owner agreed and
  -- what happened. The one write left is the stay that had no plan, so its column is
  -- not null after the close. The room is free from the day after `checked_out_on`.
  update public.contracts
     set active = false,
         checked_out_on = v_leaving,
         end_date = coalesce(end_date, v_today)
   where id = p_contract_id and tenant_id = v_tenant_id;
  update public.rooms set status = 'available' where id = v_room_id and tenant_id = v_tenant_id;

  return v_refund;
end;
$$;

grant execute on function public.check_out_contract(uuid, numeric, date) to authenticated;
