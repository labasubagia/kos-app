# Tech Stack

## Recommendation (100% free)

| Layer | Choice | Reason |
| --- | --- | --- |
| Frontend | **SvelteKit + `adapter-static`** | It compiles to static HTML, CSS and JS, and GitHub Pages serves it with no server. It gives file-based routing and a standard scaffold. |
| UI components | **shadcn-svelte** (bits-ui + Tailwind CSS) | An accessible copy-paste component collection, themed with Tailwind. It is mature and tested. |
| Frontend hosting | **GitHub Pages** | It is free, it is static, and GitHub Actions gives the CI. |
| Backend/data/auth | **Supabase** | Postgres, Auth, RLS and Edge Functions fit this scale on the free tier. |

## Why SvelteKit

- `adapter-static` turns the app into a static artifact, and GitHub Pages serves it directly.
- SvelteKit gives Svelte plus standard routing. A single dashboard page would need only plain Svelte.
- There is no app server, so **Postgres enforces all data integrity**.

## Architecture impact (no server)

- The invariant `1 active contract per room` becomes a `partial unique index` in Postgres.
- Data protection comes from Supabase Row Level Security (RLS), not from server validation.
- Monthly bill generation runs in a Supabase Edge Function (scheduled), or on demand when a page opens.
- Auth is Supabase Auth. One user is one workspace, with role `owner` or `admin` (`docs/02-business-rules.md` → *Workspace model*).

## Data layer (`src/lib/data/`)

- There is one module for each domain: `auth`, `tenant`, `members`, `locations`, `rooms`, `renters`, `contracts`, `bills`, `payments`, `expenses`, `finance` and `overview`.
- `list.ts` holds the shared paged-list helper. `schema.ts` holds the Row, Insert and Update types, derived from the migrations.
- `src/lib/db.ts` is a barrel that re-exports the modules for the pages.
- A write helper takes the derived Insert/Update types, not `Record<string, unknown>`. A column rename or a wrong enum value is then a compile error (`npm run check`).
- `supabase gen types typescript --linked` can regenerate `schema.ts`. The reviewed migrations stay the source of truth.
- Only `auth.ts` and `src/lib/stores/auth.svelte.ts` hold the session client. A page never imports `$lib/supabase`.
- **Page-level validation is a UX guardrail only.** Dialog checks and disabled buttons keep an obvious mistake from reaching the network. The database decides what it accepts.
- Constraints, partial unique indexes and RLS are the invariant boundary. A bug or a hand-made API call cannot bend the rules.

## List pages stay client-side (prerendered SPA)

Decision: the app keeps `adapter-static` and client-side Supabase reads. List pages do **not** move to SvelteKit `load` functions.

- Each route is prerendered at build time (`export const prerender = true` in `src/routes/+layout.ts`, `adapter-static`). No runtime server exists to run a `load` function.
- A `load` function would therefore run in the browser, or at build time where there is no session. It needs an app server, and that contradicts the static-hosting decision above.
- Nothing would own a session, a service-role key or a cookie.
- The reads are already single-page. Each list query filters, sorts and pages in PostgREST, and it returns an exact count (`select("*", { count: "exact" })` + `.range()`). A `load` function would add a navigation layer and would not cut round trips.
- The queries read the flat `v_*_list` views: `v_locations_list`, `v_buildings_list`, `v_rooms_list`, `v_contracts_list`, `v_bills_list`, `v_payments_list`, `v_expenses_list` (migration `20260101000015_list_views.sql`).
- Those views join the display names and carry the aggregate columns. That is what makes server-side *sorting* possible: a priority sort across location → building → room, and the bills `paid`/`balance` sort, are plain `ORDER BY` columns instead of a client comparator.
- `src/lib/list-query.ts` builds the filters and the sorts for each view.
- The page size is 5 / 10 / 20 / 50 / 100 rows, and it starts at 10. `PAGE_SIZES` and `DEFAULT_PAGE_SIZE` live in `src/lib/list-query.ts`, and the footer is `src/lib/components/app/table-pagination.svelte`.
- Paging is a correctness fix, not a cosmetic one. A Supabase response is capped at 1000 rows, and bills, payments and expenses allow "all months". An unpaged list would filter and sort a silently truncated history.
- The documented cost is that race handling is the client's job. It is one shared implementation now: `src/lib/list-page.svelte.ts` (`createListPage`), not a counter copied into each of the eight list pages.
- That module keeps the newest-response-wins guard, the page clamp after a delete and the loading flag in one place. `e2e/stale-response.spec.ts` and `e2e/table-views.spec.ts` guard the behaviour.
- A read may need to be server-rendered one day: SEO, cookies, service-role joins. The data modules under `src/lib/data/` are then the seam. Page code calls them, so a `load` + `+page.server.ts` variant replaces them without touching the markup.

## Alternatives

- **Next.js + Supabase** is valid, but heavier for the same result. SvelteKit is lighter on GitHub Pages.
- A Laravel or backend server is **dropped**: it is not free, and not necessary.

## Notes

- `shadcn-svelte` depends on **Tailwind CSS** and bits-ui, so include `@tailwindcss/vite` in the Vite setup.
- **The theme is a per-device preference, not workspace data.** `mode-watcher` stores `system` / `light` / `dark` in `localStorage`.
- `<ModeWatcher track />` in `src/routes/+layout.svelte` puts the `dark` class on `<html>` from a pre-paint script, so a prerendered page never flashes the wrong theme.
- The switch lives in the sidebar, above the account block, and in the Settings card. Both render `src/lib/components/theme-switcher.svelte`.
- The `.dark` tokens in `src/app.css` are the only place that defines a colour for the dark theme.
- **The UI is localized with `svelte-i18n`.** `src/lib/i18n/en.ts` is the source catalog, and `src/lib/i18n/id.ts` is the Bahasa Indonesia translation. The translation is typed against the source, so a missed key fails `svelte-check`.
- A first visit opens in the device language (`navigator.languages`) when it is Indonesian or English, and in English otherwise.
- The switch lives in the sidebar and in Settings, and it is stored per device (`kos.locale`), like the theme. It needs no migration.
- Money is formatted as IDR (`id-ID`) in both languages. A business date stays `Y-m-d` in data, and it follows the locale only when displayed.
- The public screens (`login`, `signup`, `create-tenant`) are localized as well.
- **Language coverage is enforced, not trusted.** `tests/unit/i18n.test.ts` fails on four cases:
  - a key that the code asks for and the catalog lacks
  - a key with no Indonesian translation
  - an empty message
  - a `{placeholder}` that differs between the two catalogs
- The Supabase env vars (URL and anon key) are public values. They live in GitHub Actions variables, never in code. `docs/06-deployment.md` owns that setting.
