-- The owner can correct a stay's end date in either direction (#405).
--
-- `extend_contract` moves the end date forward only: a date that is not after the
-- current end is refused. The owner wrote the end date while the handover of the
-- workspace was still incomplete, so that date can be too late as well as too early.
-- The only exit today is the check-out, and the check-out closes the stay.
--
-- The end date is the planning day of the stay. Two facts hang off it:
--
--   * the stay window: a bill is billable while its due date is before the end date
--     (20260101000047), so a shorter stay leaves the last bills outside the window;
--   * nothing else. The due date of a bill still comes from the check-in day alone,
--     through `due_date_for`, so this call never touches `bills.due_date`.
--
-- A bill that the shorter stay no longer covers follows the rule the check-out already
-- applies (20260101000041) and the check-in shift reuses (20260101000048): the call
-- removes it when it holds no payment, keeps it with its receipt when it is settled,
-- and stops when an open balance remains, because that balance could never be paid
-- once the period leaves the stay.
--
-- A later end date bills nothing new. The periods the stay now covers have no bill
-- until `Generate bills` runs, which is the rule the current extend applies too. This
-- call writes no line of the money log, because no money moves.

create or replace function public.set_contract_end_date(p_contract_id uuid, p_new_end date)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_start_date date;
  v_end_date date;
  v_open_period text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  select tenant_id, active, start_date, end_date
    into v_tenant_id, v_active, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract is closed'; end if;

  if p_new_end is null then raise exception 'end date required'; end if;
  -- A stay that ends on the day it starts is not a stay.
  if p_new_end <= v_start_date then
    raise exception 'the end date must be after the start date (%)', v_start_date;
  end if;
  -- The stored day is not a move. It reports success and writes nothing, so a second
  -- press of the dialog does not run the bills through a needless pass.
  if p_new_end = v_end_date then return; end if;

  -- A bill that the shorter stay no longer covers, and that still owes money, stops the
  -- call: the balance could never be paid once the period sits outside the stay.
  select b.period into v_open_period
    from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= p_new_end
     and b.amount > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)
     and exists (select 1 from public.payments p where p.bill_id = b.id)
   order by b.period
   limit 1;
  if v_open_period is not null then
    raise exception 'the bill for % falls due on or after the new end date (%) and still has an open balance; settle or delete that bill first', v_open_period, p_new_end;
  end if;

  update public.contracts
     set end_date = p_new_end
   where id = p_contract_id and tenant_id = v_tenant_id;

  -- The bills the shorter stay no longer covers, and that carry no money, go. A settled
  -- one stays with its receipt. A longer stay matches no bill here, so its set is
  -- untouched.
  delete from public.bills b
   where b.contract_id = p_contract_id
     and b.tenant_id = v_tenant_id
     and b.due_date >= p_new_end
     and not exists (select 1 from public.payments p where p.bill_id = b.id);
end;
$$;

grant execute on function public.set_contract_end_date(uuid, date) to authenticated;

-- `extend_contract` keeps its own refusal, so an older bundle that calls it still hears
-- the sentence it has always heard. The bill rule lives in one function now, and this
-- one delegates instead of writing `end_date` a second time.
create or replace function public.extend_contract(p_contract_id uuid, p_new_end_date date)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_end_date date;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select tenant_id, active, end_date into v_tenant_id, v_active, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract is closed'; end if;
  -- An open-ended stay has no current end, so any date after its start is later.
  if p_new_end_date is null or p_new_end_date <= v_end_date then
    raise exception 'new end date must be after current end date';
  end if;

  perform public.set_contract_end_date(p_contract_id, p_new_end_date);
end;
$$;
