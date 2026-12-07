# Deployment & Environment

## Current hosting status

- **Production is live** at <https://labasubagia.github.io/kos-app/>. A push to `main` starts the GitHub Actions build with `BASE_PATH=/kos-app`, and the build goes to GitHub Pages.
- **Netlify is currently disabled.** Its free allowance is used up. The staging site and the deploy previews for a PR or a branch are offline. The Supabase project `kos-app-staging` and its accounts (`owner1`/`admin1`) are intact. Only the frontend host is missing.
- While Netlify is off, review and manual testing use the **local stack** (`npm run e2e:up` and `npm run dev:e2e`). You can also test the live site after the change reaches `main`. Never point the e2e suite at staging (see `README.md`). Do not use production rows to imitate staging data.
- To bring staging back, reconnect a Netlify site to this repository. It picks up `netlify.toml` again. Then set `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` in *Site configuration → Environment variables*, and add the new origin to Supabase *Auth → URL configuration*. Last, restore the preview line in `AGENTS.md` and in the PR checklist.

## Environment strategy

| Env | Supabase | Frontend |
| --- | --- | --- |
| Staging | Project `kos-app-staging` | **Netlify** — *disabled* (free plan used up, previews off) |
| Production (live) | Project `kos-app` | GitHub Pages |

- GitHub Pages allows **one site for each repository**. Production uses Pages. Staging uses **Netlify** while it is connected, so the project keeps one source repository.
- Each environment stores its secrets (the Supabase URL and the anon key) in GitHub Secrets for that environment.

## GitHub Development Flow (trunk-based)

- **`main`** is the integration branch **and** production. Each merge builds and deploys to GitHub Pages.
- Work on a short branch off `main`: `feat/...` or `fix/...`. A **PR is required**.
- Each PR runs CI (`svelte-check`, lint, build, `e2e.yml`). It also gets a **Netlify deploy preview** while the Netlify site is connected. That is off now.
- Review and test on the local stack, or on a preview when one exists.
- A merge to `main` rebuilds the production site. `.github/workflows/deploy.yml` does the build, then GitHub Pages serves it.
- Protect `main` with a required status check and a review.

## Prod release (implemented)

