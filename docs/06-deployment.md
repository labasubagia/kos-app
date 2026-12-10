# Deployment & Environment

## Current hosting status

- **Production is live** at <https://labasubagia.github.io/kos-app/>. A push to `main` starts the GitHub Actions build with `BASE_PATH=/kos-app`, and the build goes to GitHub Pages.
- **Netlify is off.** Its free allowance is used up. The staging site and the deploy previews for a PR or a branch are offline. The Supabase project `kos-app-staging` and its accounts (`owner1`/`admin1`) are intact. Only the frontend host is missing.
- While Netlify is off, review and manual testing use the **local stack** (`npm run e2e:up` and `npm run dev:e2e`). You can also test the live site after the change reaches `main`. Never point the e2e suite at staging (see `docs/development/e2e-stack.md`). Do not use production rows to imitate staging data.
- To bring staging back, reconnect a Netlify site to this repository. It picks up `netlify.toml` again. Then set `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY` in *Site configuration → Environment variables*, and add the new origin to Supabase *Auth → URL configuration*. Last, restore the preview line in `AGENTS.md` and in the PR checklist.

## Environment strategy

| Env | Supabase | Frontend |
| --- | --- | --- |
| Staging | Project `kos-app-staging` | **Netlify** — *disabled* (free plan used up, previews off) |
| Production (live) | Project `kos-app` | GitHub Pages |

- GitHub Pages allows **one site for each repository**. Production uses Pages. Staging uses **Netlify** while it is connected, so the project keeps one source repository.
- Each environment stores its secrets (the Supabase URL and the anon key) in GitHub Secrets for that environment.

## Prod release (implemented)

- The workflow `.github/workflows/deploy.yml` does the prod release. A push to `main` starts a build, and the build goes to GitHub Pages. A tag marks a release with SemVer.
- Mark a release with `git tag v<major>.<minor>.<patch>`, then `git push origin <tag>`. The tag does not deploy. The merge to `main` did that already.
- The app reads the `BASE_PATH` env at build time. It is empty (root) by default, and `/kos-app` in the Pages workflow. All internal links respect the base through `import.meta.env.BASE_URL`.
- These repository settings are necessary. The Pages source is GitHub Actions. The Actions **variables** are `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, the same names that `ci.yml` uses.

The Supabase CLI is only used by `migrate.yml`, for production.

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
- The test accounts (`owner1`/`admin1`) live in the staging tenant. Production gets its own `owner1`/`admin1` accounts later, created again.

## Local secrets and headers

- **The app needs no secret at runtime.** It reads only `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, which are inlined at build time. RLS does the authorization.
- The CI workflow reads the service-role key from the local stack through `scripts/ci-supabase-env.mjs`, and `scripts/ci-supabase-setup.mjs` takes it from the CI environment.
- The test support reads it through `tests/support/db.ts`, which `tests/support/service.ts` uses. With no `SERVICE_ROLE_KEY` in the environment, `tests/support/db.ts` falls back to `LOCAL_SERVICE_ROLE_KEY` in `tests/support/local-env.ts`.
- That fallback is the committed local demo key with the `supabase-demo` issuer. The allowlist in `.gitleaks.toml` keys off that issuer, not off a path, so a real key in the same files still fails the scan.
- The tests read no key from `.env`. `tests/support/db.ts` does not consult `.env` on purpose: a checkout with a hosted `.env` must not silently point the suite at staging.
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
The stack start is what a run pays for, not the suite. A grep split hid coverage and paid that start again.
A smoke subset hides the suite and repeats the stack start for part of it.
A draft change runs nothing.

A PR runs two jobs: `check` (svelte-check, lint, build and the dependency audit) and the e2e suite.

**A docs-only change skips the suite. It does not skip the workflow.** `e2e` is a required check.
A workflow that `paths-ignore` filters out never creates its check, so the PR stays blocked forever (#262, seen on #259).
The `pull_request` trigger therefore has no path filter. A `changes` job diffs the PR range against the same ignore list, and `if` skips the `e2e` job when nothing outside the list changed.
A job skipped in that way reports `success`, and the run summary gives the reason.
Keep the filter on `push: main`. A docs-only commit there gates nothing.

The containers, the gateway and their quirks are in `docs/development/e2e-stack.md`.
**What CI adds to a local run:**

- Each run writes `test-results/results.json` for `npm run e2e:slow`. Add `-e CI=1` only for the HTML report and the retry.
- **CI derives the values it needs from `supabase status`.** The runner passes this project's ports, so a test never reads `.env`.
- **The account must exist in the stack.** The account in `.env` does not exist locally, and `seed` provisions one. CI keeps provisioning through `scripts/ci-supabase-setup.mjs`.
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
To make the suite merge-group-only, drop the `pull_request` trigger. The trade: a broken PR then fails only at queue time. The queue re-runs the same suite, so the trade gives nothing yet.

- **One job, one suite, the same containers as the local run.** CI runs `scripts/compose.sh e2e up` and then `… run`. There is no Supabase CLI, no host browser install and no apt.
- The job therefore validates `compose.yaml` / `compose.e2e.yaml` and the prerendered build on every PR.
- The prep is the image tars, restored from the cache that `image-cache.yml` seeds on `main` and keyed on the compose files.
- Then a cold `compose up` runs with the in-container `npm ci` and the `APP_MODE=preview` build. That cold start is what the job pays for; Docker on `ubuntu-latest` is the unverified side.
- Sharding would duplicate that startup for each shard, so the suite runs as one job on every trigger.
- **The container adds two things to the job.** The runner writes `test-results/` and `playwright-report/` as root into the bind-mounted workspace. A `chown` step hands them back before the flake report writes `flaky.json` into them, and that report must run on failure.
- The vitest DB flows stay on the runner, so `PUBLIC_SUPABASE_URL` is exported with this project's api port (54421). The local defaults point at the dev stack's 54321.
- Both values are asserted in `tests/unit/e2e-image-pin.test.ts`.
- **Retries are visible, not silent.** `retries: 1` stops an infrastructure hiccup from costing a rerun, but a red→green retry exits the run successfully.
- Each CI run therefore writes `test-results/flaky.json` (artifact `flake-report`, empty list included) through `scripts/e2e-flaky-report.mjs`, which also annotates each flaky test.
- That artifact is uploaded on each run and carries `results.json` beside `flaky.json`, so `npm run e2e:slow` can rank the suite from a green run. The larger `test-results` artifact (traces, `playwright-report/`) stays failure-only.
- **The nightly makes flake red.** It keeps one retry. With retries off, a flaky test just fails sometimes, and that is indistinguishable from a broken test.
- It runs the report with `--fail`, so a non-empty flake list fails the run. It is the only run that turns a retried pass into a signal.
- **Deferred on purpose**: sharding (see above), and `--fail-on-flaky-tests` on PRs. The second needs a quarantine list, otherwise the first known flake blocks every unrelated PR.
- **Fixtures are inserted through PostgREST unless the form is the subject.** `seedRoom` / `seedRenter` / `seedFixtures` in `e2e/support/helpers.ts` insert a row directly.
- The same location → building → room → renter through the forms is four form journeys, and it re-tests CRUD that the dedicated specs already own.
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
