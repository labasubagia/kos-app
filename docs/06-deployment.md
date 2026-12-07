# Deployment & Environment

## Current hosting status
- **Production is live** at <https://labasubagia.github.io/kos-app/>: `main` → GitHub Actions build (`BASE_PATH=/kos-app`) → GitHub Pages.
- **Netlify is currently disabled** — its free-tier allowance is used up, so the staging site and the per-PR/branch deploy previews are offline. The `kos-app-staging` Supabase project and the staging accounts (`owner1`/`admin1`) are untouched; only the frontend host is missing.
- While Netlify is off, review and manual testing happen against the **local stack** (`npm run e2e:up` + `npm run dev:e2e`), or on the live site once the change is on `main`. Never point the e2e suite at staging (see `README.md`), and do not use production rows to imitate staging data.
- To bring staging back: reconnect a Netlify site to this repo (it picks up `netlify.toml` again), set `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` in *Site configuration → Environment variables*, add the new origin to Supabase *Auth → URL configuration*, and restore the preview mention in `AGENTS.md` and the PR checklist.

## Environment strategy
| Env | Supabase | Frontend |
|---|---|---|
| Staging | Project `kos-app-staging` | **Netlify** — *disabled* (free plan exhausted, previews off) |
| Production (live) | Project `kos-app` | GitHub Pages |

- GitHub Pages = **1 site per repo** → prod uses Pages; staging uses **Netlify** (when connected) to keep a single source repo.
- Secrets per env (Supabase URL + anon key) stored in GitHub Secrets per environment.

## GitHub Development Flow (trunk-based)
- **`main`** = integration **and production**: every merge builds and deploys to GitHub Pages.
- Short feature branches (`feat/...`, `fix/...`) off `main`; **PR required**.
- Each PR → CI (`svelte-check`, lint, build, `e2e.yml`), plus a **Netlify deploy preview** only while the Netlify site is connected (currently off).
- Review/test against the local stack, or a preview when one exists.
- Merge to `main` → the production site rebuilds (`.github/workflows/deploy.yml`: build → GitHub Pages).
- Protect `main`: required status check + review.

## Prod release (implemented)
- Workflow `.github/workflows/deploy.yml` handles the prod release: push to `main` → build → GitHub Pages; tags are SemVer release markers.
- Mark a release with `git tag v<major>.<minor>.<patch>`, then `git push origin <tag>`. The tag does not deploy. The merge to `main` did that already.
- App uses `BASE_PATH` env (build-time): empty (root) by default, `/kos-app` in the Pages workflow. All internal links are base-aware via `import.meta.env.BASE_URL`.
- Repo settings needed: Pages source = GitHub Actions; Actions **variables** `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` (same names `ci.yml` uses).

## Supabase migrations
- SQL migrations handled per PR (`supabase db diff`); review before merge. Ensure forward/backward compatibility.
- **Production is migrated by CI**: `.github/workflows/migrate.yml` runs on every merge to `main` that touches `supabase/migrations/` (or via `workflow_dispatch`) and applies pending migrations with `supabase db push`. It is separate from `deploy.yml` so a failing migration never blocks the site deploy, and it is gated behind the `production` GitHub Environment, so an approval click is required before it touches prod.
  - Each run logs `supabase migration list`, prints the pending list via `db push --dry-run`, then applies. There is no pre-push schema dump: `supabase db dump` runs `pg_dump` from the image for `db.major_version` (15), while both projects run Postgres 17.12, so it aborts with a server/client version mismatch. Roll back schema by shipping a forward migration, or restore from a Supabase backup.
  - Runs are serialized (`concurrency: migrate-production`, no cancel) so two merges can never push concurrently.
  - Required config: secrets `SUPABASE_ACCESS_TOKEN` (`sbp_…`) and `SUPABASE_DB_PASSWORD`, variable `SUPABASE_PROJECT_REF` = `kezznnslybhygpwqxlhg`. Nothing else — the trailing `pg_notify('pgrst','reload schema')` step reaches the database through the session pooler (5432) using the same password, so no `SUPABASE_DB_URL` is needed.
  - The `production` environment must list required reviewers, otherwise the approval gate is a no-op.
