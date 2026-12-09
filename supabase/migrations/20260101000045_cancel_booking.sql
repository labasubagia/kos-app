-- A booking that has not started can be cancelled (#392).
--
-- A stay can start in the future: the check-in accepts it, the room reads `upcoming`
-- and the first bill can exist. When the booking is wrong, nothing in the app could
-- undo it: the check-out refuses a stay that has not started ("the stay has not
-- started yet"), and no page offers a delete. The room therefore stayed held for a
-- renter who never arrives.
--
-- The cancel removes the booking and its bills, and the room is free because the state
-- is derived from the active contracts (#396): no room write is left to forget.
--
-- The row is deleted and not closed. A closed booking would still draw a bar in the
-- timeline, because a stay that starts later reads `upcoming` whatever its state, and
-- its bills would sit on a contract that never ran. A booking that never started has
-- no money and no occupied day to keep; the guard below is what stops the one thing
-- worth keeping, a payment, from leaving with it.

create or replace function public.cancel_booking(p_contract_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_start_date date;
  v_today date := public.business_today();
  v_paid_period text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, start_date
    into v_tenant_id, v_active, v_start_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract already closed'; end if;

  -- A stay that started is closed with the check-out, which owns the refund, the
  -- leaving day and the bills of the periods after it.
  if v_today >= v_start_date then
    raise exception 'the stay started on %; close it with the check-out', v_start_date;
  end if;

  -- Money never leaves with the booking. The bill is named, because `payments` hangs
  -- off `bills` with ON DELETE CASCADE and a delete here would take the payment with
  -- it. The app has no refund yet, so this call is the end of the road until the money
  -- is settled outside it; the trace of that settlement belongs to the money log.
  select b.period into v_paid_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_paid_period is not null then
    raise exception 'the bill for % already holds a payment; the cancel would remove that money', v_paid_period;
  end if;

  -- The bills go with the booking: they belong to a stay that never ran. None of them
  -- holds a payment, or the guard above stopped the call.
  delete from public.bills b
   where b.contract_id = p_contract_id and b.tenant_id = v_tenant_id;

  delete from public.contracts c
   where c.id = p_contract_id and c.tenant_id = v_tenant_id;
end;
$$;

grant execute on function public.cancel_booking(uuid) to authenticated;
