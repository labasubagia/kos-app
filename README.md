# kos-app

A SaaS app for boarding-house management. It is multi-tenant: many owners work in one deployment, and each owner has a separate data area.
Stack: SvelteKit (Svelte 5, runes), TypeScript, Tailwind CSS v4, shadcn-svelte and Supabase.
The stack is free, and the project has a single source repository.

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

The env vars are declared in `src/env.ts` through `defineEnvVars`.
This app has only public (`PUBLIC_*`) variables. They are inlined at build time, and they are safe to ship, because RLS does the authorization and no secret does.
Never put the Supabase service-role key in `src/env.ts`. It is a full-access credential, and only a local script or test reads it, from the ignored `.env`.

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

**Two stacks, one set of services.** CI and a developer machine both run compose: the same projects, the same migrations and the same seed.
A test that passes locally therefore behaves the same on CI.
The one thing that CI does not do is `dev:up`; it runs the e2e project, which serves the prerendered build.

Never point e2e at staging. That was a second environment, with its own data, its own auth rate limits and a cleanup measured in minutes.
It also hid the bugs that appeared in only one environment (UTC vs WIB dates, tenant-wide totals).

| Commands                          | Project       | Ports                         | Data                                         |
| --------------------------------- | ------------- | ----------------------------- | -------------------------------------------- |
| `dev:up` / `dev:down`             | `kos-app-dev` | app 5173, api 54321, db 54322 | `kos-app-dev_db-data` — `dev:down` keeps it  |
| `e2e:test`, `e2e:up` / `e2e:down` | `kos-app-e2e` | app 5175, api 54421, db 54422 | `kos-app-e2e_db-data` — the cycle deletes it |

The e2e app serves the prerendered `build/` (`npm run build` → `vite preview`, `APP_MODE=preview`). That is the artifact that CI and prod serve, so a green suite means the deployed bundle works, not only the dev server.
It rebuilds on each `up` (~10–20 s), for two reasons. First, the adapter deletes its out dir, and a container cannot delete a mount point. Second, `build/` is shared with the host through the bind mount, where a host build inlines `.env`, the hosted project.
`dev:up` keeps `vite dev` for hot reload.

```sh
npm run dev:up              # dev stack on :5173, keeps its volume across down
npm run e2e:test            # up → full suite in Playwright's image → down -v
npm run e2e:test -- npx playwright test e2e/bills.spec.ts   # one spec, same cycle
E2E_KEEP=1 npm run e2e:test # leave the stack up; the next run is warm
npm run e2e:down            # the teardown on its own
```

Each command above goes through `scripts/compose.sh`, which picks the engine itself: Docker when its daemon answers, else podman. `COMPOSE_ENGINE=podman` forces podman.
There is therefore no `:podman` twin to remember, and dev and e2e cannot drift onto different paths.

`e2e:test` is the whole cycle in one command. It tears the stack down even when the suite fails (`trap`), so a run cannot leave containers behind.
`test-results/` and `playwright-report/` are bind-mounted, so they survive the teardown.
`dev:up` returns when the app answers on `:5173` (`scripts/wait-for-url.mjs`).

Neither command uses `up --wait`. podman-compose has no `--wait`, and Docker's would trip over the `migrate`/`seed` one-shots that exit 0. Polling gives both engines the same path.
`e2e:up` and `e2e:down` stay for a warm loop, or for poking at the seeded stack by hand.

Measured on podman 5.7 with a warm volume: `e2e:test` takes ~1 m 30 s for a single spec. That is podman-compose startup, not npm and not the tests.
The same spec against a kept stack takes ~25 s, of which 5 s is the test. The loop is therefore `E2E_KEEP=1`, and the all-in-one command is the gate.

**Why two projects.** The suite needs `down -v` to throw its stack away. While dev and e2e were one project, that `-v` also deleted the dev database: "my data is gone after a test run".
Different project names mean different volume sets. Different ports (`compose.e2e.env`) mean both stacks can be up at once, so you can leave dev running while you iterate on specs.
`compose.e2e.yaml` layers only the `playwright` runner over the same services. The ports are interpolated (`APP_PORT`/`API_PORT`/`DB_PORT`, defaulting to the dev numbers), which is what lets one service definition serve both projects.

An existing single-project volume moves over with this command:

```sh
podman volume create kos-app-dev_db-data && podman volume export kos-app-e2e_db-data -o /tmp/db.tar && podman volume import kos-app-dev_db-data /tmp/db.tar
```

**No host browser install.** `e2e:test` runs inside `mcr.microsoft.com/playwright:v1.65.1-noble`. That tag is the `@playwright/test` version in `package.json`, and a unit test compares the two.
Chromium and its OS packages are baked in, so there is no host `npx playwright install`. There is also no `--with-deps`, whose `apt-get` step is what hangs on a slow or locked mirror.
The runner borrows the host's network namespace, so the published ports are the browser's ports, and the CORS list of kong needs nothing extra.
This works on Linux only. Docker Desktop's VM has no host namespace, so the suite stays on the host there.

`supabase/local/seed.sql` creates the account that the suite signs in as (`e2e-local@test.dev`), with its owner tenant, idempotently. A second `up` on a kept volume is therefore a no-op.
The keys are the **published Supabase local demo pair**. They are not credentials, and they sign nothing outside the container.
Each line that GitGuardian would flag carries `# ggignore`, so the report stays clean without an explanation in each PR.
`tests/support/local-env.ts` carries the same pair for the test process, so e2e never reads `.env`. A checkout with a hosted `.env` therefore cannot silently point the suite at staging.

Verified on Podman 5.7 and podman-compose 1.5 locally, and with Docker in CI.
`compose.yaml` avoids the swarm keys and `container_name`, so both implementations read it.
`.github/workflows/image-cache.yml` seeds the image tars that CI restores, keyed on the compose files, because that is where the tags are pinned.
The Supabase CLI is now only used by `migrate.yml`, for production.
The `app` container listens on the port it publishes, so vite's HMR websocket matches the origin the browser is on.
For hot reload against the stack, run only the service containers (`… up -d db db-init auth rest gateway migrate seed`) and `npm run dev` on the host.
Then export `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, because `.env` points at the hosted project. Tests never read it.

**One tenant for each test** (`e2e/support/fixtures.ts`). Each test creates its own user and owner tenant, injects that session before the app's first script, and disposes of both afterwards.
Tests therefore cannot see the rows of another test, and a retry starts clean. There is no shared account, no setup/teardown project and no `e2e:reset`.
`e2e/support/global-setup.ts` sweeps the `@test.dev` accounts that a killed worker left behind, and wipes their tenants through `tests/support/tenant-reset.ts`, which is RLS-scoped plus filtered by `tenant_id`.
An account older than an hour is swept, so a concurrent run is never touched.
`auth.spec.ts` and `signup.spec.ts` use the guest fixture, because they exercise the form.
The suite timeout is 180 s. A per-test tenant plus the cold dependency scan of the dev server measured 1.6 m on the heaviest spec (#211).

## Deploy

- Staging: Netlify (`netlify.toml`). It is currently disabled because the free plan is used up, so there is no preview URL for each PR. Test against the local stack instead.
- Production: GitHub Pages (live, deployed from `main`)

## Docs

See `docs/` for the PRD, the business rules, the data model, the tech stack, the roadmap and the deployment.
