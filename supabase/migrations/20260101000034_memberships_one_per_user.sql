-- One membership row per user (confirmed invariant).
--
-- `memberships_single_owner_idx` (issue #139) is partial — `where role = 'owner'`
-- — so it caps *owners* at one tenant but lets `invite_member` add an owner as an
-- `admin` of a second tenant (or an admin as a member of a third). A user with
-- two rows cannot be represented by the app: `loadTenant` reads `memberships`
-- with `maybeSingle()` (`src/lib/stores/auth.svelte.ts`), the second row makes it
-- error, the layout reports `no-tenant`, and `/create-tenant` then refuses
-- because `create_tenant_as_owner` already sees a membership. The invitee is
-- locked out of **both** workspaces.
--
-- Confirmed rule (`docs/08-tenancy-one-workspace-per-user.md`): a user holds
-- exactly one membership — one tenant, and either `owner` or `admin`, never both.
-- The role XOR falls out of the row count, so the fix is one unique index on
-- `user_id` for every role, plus a readable guard in `invite_member`.

-- Refuse to build the index over data that already violates the rule: a bare
-- constraint failure names the index, not the user and tenants that collide.
do $$
declare
  v_dupes int;
begin
  select count(*) into v_dupes
    from (select user_id from public.memberships group by user_id having count(*) > 1) d;

  if v_dupes > 0 then
    raise exception 'memberships: % user(s) belong to more than one tenant', v_dupes
      using errcode = 'unique_violation',
            hint = 'resolve the duplicate memberships before applying 20260101000034';
  end if;
end;
$$;

drop index if exists public.memberships_single_owner_idx;
create unique index memberships_one_per_user_idx on public.memberships (user_id);

comment on index public.memberships_one_per_user_idx is
  'One membership per user: one tenant, owner xor admin (docs/08-tenancy-one-workspace-per-user.md).';

-- The readable guard. `invite_member` only rejected a membership *of the same
-- tenant*, so an owner of another tenant was accepted and then locked out of
-- both. Name the workspace they already belong to instead of letting the index
-- fail with a constraint string.
create or replace function public.invite_member(p_email text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tid uuid;
  invited uuid;
  existing_tenant text;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  select m.tenant_id into tid from public.memberships m where m.user_id = uid;
  if tid is null then
    raise exception 'user is not a member of any tenant';
  end if;

  if not public.is_owner(tid) then
    raise exception 'only the owner can invite members';
  end if;

  select u.id into invited from auth.users u where lower(u.email) = lower(p_email);
  if invited is null then
    raise exception 'no account found for that email';
  end if;

  if exists (select 1 from public.memberships m where m.user_id = invited and m.tenant_id = tid) then
    raise exception 'user is already a member of this tenant';
  end if;

  -- One membership per user (confirmed invariant). The invite target is usually
  -- an account that signed up but never created a workspace; an account that
  -- already has one cannot also be an admin here.
  select t.name into existing_tenant
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
   where m.user_id = invited;

  if existing_tenant is not null then
    raise exception 'user already belongs to a tenant: %', existing_tenant
      using errcode = 'unique_violation',
            hint = 'a user holds exactly one workspace; invite a different account';
  end if;

  insert into public.memberships (user_id, tenant_id, role)
  values (invited, tid, 'admin');

  return invited;
end;
$$;

grant execute on function public.invite_member(text) to authenticated;

-- Same readable failure on the bootstrap path: the index would refuse the second
-- membership anyway, but this names the rule instead of the constraint.
create or replace function public.create_tenant_as_owner(tenant_name text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tid uuid;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  -- a user may only own one tenant
  if exists (select 1 from public.memberships m where m.user_id = uid) then
    raise exception 'user already belongs to a tenant'
      using errcode = 'unique_violation',
            hint = 'a user holds exactly one workspace';
  end if;

  insert into public.tenants (name) values (tenant_name) returning id into tid;
  insert into public.memberships (user_id, tenant_id, role) values (uid, tid, 'owner');
  return tid;
end;
$$;

grant execute on function public.create_tenant_as_owner(text) to authenticated;

-- The guard report reads catalogs and policies; the new index is not part of the
-- pinned inventory, but PostgREST must see the replaced function signatures.
select pg_notify('pgrst', 'reload schema');
