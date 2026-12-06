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
| `npm run test:e2e`                | Playwright e2e (`e2e/`) on the host          |
| `npm run dev:up` / `dev:down`     | dev stack, waits for :5173, keeps volume     |
| `npm run e2e:test`                | whole e2e cycle: up → suite → down -v        |
| `npm run e2e:up` / `e2e:down`     | the e2e stack alone, when you want it up     |

## E2E data

**Two stacks, one set of services.** CI and a developer machine both run compose —
the same projects, the same migrations, the same seed — so a test that passes
locally behaves the same on CI; the only thing CI does not do is `dev:up` (it runs
the e2e project, which serves the prerendered build). Never point e2e at staging:
that was a second
environment with its own data, auth rate limits and a cleanup measured in
minutes, and it hid bugs that appeared in only one of them (UTC vs WIB dates,
tenant-wide totals).

| Commands                          | Project       | Ports                         | Data                                         |
| --------------------------------- | ------------- | ----------------------------- | -------------------------------------------- |
| `dev:up` / `dev:down`             | `kos-app-dev` | app 5173, api 54321, db 54322 | `kos-app-dev_db-data` — `dev:down` keeps it  |
| `e2e:test`, `e2e:up` / `e2e:down` | `kos-app-e2e` | app 5175, api 54421, db 54422 | `kos-app-e2e_db-data` — the cycle deletes it |

The e2e app serves the prerendered `build/` (`npm run build` → `vite preview`,
`APP_MODE=preview`), the artifact CI and prod serve — a green suite means the
deployed bundle works, not just the dev server. It rebuilds on each `up` (~10–20 s):
the adapter deletes its out dir, which a mount point cannot be, and `build/` is
shared with the host through the bind mount, where a host build inlines `.env`
(the hosted project). `dev:up` keeps `vite dev` for hot reload.

```sh
npm run dev:up              # dev stack on :5173, keeps its volume across down
npm run e2e:test            # up → full suite in Playwright's image → down -v
npm run e2e:test -- npx playwright test e2e/bills.spec.ts   # one spec, same cycle
E2E_KEEP=1 npm run e2e:test # leave the stack up; the next run is warm
npm run e2e:down            # the teardown on its own
```

Every command above goes through `scripts/compose.sh`, which picks the engine itself
— Docker when its daemon answers, else podman; `COMPOSE_ENGINE=podman` forces one —
so there is no `:podman` twin to remember and dev and e2e cannot drift onto different
paths. `e2e:test` is the whole cycle in one command: it tears the stack down even
when the suite fails (`trap`), so a run cannot leave containers behind, and
`test-results/` / `playwright-report/` are bind-mounted so they survive it. `dev:up`
returns when the app answers on `:5173` (`scripts/wait-for-url.mjs`). Neither uses
`up --wait`: podman-compose has no `--wait`, and Docker's would trip over the
`migrate`/`seed` one-shots exiting 0 — polling gives both engines the same path.
`e2e:up` / `e2e:down` stay for a warm loop or for poking at the seeded stack by hand.
Measured on podman 5.7 with a warm volume: `e2e:test` is ~1 m 30 s for a single spec
— podman-compose startup, not npm or the tests — while the same spec against a kept
stack is ~25 s of which 5 s is the test. So the loop is `E2E_KEEP=1` and the
all-in-one is the gate.

**Why two projects.** The suite needs `down -v` to throw its stack away, and while
dev and e2e were one project that `-v` also deleted the dev database — "my data is
gone after a test run". Different project names mean different volume sets, and
different ports (`compose.e2e.env`) mean both stacks can be up at once, so you can
leave dev running while you iterate on specs. `compose.e2e.yaml` layers only the
`playwright` runner over the same services; the ports are interpolated
(`APP_PORT`/`API_PORT`/`DB_PORT`, defaulting to the dev numbers), which is what
lets one service definition serve both projects.

An existing single-project volume moves over with
`podman volume create kos-app-dev_db-data && podman volume export kos-app-e2e_db-data
-o /tmp/db.tar && podman volume import kos-app-dev_db-data /tmp/db.tar`.

**No host browser install.** `e2e:test` runs inside
`mcr.microsoft.com/playwright:v1.65.1-noble`, whose tag is the `@playwright/test`
version in `package.json` (a unit test compares the two): chromium and its OS
packages are baked in, so there is no host `npx playwright install` — and no
`--with-deps`, whose `apt-get` step is what hangs on a slow or locked mirror. The
runner borrows the host's network namespace, so the published ports are the
browser's ports and kong's CORS list needs nothing extra. Linux only: Docker
Desktop's VM has no host namespace, so there the suite stays on the host.

`supabase/local/seed.sql` creates the account the suite signs in as
(`e2e-local@test.dev`) with its owner tenant, idempotently, so a second `up` on a
kept volume is a no-op. The keys are the **published Supabase local demo pair** —
not credentials, they sign nothing outside the container — and every line
GitGuardian would flag carries `# ggignore`, so the report stays clean without an
explanation per PR. `tests/support/local-env.ts` carries the same pair for the test
process, so `.env` is never read by e2e: a checkout with a hosted `.env` cannot
silently point the suite at staging.

Verified on Podman 5.7 + podman-compose 1.5 locally and with Docker in CI.
`compose.yaml` avoids swarm keys and `container_name` so both implementations read
it; `.github/workflows/image-cache.yml` seeds the image tars CI restores (keyed on
the compose files, since that is where the tags are pinned), and the Supabase CLI is
now only used by `migrate.yml` for production. The `app` container
listens on the port it publishes, so vite's HMR websocket matches the origin the
browser is on. For hot reload against the stack, run only the service containers
(`… up -d db db-init auth rest gateway migrate seed`) and `npm run dev` on the host
— but then export `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` (`.env` points
at the hosted project; tests never read it).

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

- Staging: Netlify (`netlify.toml`) — currently disabled (free plan exhausted), so no preview URL per PR;
  test against the local stack instead
- Production: GitHub Pages (live, deployed from `main`)

## Docs

See `docs/` (PRD, business rules, data model, tech stack, roadmap, deployment).
