-- Remove the demo dataset and its two accounts. Local stack only.
--
--   npm run demo:reset
--
-- The tenant goes first: the last-owner guard steps aside only when the parent row
-- is already gone (20260101000026). The memberships follow the tenant, and the
-- accounts go last.
--
-- The name is compared without case, and a workspace that one of the two accounts
-- owns counts as the same workspace: an earlier manual run may have used another
-- spelling.
delete from public.tenants t
 where t.id = 'd0000000-0000-4000-8000-000000000001'
    or lower(t.name) = 'demo'
    or exists (
		select 1 from public.memberships m join auth.users u on u.id = m.user_id
		 where m.tenant_id = t.id
		   and lower(u.email) in ('demo22@gmail.com', 'demo23@gmail.com'));

delete from auth.users
 where lower(email) in ('demo22@gmail.com', 'demo23@gmail.com');

select 'demo dataset removed' as result;
