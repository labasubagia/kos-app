# Decision — one workspace per user

Status: **accepted, confirmed by product, enforced**
(`20260101000034_memberships_one_per_user.sql`). Supersedes the earlier "Each
user belongs to one or more tenants" wording in `docs/01-prd.md`.

## Context

The app is multi-tenant (SaaS) with `tenants` ↔ `memberships` and RLS scoped by
`tenant_id`. Two things point in opposite directions:

- The RLS helper `public.is_member(t)` authorizes a row if the caller has a
  membership in *that* row's tenant. It never says "the" tenant, so the database
  already allows a user to be an admin of several tenants.
- The app resolves the workspace with `memberships … maybeSingle()`
  (`src/lib/stores/auth.svelte.ts`), assumes exactly one owned tenant when
  resetting e2e data (`tests/support/tenant-reset.ts`), and has no tenant
  picker. Every list query relies on RLS instead of an explicit `tenant_id`
  filter (`src/lib/data/list.ts`, `src/lib/data/rooms.ts`).

That combination is safe **only** while one user has one tenant. The PRD said
"one or more", so the wording invited a state the app cannot render.

## Decision

**A user holds exactly one `memberships` row**: one tenant, and either `owner`
or `admin` — never both roles, never a second tenant. A user invited as an admin
is not also an owner anywhere; an owner is not also an admin elsewhere. There is
no workspace switcher and no tenant selector in the session.

Consequences we accept:

- `loadTenant`'s `maybeSingle()` stays correct; `no-tenant` keeps meaning
  "onboarding", never "ambiguous".
- List queries may keep leaning on RLS: with one membership, "member of the
  row's tenant" is equivalent to "my tenant", so a missing `tenant_id` filter
  cannot merge two workspaces.
- Multiple boarding houses are modelled as **locations inside one tenant**
  (`location > building > room`), not as extra tenants.
- e2e data isolation uses **one auth user per spec file** (per-file tenant),
  because a second tenant for the same user is not representable. Locally that
  mode is opt-in; CI runs it on the local Supabase stack.

## Enforcement

Enforced by migration `20260101000034_memberships_one_per_user.sql`:

- `memberships_one_per_user_idx` is unique on `memberships (user_id)` for every
  role — one row per user, so the owner/admin XOR is structural. It **subsumes**
  and replaces the partial `memberships_single_owner_idx` (`where role = 'owner'`).
- The migration refuses to build the index over data that already violates the
  rule, naming the count instead of guessing.
- `invite_member` rejects a user who already belongs anywhere and names their
  workspace (`errcode = 'unique_violation'`), so the lockout cannot happen even
  through the RPC. `create_tenant_as_owner` carries the same readable failure.
- The last-owner trigger is unchanged: it guards the *tenant* side, the index
  guards the *user* side.
- Regression coverage: `tests/integration/rls-isolation.test.ts` — "a user cannot
  belong to a second tenant" (the RPC and the service-role insert both fail, and
  the invitee keeps their own workspace).

### Invite flow this exposes

With one membership per user, `invite_member` can only add an account that owns
nothing yet. Today signup creates the tenant immediately once email confirmation
is off (`src/routes/signup/+page.svelte`), so the only representable invitee is
an account that signed up but never created a tenant — i.e. the
confirmation-enabled window. Product has to pick one:

- a pending-invite table, where signup-with-an-invite joins the inviting tenant
  instead of creating one; or
- an invite flow that creates the account itself (service role / Edge Function)
  and never routes it through `/create-tenant`.

Until then, "owner invites spouse as admin" is only partly reachable. Record the
choice here before the migration lands.

## Revisit criteria

Multi-workspace per user is a product change, not a test convenience. Reopen this
decision only with all of the following:

1. An explicit `tenant_id` filter in every data module and in `paged()` /
   `createListPage`, so forgetting it is a type error rather than a silent
   cross-workspace read.
2. `activeTenant` persisted per session, validated against the membership list,
   plus a switcher in the app shell and a "create another workspace" entry.
3. The unique `user_id` index dropped in the same change that adds the filter —
   filters first, index second, or the window between them leaks data.
4. `tests/integration/rls-isolation.test.ts` covers "same user, two tenants, no
   mixing" before the index drop ships.
