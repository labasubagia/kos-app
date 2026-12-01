-- Let the Bills page generate for the active workspace only (PR #144 review).
--
-- `generate_bills_for_tenant(p_period)` bills every tenant the caller belongs
-- to. That is authorized but surprising for an admin of two workspaces: the UI
-- has one active tenant at a time. Add an optional, still DB-validated tenant
-- id so the UI can target the active workspace, while keeping the old
-- one-argument call working for older bundles and test helpers.

drop function if exists public.generate_bills_for_tenant(text);

create or replace function public.generate_bills_for_tenant(
  p_period text default to_char(public.business_today(), 'YYYY-MM'),
  p_tenant_id uuid default null
)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  v_tenant_ids uuid[];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid period'; end if;

  if p_tenant_id is not null then
    -- The client may name a workspace but may not authorize one it is not in.
    if not public.is_member(p_tenant_id) then
      raise exception 'not a member of this tenant';
    end if;
    v_tenant_ids := array[p_tenant_id];
  else
    -- Backward-compatible default for callers that do not pass a workspace.
    select array_agg(tenant_id) into v_tenant_ids
      from public.memberships
     where user_id = auth.uid();
    if coalesce(array_length(v_tenant_ids, 1), 0) = 0 then
      raise exception 'user is not a member of any tenant';
    end if;
  end if;

  return public.generate_bills_in_scope(p_period, null, v_tenant_ids);
end;
$$;

revoke all on function public.generate_bills_for_tenant(text, uuid) from public, anon;
grant execute on function public.generate_bills_for_tenant(text, uuid) to authenticated;

select pg_notify('pgrst', 'reload schema');
