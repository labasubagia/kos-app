# App Discovery: Kos App

Generated from source (routes, components, e2e specs) on 2026-12-02. Evidence is code and the Playwright suites in `e2e/`; no live browser pass was possible (Docker daemon down, so local Supabase + demo seed could not start).

## Application Type

Multi-tenant SaaS web app for boarding-house (kos) management. Static SvelteKit front end (`adapter-static`), Supabase for auth, Postgres, RLS and one Edge Function for bill generation.

## Tech Stack

SvelteKit 3 + Svelte 5 runes, Tailwind v4, shadcn-svelte (bits-ui), Supabase JS, `svelte-sonner` toasts, adapter-static → GitHub Pages (prod, live) / Netlify (staging + PR previews, currently disabled).

## User Roles

- **owner** — creates the tenant on first signup. Sees every page plus `Settings` (`ownerOnly` in the sidebar). Manages members (add/remove admins). Documented in `docs/01-prd.md` §7.
- **admin** (e.g. spouse/children) — daily operations: rooms, renters, contracts, bills, payments, expenses. No `Settings` entry in the sidebar.
- **visitor / signed-out** — `login`, `signup`; every `(app)` route calls `requireAuth` and redirects back after sign-in via `?redirect=`.

## Feature Map

### Auth & onboarding
- Sign up with email + password (`/signup` → "Create account").
- Sign in (`/login` → "Sign in").
- Create workspace after signup (`/create-tenant`, "Create your workspace", field "Workspace name").
- Root `/` redirects to `dashboard` when a tenant exists, otherwise `create-tenant`.
- Sign out from the sidebar footer ("Sign out").

### Property hierarchy
- **Locations** (`/locations`): list, "Add location", edit, delete (blocked with `error.code === "23503"` when buildings still exist), details dialog, column toggle, sort, search.
- **Buildings** (`/buildings`): list under a location, "Add building", filters by location, delete, details.
- **Rooms** (`/rooms`): list, "Add room" (name, building, capacity, monthly rent, status `available`/`occupied`/`maintenance`), delete, details.

### Renters & contracts
- **Renters** (`/renters`): "Add renter" (name, NIK, email, phone, notes), arrears filter/sort/dialog, delete.
- **Contracts** (`/contracts`): "Check in" (renter, room, monthly rent, deposit, grace days, late fee, end date optional), "Extend" (new end date), "Check out" (deductions), details.

### Billing
- **Bills** (`/bills`): "Generate December 2026 bills" with a confirm preview (Edge Function `generate_bills`; prose label + preview added in #190), "Add bill" (single bill for one renter/contract), filters by location/building/room/renter/status, details, delete, month filter.
- **Payments** (`/payments`): "Record payment" (contract, period or "Oldest first (FIFO)", amount, method cash/transfer, date, notes), receipt dialog with print, filters by location/building/room/renter/period/method.

### Money overview
- **Dashboard** (`/dashboard`): occupancy, monthly income, arrears card, expiring contracts, cash-flow card, period selector (month filter).
- **Finance** (`/finance`): lifetime tiles, balance chart with window selector (3/6/12/24 months, custom range), cash-flow history, "Go to Payments" / "Go to Expenses" on the empty state.
- **Expenses** (`/expenses`): "Add expense" (date, category electricity/water/maintenance/other/none, amount, location/building optional, notes), month filter, filters, details.

### Admin & workspace
- **Members** (`/members`): "Invite admin by email", member list with role badges, remove member. Owner-only logic in the page (`isOwner`), **not present in the sidebar nav and not linked from anywhere in `src/`**.
- **Settings** (`/settings`): owner-only. "Workspace name" field, "Incoming window (days)", "Danger zone" card whose body is the placeholder text "Additional workspace management options coming soon.".

### Cross-cutting list tools
- Every list page shares `FilterBar` (search + filter fields + sort menu + Columns menu + actions slot), `ListCard` (empty, filtered-empty, loading skeleton, pager), `TablePagination`, `RecordDetail` (details dialog), `EntityDialog` (create/edit form shell with error + busy state).
- Column visibility persists per table via `storageKey` (e.g. `kos.columns.locations`).
- The filter/sort change resets to page 1 (`createListPage` + `filterSignature`).

## Navigation Structure

Sidebar (`src/routes/(app)/+layout.svelte`), 11 entries in this order:

```
Dashboard → Finance → Locations → Buildings → Rooms → Renters → Contracts → Bills → Payments → Expenses → Settings (owner only)
```

Footer: avatar + email + "Sign out". Mobile: hamburger → drawer with focus trap, Escape closes.

**Not in the sidebar:** `members`, `create-tenant`, `login`, `signup`. `members` is reachable only by typing the URL.

## Data Entities

- **tenant / membership**: memberships create (invite) / read / delete; tenant name update.
- **location**: create / read / update / delete (blocked while buildings exist).
- **building**: create / read / update / delete (nested under location).
- **room**: create / read / update / delete; status available/occupied/maintenance.
- **renter**: create / read / update / delete; derived arrears.
- **contract**: create (check-in) / read / update (extend, check-out) ; one active contract per room.
- **bill**: generate (bulk per month), create (single), read, delete; late fee and arrears derived from due date.
- **payment**: create (FIFO or per-period), read, receipt print; no edit or delete.
- **expense**: create / read / update / delete.

## Integrations

- **Supabase Auth**: email + password, no OAuth, no password reset UI in the app.
- **Supabase Edge Function `generate_bills`**: bulk monthly bill creation.
- **Print**: receipt dialog uses `window.print()`.
- No email/WhatsApp reminders, no export, no file upload.

## Error, Empty and Loading States

- Loading: `<Skeleton>` rows in each `ListCard` skeleton snippet, plus a full-page "Loading…" while `requireAuth` resolves.
- Empty: per-page `emptyTitle`/`emptyText` (e.g. "No bills for this month" + `Use "Generate December 2026 bills" to create them.` — prose period since #190), separate filtered-empty copy, "No members yet", finance "Go to Payments"/"Go to Expenses".
- Errors: `toast.error` with a description; `EntityDialog` shows an inline `error` string; delete of a location with buildings maps to a friendly message.
- Guardrails: disabled primary buttons while `submitting`/`busy` ("Saving…", "Generating…", "Deleting…", "Adding…").

## Recommended Story Topics

1. **Onboarding & auth** — signup → create workspace → login → sign out; the redirect dance. Highest-traffic first-run path.
2. **Property hierarchy** — locations → buildings → rooms; the delete-blocked-by-children rule.
3. **Renters & contracts** — renter creation then check-in/extend/check-out, where most field entry happens.
4. **Billing & payments** — the money path: generate → pay → arrears clears. The PRD's core loop.
5. **Money overview** — dashboard, finance chart, expenses; read-only cross-checks of the money path.
6. **Admin & settings** — member invite/remove, workspace settings, and the orphaned `/members` route.
7. **List tools** — search, filter, sort, columns, pagination, details dialog; used on every page, so friction here multiplies.
