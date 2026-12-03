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

**One environment.** CI runs the CLI stack (`supabase start`) and a developer
machine runs `compose.yaml`, with the same migrations and the same tables. Do not
point e2e at staging: that was a second environment with its own data, auth rate
limits and a cleanup measured in minutes, and it hid bugs that appeared in only
one of them (UTC vs WIB dates, tenant-wide totals).

```sh
npm run e2e:up              # db, db-init, auth, rest, gateway, migrate, seed, app :5173
npm run test:e2e            # Playwright reuses the running app
npm run e2e:reset           # inspect the tenant's row counts
npm run e2e:reset -- --force # wipe it, then verify it is empty
npm run e2e:down            # stop and delete the volumes
```

One command, no env file: `supabase/local/seed.sql` creates the account the suite
signs in as (`e2e-local@test.dev`) with its owner tenant, idempotently, so a
second `up` on a kept volume is a no-op. The keys are the **published Supabase
local demo pair** — not credentials, they sign nothing outside the container — and
every line GitGuardian would flag carries `# ggignore`, so the report stays clean
without an explanation per PR. `tests/support/local-env.ts` carries the same pair
for the test process, so `.env` is never read by e2e: a checkout with a hosted
`.env` cannot silently point the suite at staging.

Podman: `podman compose up -d` (no `--wait`); the stack is verified on Podman
5.7 + podman-compose 1.5. The `app` service publishes 5173, so stop a host
`npm run dev` first. `compose.yaml` avoids swarm keys and `container_name` so both
implementations read it; `supabase start` is Docker-only, which is why CI keeps
it and the developer machine does not.

`e2e/auth.setup.ts` wipes that account's owned tenant before the run and the
`teardown` project wipes it again afterwards, so the suite always starts from an
empty tenant and never accumulates rows. `tests/support/tenant-reset.ts` resolves
the tenant through an `owner` membership and every delete is RLS-scoped plus
filtered by `tenant_id`, so other owners' data is unreachable. The tenant, its
membership and the auth user are kept, which is why `npm run e2e:reset` can be run
repeatedly.

The suite is moving to one auth user + tenant per test (#211): tests then cannot
see each other's rows and a retry starts clean, and the setup/teardown wipe above
is dropped.

## Deploy

- Staging: Netlify (`netlify.toml`)
- Production: GitHub Pages

## Docs

See `docs/` (PRD, business rules, data model, tech stack, roadmap, deployment).
