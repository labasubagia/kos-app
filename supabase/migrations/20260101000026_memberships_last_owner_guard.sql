-- A tenant must always keep exactly one owner (issue #139, audit S3).
--
-- The `memberships_delete` / `memberships_update` policies only ask "is the
-- caller an owner of this tenant?". That authorizes *who* may write, never
-- *what* the write leaves behind, so an owner could delete their own row or
-- demote themselves to `admin`. The tenant then had zero owners: member
-- management (`invite_member`, `tenant_members`) and workspace settings
-- (`tenants_update`) failed forever, and no in-app path recreates an owner.
-- The UI hid self-removal, but the API is the boundary.
--
-- `memberships_single_owner_idx` caps a *user* at one owned tenant; it says
-- nothing about a tenant keeping an owner. RLS cannot count rows, so the guard
-- is a row trigger: it runs on the table itself and therefore also covers the
-- service role and any future client.

create or replace function public.memberships_guard_last_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
	v_tenant_id uuid;
	v_remaining_owners int;
begin
	-- A tenant being deleted takes its memberships with it (ON DELETE CASCADE).
	-- The parent row is already gone when the cascade fires, and a deleted
	-- workspace has no owners to keep, so the guard steps aside.
	if not exists (select 1 from public.tenants t where t.id = old.tenant_id) then
		if tg_op = 'DELETE' then
			return old;
		end if;
		return new;
	end if;

	-- Only a write that takes an owner away from the tenant is interesting:
	-- deleting an owner, demoting an owner, or moving an owner to another tenant.
	if old.role <> 'owner' then
		if tg_op = 'DELETE' then
			return old;
		end if;
		return new;
	end if;

	if tg_op = 'UPDATE' and new.role = 'owner' and new.tenant_id = old.tenant_id then
		return new;
	end if;

	v_tenant_id := old.tenant_id;

	select count(*) into v_remaining_owners
		from public.memberships m
	 where m.tenant_id = v_tenant_id
	   and m.role = 'owner'
	   and m.user_id <> old.user_id;

	if v_remaining_owners = 0 then
		raise exception 'a tenant must keep at least one owner'
			using errcode = 'check_violation',
			      hint = 'invite or promote another owner before removing or demoting the last one';
	end if;

	if tg_op = 'DELETE' then
		return old;
	end if;
	return new;
end;
$$;

comment on function public.memberships_guard_last_owner() is
	'Trigger: rejects deleting, demoting or moving the last owner of a tenant.';

-- Internal only: a trigger function has to be callable by the table owner, not
-- by an HTTP role. No EXECUTE grant for public/anon/authenticated.
revoke all on function public.memberships_guard_last_owner() from public, anon, authenticated;

drop trigger if exists memberships_guard_last_owner on public.memberships;
create trigger memberships_guard_last_owner
	before delete or update of role, tenant_id on public.memberships
	for each row execute function public.memberships_guard_last_owner();

-- The guard also has to meet the bootstrap path: `create_tenant_as_owner`
-- inserts the first membership (no owner is being removed, so the trigger does
-- not fire), and the service role can still delete an empty tenant.
select pg_notify('pgrst', 'reload schema');
