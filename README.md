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

## E2E data

**One environment.** CI runs the CLI stack (`supabase start`) and a developer
machine runs `compose.yaml`, with the same migrations and the same tables. Do not
point e2e at staging: that was a second environment with its own data, auth rate
limits and a cleanup measured in minutes, and it hid bugs that appeared in only
one of them (UTC vs WIB dates, tenant-wide totals).

```sh
npm run e2e:up              # db, db-init, auth, rest, gateway, migrate, seed, app :5173
npm run test:e2e            # Playwright reuses the running app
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

**One tenant per test** (`e2e/support/fixtures.ts`): each test creates its own
user + owner tenant, injects that session before the app's first script, and
disposes both afterwards, so tests cannot see each other's rows and a retry starts
clean. No shared account, no setup/teardown project, no `e2e:reset`.
`e2e/support/global-setup.ts` sweeps `@test.dev` accounts a killed worker left
behind (older than an hour, so a concurrent run is never touched) and wipes their
tenants through `tests/support/tenant-reset.ts` — RLS-scoped plus filtered by
`tenant_id`. `auth.spec.ts` and `signup.spec.ts` use the guest fixture because they
exercise the form. The suite timeout is 180 s: a per-test tenant plus the dev
server's cold dependency scan measured 1.6 m on the heaviest spec (#211).

## Deploy

- Staging: Netlify (`netlify.toml`)
- Production: GitHub Pages

## Docs

See `docs/` (PRD, business rules, data model, tech stack, roadmap, deployment).

ci probe
