-- Move a stay's check-in day, and take its bills with it (#403).
--
-- The owner writes the check-in day while the renter and the room are still moving,
-- so the day can be wrong. Nothing could correct it: `extend_contract` moves the end
-- date only, and the check-out closes the stay.
--
-- The whole schedule hangs off the check-in day:
--
--   * `contracts.due_day` is a generated column of `start_date`, so it follows;
--   * `bills.period` names the month the bill belongs to;
--   * `bills.due_date` is `due_date_for(period, start_date)`.
--
-- A new check-in day therefore moves every period by the same number of months, and
-- moves every due date to the day of the new check-in. The amount, the status and the
-- payments stay where they are: a payment keeps its bill, and the bill keeps its
-- amount. No money moves, so this call writes no line of the money log.
--
-- The periods are written one bill at a time, newest first when the stay moves forward
-- and oldest first when it moves backward. `bills` is unique on `(contract_id, period)`,
-- and the other order would collide with the period the next bill still holds. The
-- constraint is right as it is, so the writes are ordered instead.
--
-- `end_date` does not move. It is the owner's plan, and the request that named this
-- feature corrected the check-in day only. A forward shift can then push the last bills
-- past the planning day. Such a bill covers time the renter never had (#382), so this
-- call removes it, by the rule the check-out already applies to the bills it drops
-- (#381): a bill that carries money stays with its receipt, and one that still has an
-- open balance stops the call.
--
-- A period the new stay window leaves without a bill is not written here. The shift
-- moves the bills it finds, and `Generate bills` owns the missing month.

create or replace function public.shift_contract(p_contract_id uuid, p_new_start date)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_start_date date;
  v_end_date date;
  v_delta int;
  v_paid_period text;
  v_open_period text;
  v_bill record;
  v_new_period text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, start_date, end_date
    into v_tenant_id, v_active, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract is closed'; end if;

  if p_new_start is null then raise exception 'new start date required'; end if;

  -- The same day is not a move. It reports success and writes nothing, so a second
  -- press of the dialog does not run the schedule through a needless pass.
  if p_new_start = v_start_date then return; end if;

  -- The leaving day stays where it is, so the new day must stay inside the stay.
  if v_end_date is not null and p_new_start >= v_end_date then
    raise exception 'the stay would start on or after its end date (%)', v_end_date;
  end if;

  -- Money pins the bill it settled. A shift that puts the new check-in day after a bill
  -- that already holds a payment would hand that money a period the renter did not pay
  -- for, while the money log keeps the period it wrote. Settle that payment first.
  select b.period into v_paid_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date < p_new_start
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_paid_period is not null then
    raise exception 'the bill for % already holds a payment and falls before the new check-in day; settle that money first', v_paid_period;
  end if;

  -- The check-in day is the only anchor, so the month of the new day decides the move.
  v_delta := (extract(year from p_new_start)::int * 12 + extract(month from p_new_start)::int)
           - (extract(year from v_start_date)::int * 12 + extract(month from v_start_date)::int);

  update public.contracts
     set start_date = p_new_start
   where id = p_contract_id and tenant_id = v_tenant_id;

  -- The order is what keeps `(contract_id, period)` unique: a shift moves a period onto
  -- the one next to it, so the bill that still holds that period must go first.
  for v_bill in
    select b.id, b.period
      from public.bills b
     where b.contract_id = p_contract_id
       and b.tenant_id = v_tenant_id
     order by case when v_delta > 0 then b.period end desc,
              case when v_delta < 0 then b.period end asc
  loop
    v_new_period := to_char(
      to_date(v_bill.period || '-01', 'YYYY-MM-DD') + make_interval(months => v_delta), 'YYYY-MM');

    update public.bills
       set period = v_new_period,
           due_date = public.due_date_for(v_new_period, p_new_start)
     where id = v_bill.id;
  end loop;

  -- A bill that falls due on or after the planning day now covers time the stay does
  -- not reach. One that still owes money stops the call: the balance could never be
  -- paid once the period sits outside the stay. The writes above are already done, and
  -- the exception rolls the whole call back.
  if v_end_date is not null then
    select b.period into v_open_period
      from public.bills b
     where b.contract_id = p_contract_id
       and b.tenant_id = v_tenant_id
       and b.due_date >= v_end_date
       and b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
       and exists (select 1 from public.payments p where p.bill_id = b.id)
     order by b.period
     limit 1;
    if v_open_period is not null then
      raise exception 'the bill for % would fall due on or after the end date (%) and still has an open balance; settle or delete that bill first', v_open_period, v_end_date;
    end if;

    delete from public.bills b
     where b.contract_id = p_contract_id
       and b.tenant_id = v_tenant_id
       and b.due_date >= v_end_date
       and not exists (select 1 from public.payments p where p.bill_id = b.id);
  end if;
end;
$$;

grant execute on function public.shift_contract(uuid, date) to authenticated;
