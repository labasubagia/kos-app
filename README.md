# kos-app

SaaS multi-tenant boarding-house management app. SvelteKit (Svelte 5, runes) + TypeScript + Tailwind CSS v4 + shadcn-svelte + Supabase. Free stack, single source repo.

## Stack

- **Framework**: SvelteKit (`adapter-static` → static site)
- **UI**: Tailwind CSS v4 (`@tailwindcss/vite`), shadcn-svelte (vega preset)
- **Lint/format**: oxlint + oxvelte (Svelte) + oxfmt (Rust)
- **Backend**: Supabase (Postgres + Auth + RLS + Edge Functions)

## Setup

```sh
npm install
cp .env.example .env   # fill with real Supabase values
npm run dev
```

Env vars are declared in `src/env.ts` via `defineEnvVars`. This app has only public (`PUBLIC_*`) variables — they are inlined at build time and are safe to ship, because authorization is RLS, not a secret. Never put the Supabase service-role key in this file: it is a full-access credential and is only read by local scripts/tests from the ignored `.env`.

## Scripts

| Command                           | Action                                       |
| --------------------------------- | -------------------------------------------- |
| `npm run dev`                     | dev server                                   |
| `npm run build`                   | production build → `build/` (adapter-static) |
| `npm run preview`                 | preview production build                     |
| `npm run check`                   | svelte-check                                 |
| `npm run lint`                    | oxlint + oxvelte                             |
| `npm run format` / `format:check` | oxfmt write / check                          |
| `npm run test`                    | vitest (unit + DB flow tests)                |
| `npm run test:e2e`                | Playwright e2e (`e2e/`)                      |
| `npm run e2e:reset`               | inspect the e2e tenant's row counts          |
| `npm run e2e:reset -- --force`    | wipe every row of the e2e tenant             |

## E2E data

The Playwright suite works on the account in `.env` (`E2E_EMAIL`/`E2E_PASS`).
`e2e/auth.setup.ts` wipes that account's owned tenant before the run and the
`teardown` project wipes it again afterwards, so the suite always starts from an
empty tenant and never accumulates rows. Point `E2E_EMAIL` at a dedicated test
account: any manual or demo data in that tenant is deleted on the next run.

`tests/support/tenant-reset.ts` resolves the tenant through an `owner` membership,
and every delete is RLS-scoped plus filtered by `tenant_id`, so other owners' data
is unreachable. The tenant, its membership and the auth user are kept, which is
why `npm run e2e:reset` can be run repeatedly.

## Deploy

- Staging: Netlify (`netlify.toml`)
- Production: GitHub Pages

## Docs

See `docs/` (PRD, business rules, data model, tech stack, roadmap, deployment).
