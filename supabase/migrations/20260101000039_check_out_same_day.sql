-- Check-out on the check-in day is refused in words, not by a constraint (#301).
--
-- `check_out_contract` wrote `end_date = current_date`, and `contracts` carries
-- `check (end_date is null or end_date > start_date)`. A stay that started today
-- therefore died on that constraint: Postgres answered 23514, the RPC returned a raw
-- 400, and the dialog could only show a generic failure — the room stayed occupied,
-- the deposit unrefunded, and the user was told nothing.
--
-- The rule is a product decision: a zero-night stay is not a stay, so the RPC
-- refuses it. Raising it here, before the update, is what turns a constraint name
-- into a sentence the UI can show (`toast.error(error.message)`).
--
-- While here: `current_date` is UTC's day, not the business day. A check-out at
-- 01:00 WIB was stamped with yesterday's date, which disagreed with the arrears and
-- the refund computed on `business_today()`. One stamp, one clock.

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
  v_today date := public.business_today();
  v_arrears numeric;
  v_refund numeric;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, room_id, deposit, start_date
    into v_tenant_id, v_active, v_room_id, v_deposit, v_start_date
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

  select coalesce(sum(b.amount - coalesce(
    (select sum(p.amount) from public.payments p
      where p.bill_id = b.id and p.tenant_id = v_tenant_id), 0)), 0)
    into v_arrears
    from public.bills b
    where b.contract_id = p_contract_id
      and b.tenant_id = v_tenant_id
      and b.status <> 'paid';

  v_refund := greatest(0, v_deposit - v_arrears - p_deductions);

  update public.contracts set active = false, end_date = coalesce(end_date, v_today)
    where id = p_contract_id and tenant_id = v_tenant_id;
  update public.rooms set status = 'available' where id = v_room_id and tenant_id = v_tenant_id;

  return v_refund;
end;
$$;

grant execute on function public.check_out_contract(uuid, numeric) to authenticated;
