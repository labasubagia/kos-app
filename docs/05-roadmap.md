# Roadmap

## Phase 1 — Foundation

- [x] Scaffold SvelteKit + `adapter-static`, and deploy the empty app to GitHub Pages through GitHub Actions.
- [x] Postgres schema (SQL) in Supabase: `tenants`, `memberships`, the business tables and RLS.
- [x] Enable Auth. Bootstrap signup → create tenant + owner.

## Phase 2 — Core models & CRUD

- [x] Tables in Supabase: `rooms`, `renters`, `contracts` (with a partial unique index on active contracts, and `tenant_id`).
- [x] SvelteKit pages: the list and the form for a room and for a renter, and contracts (check-in and check-out).
- [x] Room status logic, and the 1-active-contract invariant for each tenant.
- [x] Member management (owner): add and remove admins.

## Phase 3 — Billing & payment engine

- [x] Tables: `bills`, `payments`.
- [x] Generate bills (scheduled Edge Function, or on demand), with a bill page for each contract.
- [x] Record a payment (full or partial), with the status set automatically and FIFO.
- [x] Late fees and arrears.

## Phase 4 — Dashboard & reports

- [x] Dashboard widgets: occupancy, monthly income, arrears and expiring contracts.
- [x] A printable receipt view (the unused CSV helper was removed in #142).

## Phase 5 — Hardening & release

- [x] Client-side input validation, plus RLS on the database side.
- [x] An end-to-end test of check-in → bill → pay → check-out (Playwright, local Supabase in CI), plus the vitest DB flows in `tests/integration/`.
  - `e2e/journey.spec.ts` walks one stay through all four steps in one tenant.
  - `e2e/user-paid-billing.spec.ts` and `e2e/checkout.spec.ts` keep the cases apart: the paid-in-full path, the partial billing path, and the check-out whose arrears eat the deposit.

## After release

- P2 (optional): reminders, then multi-property. Reopening the one-workspace-for-each-user rule has four preconditions, listed in `docs/02-business-rules.md` → *Workspace model*.
