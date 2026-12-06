# Tech Stack

## Recommendation (100% free)
| Layer | Choice | Reason |
|---|---|---|
| Frontend | **SvelteKit + `adapter-static`** | Compiles to static HTML/CSS/JS → runs on GitHub Pages without a server. File-based routing, standard scaffold. |
| UI components | **shadcn-svelte** (bits-ui + Tailwind CSS) | Accessible copy-paste component collection, themed via Tailwind — mature and tested. |
| Frontend hosting | **GitHub Pages** | Free, static, CI via GitHub Actions. |
| Backend/data/auth | **Supabase** | Postgres + Auth + RLS + Edge Functions — all free tier for this scale. |

## Why SvelteKit
- `adapter-static` turns the app into a static artifact; GitHub Pages serves it directly.
- SvelteKit = Svelte + standard routing; if only a single dashboard page, plain Svelte suffices.
- Without an app server → **all data integrity is enforced in Postgres**.

## Architecture impact (no server)
- **Invariant** `1 active contract per room` → `partial unique index` in Postgres.
- **Data protection** → Supabase Row Level Security (RLS), not server validation.
- **Monthly bill generation** → Supabase Edge Function (scheduled) or generate on-demand when a page opens.
- **Auth** → Supabase Auth; one user = one workspace, role `owner` or `admin` (`docs/02-business-rules.md` → *Workspace model*).

## Data layer (`src/lib/data/`)
- One module per domain — `auth`, `tenant`, `members`, `locations`, `rooms`, `renters`, `contracts`, `bills`, `payments`, `expenses`, `finance`, `overview` — plus `list.ts` (the shared paged-list helper) and `schema.ts` (Row / Insert / Update types derived from the migrations). `src/lib/db.ts` is a barrel that re-exports them for pages.
- Write helpers take the derived Insert/Update types instead of `Record<string, unknown>`, so a column rename or a wrong enum value is a compile error (`npm run check`). `supabase gen types typescript --linked` can regenerate `schema.ts`; the reviewed migrations stay the source of truth.
- Only `auth.ts` and `src/lib/stores/auth.svelte.ts` hold the session client; pages never import `$lib/supabase`.
- **Page-level validation is a UX guardrail only.** Dialog checks and disabled buttons keep obvious mistakes from reaching the network; the database decides what is accepted. Constraints, partial unique indexes and RLS are the invariant boundary, so a bug (or a hand-made API call) cannot bend the rules.

## List pages stay client-side (prerendered SPA)
Decision: the app keeps `adapter-static` + client-side Supabase reads; list pages do **not** move to SvelteKit `load` functions.

- Every route is prerendered at build time (`export const prerender = true` in `src/routes/+layout.ts`, `adapter-static`), so there is no runtime server to run a `load` function: it would execute in the browser (or at build time, where there is no session), unless an app server were added. There is nothing to own a session, a service-role key or a cookie, and adding one contradicts the static-hosting decision above.
- Reads are already single-page: every list query filters, sorts and pages in PostgREST and returns an exact count (`select("*", { count: "exact" })` + `.range()`), so `load` would add a navigation layer without reducing round trips.
- The queries read flat `v_*_list` views (`v_locations_list`, `v_buildings_list`, `v_rooms_list`, `v_contracts_list`, `v_bills_list`, `v_payments_list`, `v_expenses_list`; migration `20260101000015_list_views.sql`), which join the display names and carry the aggregate columns. That is what makes server-side *sorting* possible at all: a priority sort across location → building → room, the bills `paid`/`balance` sort and the "unpaid first" default are plain `ORDER BY` columns instead of a client comparator. `src/lib/list-query.ts` builds the filters and sorts for each view.
- Page size is 5 / 10 / 20 / 50 / 100 rows, starting at 10 (`PAGE_SIZES` / `DEFAULT_PAGE_SIZE` in `src/lib/list-query.ts`, footer in `src/lib/components/app/table-pagination.svelte`). Paging is a correctness fix, not a cosmetic one: a Supabase response is capped at 1000 rows and bills/payments/expenses allow "all months", so an unpaged list would filter and sort a silently truncated history.
- The documented cost is that race handling is the client's job. That is now one shared implementation, `src/lib/list-page.svelte.ts` (`createListPage`), instead of a counter copied into each of the eight list pages: it keeps the newest-response-wins guard, the page clamp after a delete, and the loading flag in one place. `e2e/stale-response.spec.ts` and `e2e/table-views.spec.ts` guard the behaviour.
- If reads ever need to be server-rendered (SEO, cookies, service-role joins), the data modules under `src/lib/data/` are the seam: page code calls them, so a `load` + `+page.server.ts` variant can replace them without touching the markup.

## Alternatives
- **Next.js + Supabase** — valid, but heavier for the same result; SvelteKit is lighter on GitHub Pages.
- Laravel/backend server **dropped** — not free, not needed.

## Notes
- `shadcn-svelte` depends on **Tailwind CSS** + bits-ui → include `@tailwindcss/vite` in the Vite setup.
- **Theme** is a per-device preference, not workspace data: `mode-watcher` stores `system` / `light` / `dark` in `localStorage` and `<ModeWatcher track />` in `src/routes/+layout.svelte` puts the `dark` class on `<html>` from a pre-paint script, so a prerendered page never flashes the wrong theme. The switch lives in the sidebar (above the account block) and in the Settings card; both render `src/lib/components/theme-switcher.svelte`. The `.dark` tokens in `src/app.css` are the only place a colour for the dark theme is defined.
- **Language**: the UI is localized with `svelte-i18n` — `src/lib/i18n/en.ts` is the source catalog, `src/lib/i18n/id.ts` the Bahasa Indonesia translation, typed against it so a missed key fails `svelte-check`. A first visit opens in the device's language (`navigator.languages`) when it is Indonesian or English and in English otherwise; the switch lives in the sidebar and in Settings and is stored per device (`kos.locale`), like the theme, so it needs no migration. Money is formatted as IDR (`id-ID`) in both languages; business dates stay `Y-m-d` in data and follow the locale only when displayed. The public screens (`login`, `signup`, `create-tenant`) are localized as well.
- **Language coverage is enforced, not trusted**: `tests/unit/i18n.test.ts` fails on a key the code asks for and the catalog lacks, a key with no Indonesian translation, an empty message, or a `{placeholder}` that differs between the two catalogs.
- Env vars from Supabase (URL + anon key) stored as secrets in GitHub Secrets, never in code.