- **Staging stays manual**: link the staging project (`supabase link --project-ref reowqgvohqcwxcbaoysg`) and run `supabase db push` before testing a schema-changing PR — PR previews, when Netlify is connected, build against staging data.
- Never manual migrations in the dashboard.
- After pushing a migration that changes an RPC signature (e.g. `generate_bills` gaining `p_contract_id`, or `20260101000023` adding `generate_bills_for_contract` / `generate_bills_for_tenant`), PostgREST must reload its schema cache or clients hit `Could not find the function … in the schema cache`. `20260101000013` and `20260101000023` end with `pg_notify('pgrst','reload schema')` to self-heal on apply. For a DB that already ran a migration before that line existed, run once: `select pg_notify('pgrst','reload schema');`. The new RPCs must be migrated before the bundle that calls them; migration 0023 also keeps the legacy `generate_bills` signature working (scoped to the caller's tenants when a JWT is present) so an older bundle stays safe during the window.

## Multi-tenant (SaaS)
- Each env (staging/prod) has its own tenant dataset — staging data never mixes with prod.
- Within one env: each owner works in their own tenant, isolated by RLS.
- Test accounts (`owner1`/`admin1`) live in the staging tenant; prod will later have its own `owner1`/`admin1` accounts, recreated.

## Local secrets and headers
- **No secret is needed at runtime.** The shipped app only reads `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` (inlined at build; authorization is RLS). `SERVICE_ROLE_KEY` in the ignored local `.env` is only for `scripts/ci-supabase-setup.mjs` and `tests/support/service.ts`: it bypasses RLS, so it must never be committed, pasted into a build variable, or added to Netlify/GitHub settings. Rotate it in the dashboard if it was ever shared.
- `supabase/seed-demo.mjs` signs in with a known demo password and writes into that account's tenant: run it only against a local stack or the staging project, never production.
- **CI checks the schema, not just the code.** `tests/integration/schema-guards.test.ts` runs `public.schema_guard_report()` (migration `20260101000027`) against the local stack in the E2E job and fails on any drift: RLS off, a policy missing or extra versus the reviewed inventory, a policy whose expression does not check membership, an UPDATE policy without WITH CHECK, a view without `security_invoker`, a SECURITY DEFINER function without `search_path` or a membership check, an id-only foreign key between tenant tables, or an internal function callable by an app role. The inventory is a snapshot in the migration, so adding a policy or an RPC means updating it in the same PR.
- **`npm audit` runs online in CI** (`ci.yml`, prod dependencies). Critical advisories fail the build; the full report is logged so high/moderate findings can be triaged in an issue.
- **Headers are defence in depth, never the boundary.** Netlify (`netlify.toml` → `[[headers]]`) sends `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, a referrer policy and a Permissions-Policy. GitHub Pages cannot send custom headers, so, with Netlify offline, **production sends none** — no CSP/frame policy at all; RLS is what protects the data, and no raw-HTML sink exists in the app. The `netlify.toml` header block only takes effect again when the Netlify site is connected.

## E2E gates

| Event | Suite |
|---|---|
| `pull_request` push (`opened`, `synchronize`, `reopened`, `ready_for_review`) | full suite — the verdict on every head |
| docs-only PR (nothing outside `**/*.md`, `docs/`, `.github/ISSUE_TEMPLATE/`, `supabase/seed-demo.mjs`) | suite skipped — the workflow still starts, so the required `e2e` check reports `success` instead of hanging pending |
| `push` to `main` | full suite — the same check the PR passed, re-run on the deployed tree |
| label `e2e-debug` | full suite with `DEBUG=pw:api` |
| `merge_group` (merge queue) | full suite — the gate that actually blocks a merge |
| nightly `schedule` | full suite, fails when the flake list is non-empty |
| `workflow_dispatch` | full suite (optional `debug` input) |

There is no smoke subset. The suite is ~2 min of a ~3.5 min job on a warm
stack; the stack, not the tests, is the rest, so a grep split hid coverage
without buying time. Draft changes run nothing.

**Docs-only changes skip the suite, they do not skip the workflow.** `e2e` is a
required check, and a workflow filtered out by `paths-ignore` never creates its
check, which leaves the PR blocked forever (#262, seen on #259). So the
`pull_request` trigger has no path filter: a `changes` job diffs the PR range
against the same ignore list and the `e2e` job is skipped by `if` when nothing
outside it changed. A job skipped that way reports `success`, and the run summary
says why. Keep `push: main` filtered — a docs-only commit there gates nothing.

### Local stacks: dev, and e2e that cannot touch it

Two compose projects over one set of services, and one entry point for both:
`scripts/compose.sh {dev|e2e} {up|down|run}`. It picks the engine itself — Docker
when its daemon answers (not just `docker --version`, which answers with a dead
daemon), else podman; `COMPOSE_ENGINE=podman` to force one — so dev and e2e cannot
drift onto different paths and there is no `:podman` twin to remember. Neither uses
`up --wait`: podman-compose has no `--wait`, and Docker's would trip over the
`migrate`/`seed` one-shots exiting 0, so readiness is polled — the app URL for
`dev up` (`scripts/wait-for-url.mjs`), the runner's own gate for `e2e run`.

| Commands | Project / files | Ports | Data |
|---|---|---|---|
| `dev:up` / `dev:down` | `kos-app-dev`, `compose.yaml` | app 5173, api 54321, db 54322 | `kos-app-dev_db-data`, kept by `dev:down` |
| `e2e:test` (cycle), or `e2e:up` / `e2e:down` | `kos-app-e2e`, `compose.yaml` + `compose.e2e.yaml` | app 5175, api 54421, db 54422 | `kos-app-e2e_db-data`, deleted by the cycle |

- **The e2e volume is disposable on purpose; the dev one is not.** The suite has to
  be able to throw its stack away (`e2e:down` is `down -v`), and while both were one
  project that `-v` deleted the `dev:up` database — the "my data is gone after a
  test run" bug. Two project names = two volume sets, so the `-v` only ever reaches
  the e2e one; `dev:down` carries no `-v` at all.
- **Two port sets (`compose.e2e.env`) let both stacks run at once**, so you can keep
  dev up while iterating on specs. Same migrations, same tables, same seed on both
  sides, so a test that passes locally behaves the same in CI; pointing e2e at
  hosted staging is no longer supported. Ports are interpolated
  (`APP_PORT`/`API_PORT`/`DB_PORT`, defaulting to the dev numbers), which is what
  lets one service definition serve both projects.
- Reusing a database from the single-project era: the old volume is
  `kos-app-e2e_db-data`, the new dev one is `kos-app-dev_db-data` —
  `podman volume create kos-app-dev_db-data &&
  podman volume export kos-app-e2e_db-data -o /tmp/db.tar &&
  podman volume import kos-app-dev_db-data /tmp/db.tar` carries it over (the
  migrations record themselves in `_local_migrations`, so `dev:up` then skips
  instead of replaying them).
- **The browser comes from a container, not the host.** `npm run e2e:test` runs the
  suite inside `mcr.microsoft.com/playwright:v1.65.1-noble`, whose tag is the
  `@playwright/test` version in `package.json` (a unit test compares the two): the
  browsers and their OS packages are baked into the image, so there is no host
  `npx playwright install` — and no `--with-deps`, whose `apt-get` step is what
  hangs on a slow or locked mirror — and no `~/.cache/ms-playwright` to drift out
  of version against the runner.
  - **`network_mode: host` is what keeps it one environment.** In a bridged
    container `127.0.0.1:54421` is the test container itself, so the app's baked
    browser URL and kong's CORS origin list would each need a second address (a
    second app service, or a forwarder). Borrowing the host namespace makes
    `localhost:5175` and `127.0.0.1:54421` mean exactly what they mean in a host
    run: no URL, app-env, CORS or session-key change. Linux only — Docker
    Desktop's VM has no host namespace, so there the suite still runs on the host.
    (The `playwright` service lives in `compose.e2e.yaml`, so it can never take
    part in `dev:up`; `profiles: [e2e]` keeps it out of `e2e:up` too.)
  - **One command is the whole cycle.** `e2e:test` runs
    `scripts/compose.sh e2e run`: `up -d`, the suite, then `down -v` from an `EXIT` trap, so
    a failing run cannot leave containers behind. Args are passed through —
    `npm run e2e:test -- npx playwright test e2e/bills.spec.ts` replaces the default
    `playwright test` — and `E2E_KEEP=1` skips the teardown for the iteration loop.
    Measured on podman 5.7 with a warm volume: ~1 m 30 s all-in for a single spec,
    against ~25 s (5 s of it the test) with the stack kept up, so the loop keeps the
    stack and the all-in-one command is the gate. The entrypoint
    (`scripts/e2e-in-container.sh`) gates on a working sign-in and on the app
    answering, the way `app` gates itself — that is also why `up` needs no
    `--wait`. Every run writes `test-results/results.json` for `npm run e2e:slow`;
    add `-e CI=1` only for the HTML report and the retry.
  - Rootful Docker writes `test-results/` and `playwright-report/` as root;
    rootless podman leaves them yours. After a Docker run:
    `sudo chown -R "$USER" test-results playwright-report`.
  - Host runs still work and stay the fallback: `npm run test:e2e` with
    `npx playwright install chromium` (no `--with-deps`) once.
- **The e2e app serves the prerendered build, the dev stack the dev server.**
  `compose.e2e.yaml` sets `APP_MODE=preview`, so the app runs `npm run build` and
  `vite preview` — the artifact CI and prod serve (adapter-static, base-path aware) —
  which is what makes a local green mean the deployed bundle works. It rebuilds on
  every `up` (~10–20 s, once per `E2E_KEEP=1` loop), because the adapter deletes its
  out dir (a mount point cannot be deleted inside a container: `Device or resource
  busy 'build'`) and because `build/` is shared with the host through the bind mount,
  where a host `npm run build` inlines `.env` — the hosted project. `dev:up` keeps
  `vite dev` for HMR.
- **Local iteration runs targeted specs against a dev-mode app, not the full suite.**
  The full suite is CI's gate (it runs on every push); the inner loop should not pay
  for forty-nine other specs. The loop is:

  ```sh
  npm run e2e:up        # the stack, once — it stays up until e2e:down
  npm run dev:e2e       # terminal 1: host vite dev on 5173 against the e2e stack
  npm run e2e:here -- e2e/timeline.spec.ts   # terminal 2: just the spec at hand
  ```

  `dev:e2e` (`scripts/dev-e2e.sh`) runs the app in **dev mode — not the container's
  preview build** — so edits hot-reload while specs run; it points
  `PUBLIC_SUPABASE_URL` at the e2e stack's gateway (the `API_PORT` from
  `compose.e2e.env`) and reads the public local demo anon key from
  `tests/support/local-env.ts` rather than copying it into a third file. Port 5173
  is not arbitrary: kong's CORS allowlist (`supabase/local/kong.yml`) covers only
  5173 and 5175, so a browser on any other origin cannot call the stack.
  `e2e:here` (`scripts/e2e-here.sh`) exports the same URL for the test process's
  PostgREST fixtures, refuses to run without a spec argument (the full suite is
  `test:e2e`'s job), and fails with a hint when nothing answers on 5173.
  `dev:e2e` also refuses to start when a dev server is already answering on 5173,
  and names the Supabase URL that server is pointed at: a stale `npm run dev` from
  an earlier session serves the app built from the repo `.env` (the hosted
  project), vite then only prints a command-lock error, and the specs run against
  that app instead of this checkout's — every one of them stopping on `/signup`.
  Targeted runs inside the container also work when the host dev server is out of
  the picture: `npm run e2e:test -- npx playwright test e2e/<spec>.spec.ts`.
- **The app container listens on the port it publishes** (`${APP_PORT}` in and out),
  so vite's HMR websocket points at the origin the browser is on; the dev project
  uses 5173, the e2e project 5175. `src/lib/supabase.ts` still splits the browser
  URL (published `api` port) from SSR (`PUBLIC_SUPABASE_INTERNAL_URL=http://gateway:8000`,
  unit-tested), because inside the container `127.0.0.1` is the container.
- `scripts/app-in-container.sh` runs `npm ci` only when `package-lock.json`
  changed. Re-installing on every `up` cost ~40 s and emptied `node_modules` under
  the Playwright runner, whose `npx` then went to the registry for a browser bundle
  it already had.
- **The account must exist in the stack.** The account in `.env` does not exist
  locally; `seed` provisions one. CI keeps provisioning through
  `scripts/ci-supabase-setup.mjs`.
- Keys are the **published Supabase local demo pair**, hard-coded in `compose.yaml`
  and mirrored in `tests/support/local-env.ts`. They are not credentials — they sign
  nothing outside the container — and each line carries `# ggignore` because
  GitGuardian flags the values and the `*PASSWORD:` key names otherwise. A
  generator plus `--env-file` was the previous shape: two commands and a file to
  keep in sync for values that are public anyway.
- **`supabase/local/seed.sql`** creates the suite's account (`e2e-local@test.dev`)
  and its owner tenant as part of `up`, idempotently. Two details GoTrue needs:
  `confirmation_token`/`recovery_token`/`email_change*` must be `''` and not NULL
  (it scans them into strings; NULL is a 500), and the `auth.identities` row must
  point at the user for a password login.
- **Tests ignore `.env`.** `process.env` wins (the e2e runner passes this project's
  ports; CI derives real values from `supabase status`), otherwise the local
  defaults apply, so a checkout with a hosted `.env` cannot silently run e2e
  against staging.
- The gateway omits Kong's key-auth/ACL plugins on purpose: PostgREST still
  verifies the JWT and RLS is the boundary, and a second consumers list next to
  `supabase/config.toml` would only drift. Its CORS list carries every origin the
  browser can be on (5173 for dev, 5175 for the e2e app) plus the headers
  supabase-js sends: without `accept-profile`/`content-profile` the preflight fails
  (`request header field accept-profile is not allowed`) and the app looks broken
  in the browser while curl works.
- Verified with `podman compose up -d` (Podman 5.7, podman-compose 1.5). Three
  things that are easy to get wrong and are now explicit in the files:
  - **Images are fully qualified**, and the supabase ones use the same
    `public.ecr.aws/supabase/*` mirror the CLI pulls from: podman-compose does not
    resolve short names on a machine without `unqualified-search-registries`, and
    Docker Hub's `supabase/kong:2.8.1` denies access.
  - **`db-init` sets role passwords.** The image creates `authenticator`,
    `supabase_auth_admin` and `supabase_storage_admin` with no password while
    `pg_hba`'s catch-all rule is `scram-sha-256`, so GoTrue and PostgREST die with
    `failed SASL auth`. It connects as `supabase_admin` (the image's superuser;
    `postgres` is not one until `db-init` promotes it) and is idempotent.
  - **`migrate` records what it applied** in `_local_migrations`, so `up` on an
    existing volume skips instead of replaying `create type role_type` and dying —
    the CLI keeps the same state in `supabase_migrations.schema_migrations`.
  - **No service is two one-shots deep.** podman-compose follows one
    `service_completed_successfully` hop and leaves the next dependent `Created`
    (verified with a 4-service repro: `a → b` ran, `c → b` never started). So
    `migrate` and `seed` hang off `db: service_healthy` and order themselves by
    polling (`auth.users`, then the last row of `_local_migrations`), and `app`
    depends on `gateway` only, gating itself with
    `scripts/wait-for-e2e-stack.mjs` on a successful sign-in.
- `dev:up` starts the app too (5173). For hot reload against the stack instead,
  bring up only the service containers
  (`podman compose up -d db db-init auth rest gateway migrate seed`) and run
  `npm run dev` on the host — but then export
  `PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and `PUBLIC_SUPABASE_ANON_KEY` (the
  demo anon key in `compose.yaml`), because a host dev server reads `.env`, whose
  URL is the hosted project. Tests do not read `.env` and need neither. The first
  request is slow (Vite dependency optimization); later ones answer in ~150 ms.

### Merge queue (the full-suite gate)

`merge_group` is the only event that runs on the **merged tree** (`main` + the PR,
batched with up to 5 other queue entries), so it catches what two
individually-green PRs break together. `main` also requires `strict: true`
(branch up to date), which costs a rebase per merge without a queue.

**Secret scanning is part of `check (24)`.** `scripts/scan-secrets.sh` downloads
gitleaks 8.30.1, verifies its SHA-256, and scans the PR range (`origin/<base>..HEAD`),
`origin/main..HEAD` on the merge queue, or full history on `main` and manual runs.
Nothing scans on a timer: `check (24)` is the gate, and the scheduled copy that used to
sit in `e2e.yml` only added a permanent `skipping` row to every PR's checks. `.gitleaks.toml` extends the default rules and allowlists only the
published Supabase local demo pair by its `supabase-demo` issuer fragment plus
`*.env.local`; the scan fails on any other finding. An empty range is a failure,
not a pass. GitGuardian remains corroboration, not the gate.

**Before enabling it**, every required check on `main` must report on the queue
ref — a required check that stays silent there leaves the entry waiting and
blocks every merge:

| Required check | Reports on `merge_group`? |
|---|---|
| `check (24)` — `ci.yml` | yes, trigger added with this section |
| `validate` — `pr-validation.yml` | yes, trigger plus an early success when there is no `pull_request` payload |
| `e2e` — `e2e.yml` | yes, full suite (the gate this exists for) |
| `GitGuardian Security Checks` (app) | **verify**: if the app does not report on `gh-readonly-queue/…`, drop it from the required list or keep it non-required |

Enable it in **Settings → Branches → the `main` protection rule → Require merge
queue**. The classic protection REST API does not expose the field, so this is a
UI toggle (or a ruleset), not a repo change.

**The queue and PRs run the same suite.** Every PR push runs the full suite, so
the queue re-runs exactly what the PR passed on the merged tree; the queue stays
the verdict, not the only coverage. To make it merge-group-only, drop the
`pull_request` trigger — the trade is that a broken PR only fails at queue time,
and at ~2 min of tests it is not worth taking yet.

- **One job, one suite, the same containers as local.** CI runs
  `scripts/compose.sh e2e up` and then `… run` — no Supabase CLI, no host browser
  install, no apt — so the job validates `compose.yaml` / `compose.e2e.yaml` and the
  prerendered build on every PR. The prep is the image tars (restored from the
  cache `image-cache.yml` seeds on main, keyed on the compose files), a cold
  `compose up` with the in-container `npm ci` and the `APP_MODE=preview` build
  (~90 s measured on podman; Docker on `ubuntu-latest` is the unverified side), then
  ~2 min of tests on 4 workers. Sharding would duplicate that startup per shard, so
  the suite runs as-is on every trigger.
- **Two things the container adds to the job.** The runner writes `test-results/`
  and `playwright-report/` as root into the bind-mounted workspace, so a `chown`
  step hands them back before the flake report (which must run on failure) writes
  `flaky.json` into them; and the vitest DB flows stay on the runner, so
  `PUBLIC_SUPABASE_URL` is exported with this project's api port (54421) — the
  local defaults point at the dev stack's 54321. Both are asserted in
  `tests/unit/e2e-image-pin.test.ts`.
- **Retries are visible, not silent.** `retries: 1` keeps an infrastructure
  hiccup from costing a rerun, but a red→green retry exits the run successfully.
  Every CI run therefore writes `test-results/flaky.json` (artifact
  `flake-report`, empty list included) via `scripts/e2e-flaky-report.mjs`, which
  also annotates each flaky test. That artifact is uploaded on every run and
  carries `results.json` beside `flaky.json`, so `npm run e2e:slow` can rank the
  suite from a green run; the larger `test-results` artifact (traces,
  `playwright-report/`) stays failure-only.
- **The nightly makes flake red.** It keeps one retry (with retries off a flaky
  test just fails sometimes, indistinguishable from a broken one) and runs the
  report with `--fail`, so a non-empty flake list fails the run. That is the only
  run that turns a retried pass into a signal.
- **Deferred on purpose**: sharding (see above), and `--fail-on-flaky-tests` on
  PRs — that needs a quarantine list, otherwise the first known flake blocks
  every unrelated PR.
- **Measured** (job wall clock, `ubuntu-latest`, cached Supabase images and
  browsers): full suite 3 m 34 s on #204 (69 s of tests). After the 2026 e2e
  cleanup the test step is 2 m 0 s at 4 workers (was 2 m 45 s). The removed
  smoke split ran in 2 m 31 s (#206) — about a minute saved per intermediate
  push, which is not worth hiding the rest of the suite. The rest of the job is
  the stack, which is why sharding was not worth it either.
- **Fixtures are inserted through PostgREST unless the form is the subject.**
  `seedRoom` / `seedRenter` / `seedFixtures` in `e2e/support/helpers.ts` cost
  ~0.1 s per row; the same location → building → room → renter through the forms
  costs ~18 s and re-tests CRUD the dedicated specs already own. The CRUD
  journeys (`locations`, `renter-room`, `bulk-rooms`) and the check-in dialog keep
  the form path.

## Hosted security settings (project owner checklist)
These live in the Supabase dashboard, not in this repository, so they cannot be asserted by CI. Review once per environment and record the date/result here:

| Setting | Where | Expected | Staging | Prod |
|---|---|---|---|---|
| Email confirmation | Authentication → Providers → Email | Required for new accounts (the app handles the no-session signup branch) | ☐ not yet verified | ☐ not yet verified |
| Password minimum | Authentication → Providers → Email | ≥ 8 characters (the signup form warns below 6) | ☐ not yet verified | ☐ not yet verified |
| MFA | Authentication → Multi-factor | Available (owners handle money data) | ☐ not yet verified | ☐ not yet verified |
| Rate limits | Authentication → Rate limits | Email sign-in and sign-up throttled; defaults are acceptable | ☐ not yet verified | ☐ not yet verified |
| Redirect URLs | Authentication → URL configuration | Only the GitHub Pages origin and, while Netlify is connected, the staging/preview origins | ☐ not yet verified | ☐ not yet verified |
| Migration state | `supabase link --project-ref <ref> && supabase migration list` | Remote and local columns match for every checked-in migration | ☐ not yet verified | ☐ not yet verified |
| Service-role key rotation | Settings → API | Rotated if it was ever pasted into a ticket, chat or shared file | ☐ not yet verified | ☐ not yet verified |

Status at the time of writing: **not verified** — the checks above are reserved
for the project owner, since they need dashboard access. `supabase migration
list` for staging/prod must be re-run after every migration PR, because
`migrate.yml` applies to prod automatically while staging is pushed by hand.
