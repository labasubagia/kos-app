-- A bill that starts on or after the check-out day is not owed (#381).
--
-- The sweep on the first day of a month bills the current period for every active
-- contract (`20260101000006_generate_bills.sql`). A renter who leaves on the first
-- day of a month or later therefore reaches the check-out dialog with one full
-- month open that their stay never covers. The old function summed every open bill
-- of the contract, so that month came off the deposit, while the bills page and the
-- renters list count only past-due bills and showed no arrears at all. The owner saw
-- no debt and got one month less back.
--
-- The rule here: a bill whose period starts on or after the day the stay ends is not
-- owed. That day is the contract's own end date when the date has passed, and the
-- check-out day otherwise: a renter who leaves early is out today at the latest. The
-- check-out removes such a bill when it carries no money, keeps a settled one with
-- its receipt, and stops when one still has an open balance -- that balance could
-- never be paid once the contract is closed.
--
-- The refund then uses the same definition as `bill_stage`: the open balance of the
-- bills whose due date has arrived, plus the owner's deductions.

create or replace function public.check_out_contract(p_contract_id uuid, p_deductions numeric default 0)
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
  if v_today = v_start_date then
    raise exception 'a stay cannot end on the day it starts';
  end if;

  -- The day the stay ends. A bounded stay that ended before today keeps its own end
  -- date, so a bill that starts on that day is not owed either. A check-out before a
  -- planned end date closes the stay today, because the renter is out today.
  v_leaving := least(v_today, coalesce(v_end_date, v_today));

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

  update public.contracts set active = false, end_date = coalesce(end_date, v_today)
    where id = p_contract_id and tenant_id = v_tenant_id;
  update public.rooms set status = 'available' where id = v_room_id and tenant_id = v_tenant_id;

  return v_refund;
end;
$$;

grant execute on function public.check_out_contract(uuid, numeric) to authenticated;
