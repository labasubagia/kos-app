-- `extend_contract` only compared the new date against the current `end_date`.
--
-- An open-ended stay (`end_date is null`) makes that comparison NULL, and `NULL`
-- fails the `p_new_end_date <= v_end_date` test, so the function accepted *any*
-- date for it — including one before the stay started, which `contracts`'
-- `check (end_date > start_date)` then rejected as a raw 23514 with the dialog
-- showing nothing useful. #301 fixed the same shape for check-out; this is its
-- sibling, found while adding integration coverage for the RPC (the e2e spec only
-- ever moves a date forward).
--
-- The rules are now stated in the function, in the order a caller can act on:
-- missing date, date not after the start, date not after the current end.

create or replace function public.extend_contract(p_contract_id uuid, p_new_end_date date)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_active boolean;
  v_start_date date;
  v_end_date date;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select tenant_id, active, start_date, end_date
    into v_tenant_id, v_active, v_start_date, v_end_date
    from public.contracts where id = p_contract_id;
  if v_tenant_id is null then raise exception 'contract not found'; end if;
  if not public.is_member(v_tenant_id) then raise exception 'not a member of this tenant'; end if;
  if not v_active then raise exception 'contract is closed'; end if;
  if p_new_end_date is null then raise exception 'new end date is required'; end if;
  if p_new_end_date <= v_start_date then
    raise exception 'the end date must be after the start date (%)', v_start_date;
  end if;
  if v_end_date is not null and p_new_end_date <= v_end_date then
    raise exception 'new end date must be after current end date (%)', v_end_date;
  end if;

  update public.contracts set end_date = p_new_end_date
    where id = p_contract_id and tenant_id = v_tenant_id;
end;
$$;

grant execute on function public.extend_contract(uuid, date) to authenticated;
