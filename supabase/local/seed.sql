-- The account the e2e suite signs in as, with its owner tenant.
--
-- SQL instead of `scripts/ci-supabase-setup.mjs` + an env file: `up` alone has to
-- leave a usable stack, and CI already provisions its own account through the
-- admin API. Everything here is idempotent, so a second `up` on a kept volume is
-- a no-op.
--
-- Two details GoTrue needs and a "just insert the row" seeding gets wrong:
--   * `confirmation_token`, `recovery_token`, `email_change_token_new` and
--     `email_change` must be `''`, not NULL — GoTrue scans them into strings and
--     answers `500 Database error querying schema` otherwise.
--   * the `auth.identities` row must exist and point at the user (`provider_id` =
--     uid) for an email/password login.
insert into auth.users (
	instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
	created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
	confirmation_token, recovery_token, email_change_token_new, email_change,
	is_sso_user, is_anonymous
)
select
	'00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
	'e2e-local@test.dev', crypt('e2e-local-pass', gen_salt('bf')), now(),
	now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
	'', '', '', '',
	false, false
where not exists (select 1 from auth.users where email = 'e2e-local@test.dev');

insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', u.id::text, now(), now(), now()
from auth.users u
where u.email = 'e2e-local@test.dev'
	and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');

-- Keep the token columns non-NULL for rows created before this file existed.
update auth.users
set confirmation_token = coalesce(confirmation_token, ''),
	recovery_token = coalesce(recovery_token, ''),
	email_change_token_new = coalesce(email_change_token_new, ''),
	email_change = coalesce(email_change, '')
where email = 'e2e-local@test.dev';

-- One owner tenant per account: `resolveTenant()` refuses to guess when the
-- account owns zero or more than one.
insert into tenants (name)
select 'E2E Tenant'
where not exists (
	select 1 from memberships m join auth.users u on u.id = m.user_id
	where u.email = 'e2e-local@test.dev' and m.role = 'owner'
);

insert into memberships (user_id, tenant_id, role)
select u.id, t.id, 'owner'
from auth.users u
cross join lateral (
	select t.id from tenants t
	where not exists (select 1 from memberships m2 where m2.tenant_id = t.id)
	order by t.created_at
	limit 1
) t
where u.email = 'e2e-local@test.dev'
	and not exists (select 1 from memberships m where m.user_id = u.id);

select 'seeded' as result,
	(select count(*) from auth.users where email = 'e2e-local@test.dev') as users,
	(select count(*) from memberships) as memberships;