- The workflow `.github/workflows/deploy.yml` does the prod release. A push to `main` starts a build, and the build goes to GitHub Pages. A tag marks a release with SemVer.
- Mark a release with `git tag v<major>.<minor>.<patch>`, then `git push origin <tag>`. The tag does not deploy. The merge to `main` did that already.
- The app reads the `BASE_PATH` env at build time. It is empty (root) by default, and `/kos-app` in the Pages workflow. All internal links respect the base through `import.meta.env.BASE_URL`.
- These repository settings are necessary. The Pages source is GitHub Actions. The Actions **variables** are `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, the same names that `ci.yml` uses.

## Supabase migrations

- Handle a SQL migration in its PR with `supabase db diff`, and review it before the merge. Make sure it works in both directions.
- **CI migrates production.** `.github/workflows/migrate.yml` runs on each merge to `main` that changes `supabase/migrations/`, or on `workflow_dispatch`. It applies the pending migrations with `supabase db push`.
  - It is separate from `deploy.yml`, so a failing migration never blocks the site deploy.
  - It sits behind the `production` GitHub Environment, so an approval click is necessary before it touches prod.
  - Each run logs `supabase migration list`, prints the pending list with `db push --dry-run`, then applies.
  - There is no schema dump before the push. `supabase db dump` runs `pg_dump` from the image for `db.major_version` (15), and both projects run Postgres 17.12. The server and the client differ, so the dump aborts.
  - Roll back the schema with a forward migration, or restore a Supabase backup.
  - Runs are serialized with `concurrency: migrate-production` and no cancel. Two merges can never push at the same time.
  - These values are necessary: the secrets `SUPABASE_ACCESS_TOKEN` (`sbp_…`) and `SUPABASE_DB_PASSWORD`, and the variable `SUPABASE_PROJECT_REF` = `kezznnslybhygpwqxlhg`. Nothing else is necessary.
  - The last step calls `pg_notify('pgrst','reload schema')` through the session pooler (5432) with the same password. No `SUPABASE_DB_URL` is necessary.
  - The `production` environment must list required reviewers. Without them the approval gate does nothing.
- **Staging stays manual.** Link the staging project with `supabase link --project-ref reowqgvohqcwxcbaoysg`, then run `supabase db push` before you test a PR that changes the schema. A PR preview, while Netlify is connected, builds against staging data.
- Do not run a migration by hand in the dashboard.
- A migration that changes an RPC signature needs a schema cache reload. Without it, a client gets `Could not find the function … in the schema cache`. Two examples: `generate_bills` gains `p_contract_id`, and `20260101000023` adds `generate_bills_for_contract` and `generate_bills_for_tenant`.
- `20260101000013` and `20260101000023` end with `pg_notify('pgrst','reload schema')`, so they reload the cache when they apply.
- For a database that ran a migration before that line existed, run this once: `select pg_notify('pgrst','reload schema');`.
- Migrate the new RPCs before the bundle that calls them. Migration 0023 also keeps the legacy `generate_bills` signature, scoped to the caller's tenants when a JWT is present. An older bundle therefore stays safe during the window.

## Multi-tenant (SaaS)

- Each environment has its own tenant data. Staging data never mixes with production data.
- Within one environment, each owner works in their own tenant, isolated by RLS.
- The test accounts (`owner1`/`admin1`) live in the staging tenant. Production gets its own `owner1`/`admin1` accounts later, created again.

## Local secrets and headers

- **The app needs no secret at runtime.** It reads only `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, which are inlined at build time. RLS does the authorization.
- `SERVICE_ROLE_KEY` sits in the ignored local `.env`. Only `scripts/ci-supabase-setup.mjs` and `tests/support/service.ts` read it.
- That key bypasses RLS. Never commit it, never paste it into a build variable, and never add it to Netlify or GitHub settings. Rotate it in the dashboard if it was ever shared.
- `supabase/seed-demo.mjs` signs in with a known demo password and writes into that account's tenant. Run it only against a local stack or the staging project. Never run it against production.
- **CI checks the schema, not only the code.** `tests/integration/schema-guards.test.ts` runs `public.schema_guard_report()` (migration `20260101000027`) against the local stack in the E2E job. It fails on any drift:
  - RLS is off
  - a policy is missing or extra, compared with the reviewed inventory
  - a policy expression does not check membership
  - an UPDATE policy has no `WITH CHECK`
  - a view has no `security_invoker`
  - a SECURITY DEFINER function has no `search_path`, or no membership check
  - a foreign key between two tenant tables carries only the id
  - an internal function is callable by an app role
