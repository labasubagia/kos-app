-- A stay can go back to indefinite (#409).
--
-- `contracts.end_date` is nullable and null means indefinite, and the check-in accepts an
-- empty end date. `set_contract_end_date` refused a null day, so a stay the owner planned
-- to end and then did not kept a plan it never had. The only page that could reach a null
-- was the check-in, and only before the stay existed.
--
-- A null day is a real value here, not a missing one: it means the stay has no planned
-- end. The function therefore accepts it and writes null, and it keeps its rule for a real
-- day: that day must be after the start date.
--
-- A clear touches no bill. The stay window reads the end date, so a wider window keeps
-- every bill the shorter window already allowed; nothing falls outside it, and nothing
-- new becomes billable until the monthly sweep writes the next period.
--
-- `extend_contract` keeps its refusal of a null day. It is the narrow entry point that
-- moves a date forward, and clearing a date is not that.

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

  -- A real day ends the stay, so it must come after the first day. A null day is the
  -- indefinite stay and needs no other rule.
  if p_new_end is not null and p_new_end <= v_start_date then
    raise exception 'the end date must be after the start date (%)', v_start_date;
  end if;
  -- The stored day is not a move, and neither is a clear on a stay that is already
  -- indefinite. Both report success and write nothing.
  if p_new_end is not distinct from v_end_date then return; end if;

  -- A bill that a shorter stay no longer covers, and that still owes money, stops the
  -- call. A clear never reaches this guard: the window only grows.
  if p_new_end is not null then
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
  end if;

  update public.contracts
     set end_date = p_new_end
   where id = p_contract_id and tenant_id = v_tenant_id;

  -- The bills a shorter stay no longer covers, and that carry no money, go. A settled one
  -- stays with its receipt. A clear matches no bill here, so its set is untouched.
  if p_new_end is not null then
    delete from public.bills b
     where b.contract_id = p_contract_id
       and b.tenant_id = v_tenant_id
       and b.due_date >= p_new_end
       and not exists (select 1 from public.payments p where p.bill_id = b.id);
  end if;
end;
$$;

grant execute on function public.set_contract_end_date(uuid, date) to authenticated;