- The inventory is a snapshot in the migration. Adding a policy or an RPC means updating it in the same PR.
- **`npm audit` runs online in CI** (`ci.yml`, production dependencies). A critical advisory fails the build. The full report is logged, so a high or moderate finding can go to an issue.
- **Headers are defence in depth, never the boundary.** Netlify (`netlify.toml` → `[[headers]]`) sends `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, a referrer policy and a Permissions-Policy.
- GitHub Pages cannot send a custom header. While Netlify is offline, **production sends none**: no CSP and no frame policy. RLS protects the data, and the app has no raw-HTML sink.
- The header block in `netlify.toml` takes effect again when the Netlify site is connected.

## E2E gates

| Event | Suite |
| --- | --- |
| `pull_request` push (`opened`, `synchronize`, `reopened`, `ready_for_review`) | full suite — the verdict on every head |
| docs-only PR (nothing outside `**/*.md`, `docs/`, `.github/ISSUE_TEMPLATE/`, `supabase/seed-demo.mjs`) | suite skipped — the workflow still starts, so the required `e2e` check reports `success` instead of hanging pending |
| `push` to `main` | full suite — the same check the PR passed, re-run on the deployed tree |
| label `e2e-debug` | full suite with `DEBUG=pw:api` |
| `merge_group` (merge queue) | full suite — the gate that actually blocks a merge |
| nightly `schedule` | full suite, fails when the flake list is non-empty |
| `workflow_dispatch` | full suite (optional `debug` input) |

There is no smoke subset.
The suite is about 2 min of a 3.5 min job on a warm stack. The stack, not the tests, is the rest of the job. A grep split hid coverage and did not save time.
A draft change runs nothing.

**A docs-only change skips the suite. It does not skip the workflow.** `e2e` is a required check.
A workflow that `paths-ignore` filters out never creates its check, so the PR stays blocked forever (#262, seen on #259).
The `pull_request` trigger therefore has no path filter. A `changes` job diffs the PR range against the same ignore list, and `if` skips the `e2e` job when nothing outside the list changed.
A job skipped in that way reports `success`, and the run summary gives the reason.
Keep the filter on `push: main`. A docs-only commit there gates nothing.

### Local stacks: dev, and e2e that cannot touch it

There are two compose projects over one set of services, and one entry point for both: `scripts/compose.sh {dev|e2e} {up|down|run}`.
The script picks the engine itself. It uses Docker when its daemon answers, else podman. `COMPOSE_ENGINE=podman` forces podman.
A `docker --version` check is not enough, because it answers with a dead daemon.
One entry point means dev and e2e cannot drift onto different paths, and there is no `:podman` twin to remember.

Neither project uses `up --wait`. podman-compose has no `--wait`. Docker's `--wait` would trip over the `migrate`/`seed` one-shots that exit 0.
Readiness is polled instead: the app URL for `dev up` (`scripts/wait-for-url.mjs`), and the runner's own gate for `e2e run`.

| Commands | Project / files | Ports | Data |
| --- | --- | --- | --- |
| `dev:up` / `dev:down` | `kos-app-dev`, `compose.yaml` | app 5173, api 54321, db 54322 | `kos-app-dev_db-data`, kept by `dev:down` |
| `e2e:test` (cycle), or `e2e:up` / `e2e:down` | `kos-app-e2e`, `compose.yaml` + `compose.e2e.yaml` | app 5175, api 54421, db 54422 | `kos-app-e2e_db-data`, deleted by the cycle |

- **The e2e volume is disposable on purpose. The dev volume is not.** The suite must be able to throw its stack away: `e2e:down` is `down -v`.
- Both stacks were one project before. In that shape the `-v` deleted the `dev:up` database, which is the "my data is gone after a test run" bug.
- Two project names give two volume sets, so the `-v` only reaches the e2e one. `dev:down` carries no `-v` at all.
- **Two port sets (`compose.e2e.env`) let both stacks run at once.** You can keep dev up while you iterate on specs.
- Both sides run the same migrations, the same tables and the same seed. A test that passes locally therefore behaves the same in CI. Pointing e2e at hosted staging is no longer supported.
- The ports are interpolated (`APP_PORT`/`API_PORT`/`DB_PORT`, defaulting to the dev numbers). One service definition therefore serves both projects.
- **This command reuses a database from the single-project era.** The old volume is `kos-app-e2e_db-data`, and the new dev volume is `kos-app-dev_db-data`:

  ```sh
  podman volume create kos-app-dev_db-data &&
  podman volume export kos-app-e2e_db-data -o /tmp/db.tar &&
  podman volume import kos-app-dev_db-data /tmp/db.tar
  ```

- The migrations record themselves in `_local_migrations`, so `dev:up` then skips them instead of replaying them.
- **The browser comes from a container, not the host.** `npm run e2e:test` runs the suite inside `mcr.microsoft.com/playwright:v1.65.1-noble`.
- That tag is the `@playwright/test` version in `package.json`, and a unit test compares the two.
- The browsers and their OS packages are baked into the image. There is therefore no host `npx playwright install`, and no `~/.cache/ms-playwright` to drift out of version against the runner.
- There is also no `--with-deps`. Its `apt-get` step is what hangs on a slow or locked mirror.
- **`network_mode: host` keeps it one environment.** In a bridged container, `127.0.0.1:54421` is the test container itself.
- The app's baked browser URL and the kong CORS origin list would each need a second address: a second app service, or a forwarder.
- The host namespace makes `localhost:5175` and `127.0.0.1:54421` mean what they mean in a host run. No URL, app-env, CORS or session-key change is necessary.
- This works on Linux only. Docker Desktop's VM has no host namespace, so the suite runs on the host there.
- The `playwright` service lives in `compose.e2e.yaml`, so it can never take part in `dev:up`. `profiles: [e2e]` also keeps it out of `e2e:up`.
- **One command is the whole cycle.** `e2e:test` runs `scripts/compose.sh e2e run`: `up -d`, the suite, then `down -v` from an `EXIT` trap.
- A failing run therefore cannot leave containers behind.
- Arguments pass through. `npm run e2e:test -- npx playwright test e2e/bills.spec.ts` replaces the default `playwright test`. `E2E_KEEP=1` skips the teardown for the iteration loop.
- Measured on podman 5.7 with a warm volume: about 1 m 30 s all-in for one spec. With the stack kept up it is about 25 s, and 5 s of that is the test.
- The loop therefore keeps the stack, and the all-in-one command is the gate.
- The entrypoint (`scripts/e2e-in-container.sh`) gates on a working sign-in and on the app answering, the way `app` gates itself. That is also why `up` needs no `--wait`.
- Each run writes `test-results/results.json` for `npm run e2e:slow`. Add `-e CI=1` only for the HTML report and the retry.
- Rootful Docker writes `test-results/` and `playwright-report/` as root. Rootless podman leaves them yours.
- After a Docker run, run `sudo chown -R "$USER" test-results playwright-report`.
- A host run still works and stays the fallback: `npm run test:e2e`, with `npx playwright install chromium` once and no `--with-deps`.
- **The e2e app serves the prerendered build. The dev stack serves the dev server.** `compose.e2e.yaml` sets `APP_MODE=preview`, so the app runs `npm run build` and `vite preview`.
- That is the artifact that CI and prod serve (adapter-static, base-path aware). A local green therefore means the deployed bundle works.
- It rebuilds on each `up` (about 10 to 20 s, once for each `E2E_KEEP=1` loop). The adapter deletes its out dir, and a mount point cannot be deleted inside a container: `Device or resource busy 'build'`.
- `build/` is also shared with the host through the bind mount, where a host `npm run build` inlines `.env`, the hosted project. `dev:up` keeps `vite dev` for HMR.
- **Local iteration runs targeted specs against a dev-mode app, not the full suite**. The full suite is the CI gate, and it runs on every push. The inner loop must not pay for forty-nine other specs.
- The loop is:

  ```sh
  npm run e2e:up        # the stack, once — it stays up until e2e:down
  npm run dev:e2e       # terminal 1: host vite dev on 5173 against the e2e stack
  npm run e2e:here -- e2e/timeline.spec.ts   # terminal 2: just the spec at hand
  ```

- `dev:e2e` (`scripts/dev-e2e.sh`) runs the app in **dev mode**, not the container's preview build, so edits hot-reload while specs run.
- It points `PUBLIC_SUPABASE_URL` at the e2e stack's gateway (the `API_PORT` from `compose.e2e.env`). It reads the public local demo anon key from `tests/support/local-env.ts` instead of copying it into a third file.
- Port 5173 is not arbitrary. The kong CORS allowlist (`supabase/local/kong.yml`) covers only 5173 and 5175, so a browser on another origin cannot call the stack.
- `e2e:here` (`scripts/e2e-here.sh`) exports the same URL for the test process's PostgREST fixtures.
- It refuses to run without a spec argument, because the full suite is `test:e2e`'s job. It fails with a hint when nothing answers on 5173.
- `dev:e2e` also refuses to start when a dev server already answers on 5173. It names the Supabase URL that server points at.
- The reason: a stale `npm run dev` from an earlier session serves the app built from the repo `.env`, the hosted project.
- vite then only prints a command-lock error, and the specs run against that app instead of this checkout's. Each one stops on `/signup`.
- A targeted run inside the container also works when the host dev server is out of the picture: `npm run e2e:test -- npx playwright test e2e/<spec>.spec.ts`.
- **The app container listens on the port it publishes** (`${APP_PORT}` in and out), so vite's HMR websocket points at the origin the browser is on.
- The dev project uses 5173 and the e2e project uses 5175.
- `src/lib/supabase.ts` still splits the browser URL (the published `api` port) from SSR (`PUBLIC_SUPABASE_INTERNAL_URL=http://gateway:8000`, unit-tested). Inside the container, `127.0.0.1` is the container.
- `scripts/app-in-container.sh` runs `npm ci` only when `package-lock.json` changed.
- Re-installing on each `up` cost about 40 s. It also emptied `node_modules` under the Playwright runner, whose `npx` then went to the registry for a browser bundle it already had.
- **The account must exist in the stack.** The account in `.env` does not exist locally, and `seed` provisions one. CI keeps provisioning through `scripts/ci-supabase-setup.mjs`.
- **The keys are the published Supabase local demo pair.** They are hard-coded in `compose.yaml` and mirrored in `tests/support/local-env.ts`.
- They are not credentials, because they sign nothing outside the container. Each line carries `# ggignore`, because GitGuardian flags the values and the `*PASSWORD:` key names otherwise.
- A generator plus `--env-file` was the previous shape: two commands and a file to keep in sync, for values that are public anyway.
- **`supabase/local/seed.sql`** creates the suite's account (`e2e-local@test.dev`) and its owner tenant as part of `up`, idempotently.
- GoTrue needs two details. `confirmation_token`/`recovery_token`/`email_change*` must be `''` and not NULL: it scans them into strings, and NULL is a 500.
- The `auth.identities` row must point at the user for a password login.
- **Tests ignore `.env`.** `process.env` wins: the e2e runner passes this project's ports, and CI derives real values from `supabase status`. Otherwise the local defaults apply.
- A checkout with a hosted `.env` therefore cannot silently run e2e against staging.
- The gateway omits Kong's key-auth/ACL plugins on purpose. PostgREST still verifies the JWT and RLS is the boundary, and a second consumers list next to `supabase/config.toml` would only drift.
- Its CORS list carries every origin the browser can be on: 5173 for dev, and 5175 for the e2e app. It also carries the headers that supabase-js sends.
- Without `accept-profile`/`content-profile` the preflight fails with `request header field accept-profile is not allowed`. The app then looks broken in the browser while curl works.
- **These files were verified with `podman compose up -d`** (Podman 5.7, podman-compose 1.5). Four things are easy to get wrong, and the files now state them.
  - **Images are fully qualified.** The supabase images use the same `public.ecr.aws/supabase/*` mirror that the CLI pulls from. podman-compose does not resolve a short name on a machine without `unqualified-search-registries`, and Docker Hub's `supabase/kong:2.8.1` denies access.
  - **`db-init` sets role passwords.** The image creates `authenticator`, `supabase_auth_admin` and `supabase_storage_admin` with no password, while `pg_hba`'s catch-all rule is `scram-sha-256`. GoTrue and PostgREST therefore die with `failed SASL auth`. The step connects as `supabase_admin`, the image's superuser, and it is idempotent. `postgres` is not a superuser until `db-init` promotes it.
  - **`migrate` records what it applied** in `_local_migrations`. `up` on an existing volume then skips instead of replaying `create type role_type` and dying. The CLI keeps the same state in `supabase_migrations.schema_migrations`.
  - **No service is two one-shots deep.** podman-compose follows one `service_completed_successfully` hop and leaves the next dependent `Created`. A 4-service repro verified it: `a → b` ran, `c → b` never started.
  - `migrate` and `seed` therefore hang off `db: service_healthy` and order themselves by polling: `auth.users`, then the last row of `_local_migrations`. `app` depends on `gateway` only, and gates itself with `scripts/wait-for-e2e-stack.mjs` on a successful sign-in.
- `dev:up` also starts the app (5173). For hot reload against the stack, bring up only the service containers (`podman compose up -d db db-init auth rest gateway migrate seed`) and run `npm run dev` on the host.
- Then export `PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and `PUBLIC_SUPABASE_ANON_KEY`, the demo anon key in `compose.yaml`, because a host dev server reads `.env`, whose URL is the hosted project.
- Tests do not read `.env` and need neither value. The first request is slow (Vite dependency optimization), and later ones answer in about 150 ms.

### Merge queue (the full-suite gate)

`merge_group` is the only event that runs on the **merged tree**: `main` plus the PR, batched with up to 5 other queue entries.
It therefore catches what two individually-green PRs break together.
`main` also requires `strict: true` (the branch is up to date), which costs a rebase for each merge when no queue exists.

**Secret scanning is part of `check (24)`.** `scripts/scan-secrets.sh` downloads gitleaks 8.30.1, checks its SHA-256, and scans a range.
The range is the PR range (`origin/<base>..HEAD`), `origin/main..HEAD` on the merge queue, or the full history on `main` and on a manual run.
Nothing scans on a timer. `check (24)` is the gate. The scheduled copy in `e2e.yml` only added a permanent `skipping` row to each PR's checks.
`.gitleaks.toml` extends the default rules. It allowlists only the published Supabase local demo pair, by the `supabase-demo` issuer fragment, plus `*.env.local`. The scan fails on any other finding.
An empty range is a failure, not a pass. GitGuardian remains corroboration, not the gate.

**Before you enable the queue**, each required check on `main` must report on the queue ref. A required check that stays silent there leaves the entry waiting and blocks all merges:

| Required check | Reports on `merge_group`? |
| --- | --- |
| `check (24)` — `ci.yml` | yes, trigger added with this section |
| `validate` — `pr-validation.yml` | yes, trigger plus an early success when there is no `pull_request` payload |
| `e2e` — `e2e.yml` | yes, full suite (the gate this exists for) |
| `GitGuardian Security Checks` (app) | **verify**: if the app does not report on `gh-readonly-queue/…`, drop it from the required list or keep it non-required |

Enable the queue in **Settings → Branches → the `main` protection rule → Require merge queue**. The classic protection REST API does not expose the field, so this is a UI toggle (or a ruleset), not a repository change.

**The queue and the PRs run the same suite.** Each PR push runs the full suite. The queue therefore re-runs what the PR passed, on the merged tree. The queue stays the verdict, not the only coverage.
To make the suite merge-group-only, drop the `pull_request` trigger. The trade: a broken PR then fails only at queue time. At about 2 min of tests, that trade is not worth taking yet.

- **One job, one suite, the same containers as the local run.** CI runs `scripts/compose.sh e2e up` and then `… run`. There is no Supabase CLI, no host browser install and no apt.
- The job therefore validates `compose.yaml` / `compose.e2e.yaml` and the prerendered build on every PR.
- The prep is the image tars, restored from the cache that `image-cache.yml` seeds on `main` and keyed on the compose files.
- Then a cold `compose up` runs with the in-container `npm ci` and the `APP_MODE=preview` build. That is about 90 s measured on podman; Docker on `ubuntu-latest` is the unverified side.
- The tests then take about 2 min on 4 workers. Sharding would duplicate the startup for each shard, so the suite runs as-is on every trigger.
- **The container adds two things to the job.** The runner writes `test-results/` and `playwright-report/` as root into the bind-mounted workspace. A `chown` step hands them back before the flake report writes `flaky.json` into them, and that report must run on failure.
- The vitest DB flows stay on the runner, so `PUBLIC_SUPABASE_URL` is exported with this project's api port (54421). The local defaults point at the dev stack's 54321.
- Both values are asserted in `tests/unit/e2e-image-pin.test.ts`.
- **Retries are visible, not silent.** `retries: 1` stops an infrastructure hiccup from costing a rerun, but a red→green retry exits the run successfully.
- Each CI run therefore writes `test-results/flaky.json` (artifact `flake-report`, empty list included) through `scripts/e2e-flaky-report.mjs`, which also annotates each flaky test.
- That artifact is uploaded on each run and carries `results.json` beside `flaky.json`, so `npm run e2e:slow` can rank the suite from a green run. The larger `test-results` artifact (traces, `playwright-report/`) stays failure-only.
- **The nightly makes flake red.** It keeps one retry. With retries off, a flaky test just fails sometimes, and that is indistinguishable from a broken test.
- It runs the report with `--fail`, so a non-empty flake list fails the run. It is the only run that turns a retried pass into a signal.
- **Deferred on purpose**: sharding (see above), and `--fail-on-flaky-tests` on PRs. The second needs a quarantine list, otherwise the first known flake blocks every unrelated PR.
- **Measured** as job wall clock on `ubuntu-latest`, with the Supabase images and the browsers cached:
  - full suite 3 m 34 s on #204, with 69 s of tests
  - after the 2026 e2e cleanup, the test step is 2 m 0 s at 4 workers (was 2 m 45 s)
  - the removed smoke split ran in 2 m 31 s (#206). That is about a minute saved per intermediate push, which is not worth hiding the rest of the suite
  - the rest of the job is the stack, which is also why sharding was not worth it
- **Fixtures are inserted through PostgREST unless the form is the subject.** `seedRoom` / `seedRenter` / `seedFixtures` in `e2e/support/helpers.ts` cost about 0.1 s per row.
- The same location → building → room → renter through the forms costs about 18 s, and it re-tests CRUD that the dedicated specs already own.
- The CRUD journeys (`locations`, `renter-room`, `bulk-rooms`) and the check-in dialog keep the form path.

## Hosted security settings (project owner checklist)

These settings live in the Supabase dashboard, not in this repository. CI cannot assert them.
Review them once for each environment, and record the date and the result here:

| Setting | Where | Expected | Staging | Prod |
| --- | --- | --- | --- | --- |
| Email confirmation | Authentication → Providers → Email | Required for new accounts (the app handles the no-session signup branch) | ☐ not yet verified | ☐ not yet verified |
| Password minimum | Authentication → Providers → Email | 8 characters or more (the signup form warns below 6) | ☐ not yet verified | ☐ not yet verified |
| MFA | Authentication → Multi-factor | Available (owners handle money data) | ☐ not yet verified | ☐ not yet verified |
| Rate limits | Authentication → Rate limits | Email sign-in and sign-up throttled; defaults are acceptable | ☐ not yet verified | ☐ not yet verified |
| Redirect URLs | Authentication → URL configuration | Only the GitHub Pages origin, and the staging and preview origins while Netlify is connected | ☐ not yet verified | ☐ not yet verified |
| Migration state | `supabase link --project-ref <ref> && supabase migration list` | Remote and local columns match for each checked-in migration | ☐ not yet verified | ☐ not yet verified |
| Service-role key rotation | Settings → API | Rotated if it was ever pasted into a ticket, a chat or a shared file | ☐ not yet verified | ☐ not yet verified |

Status at the time of writing: **not verified**. The checks above belong to the project owner, because they need dashboard access.
Run `supabase migration list` for staging and production after each migration PR. `migrate.yml` applies to production automatically, while staging is pushed by hand.
