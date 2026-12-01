# Deployment & Environment

## Initial status
- All development, data, and testing run in **staging** (free stack; accounts `owner1`/`admin1` are test accounts).
- **Production** has its wiring prepared but activates later, once staging is stable.
- Purpose of env: make testing easier — staging is free for experiments, prod stays clean.

## Environment strategy
| Env | Supabase | Frontend |
|---|---|---|
| Staging (active) | Project `kos-app-staging` | **Netlify** (free, URL preview per PR/branch) |
| Production (later) | Project `kos-app` | GitHub Pages |

- GitHub Pages = **1 site per repo** → prod uses Pages; staging uses **Netlify** to keep a single source repo.
- Secrets per env (Supabase URL + anon key) stored in GitHub Secrets per environment.

## GitHub Development Flow (trunk-based)
- **`main`** = integration; currently deployed as staging on Netlify.
- Short feature branches (`feat/...`, `fix/...`) off `main`; **PR required**.
- Each PR → **Netlify deploy preview** (unique URL) + CI (`svelte-check`, lint).
- Review/test on the preview against staging Supabase data.
- Merge to `main` → refresh the staging site.
- **Prod release**: push to `main` → GitHub Actions build → GitHub Pages.
- Protect `main`: required status check + review.

## Prod release (implemented)
- Workflow `.github/workflows/deploy.yml` handles the prod release: push to `main` → build → GitHub Pages; tags are SemVer release markers.
- App uses `BASE_PATH` env (build-time): empty (root) by default, `/kos-app` in the Pages workflow. All internal links are base-aware via `import.meta.env.BASE_URL`.
- Repo settings needed: Pages source = GitHub Actions; Actions **variables** `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_ANON_KEY` (same names `ci.yml` uses).

## Supabase migrations
- SQL migrations handled per PR (`supabase db diff`); review before merge. Ensure forward/backward compatibility.
- **Production is migrated by CI**: `.github/workflows/migrate.yml` runs on every merge to `main` that touches `supabase/migrations/` (or via `workflow_dispatch`) and applies pending migrations with `supabase db push`. It is separate from `deploy.yml` so a failing migration never blocks the site deploy, and it is gated behind the `production` GitHub Environment, so an approval click is required before it touches prod.
  - Each run logs `supabase migration list`, prints the pending list via `db push --dry-run`, then applies. There is no pre-push schema dump: `supabase db dump` runs `pg_dump` from the image for `db.major_version` (15), while both projects run Postgres 17.12, so it aborts with a server/client version mismatch. Roll back schema by shipping a forward migration, or restore from a Supabase backup.
  - Runs are serialized (`concurrency: migrate-production`, no cancel) so two merges can never push concurrently.
  - Required config: secrets `SUPABASE_ACCESS_TOKEN` (`sbp_…`) and `SUPABASE_DB_PASSWORD`, variable `SUPABASE_PROJECT_REF` = `kezznnslybhygpwqxlhg`. Nothing else — the trailing `pg_notify('pgrst','reload schema')` step reaches the database through the session pooler (5432) using the same password, so no `SUPABASE_DB_URL` is needed.
  - The `production` environment must list required reviewers, otherwise the approval gate is a no-op.
- **Staging stays manual**: link the staging project (`supabase link --project-ref reowqgvohqcwxcbaoysg`) and run `supabase db push` before testing a schema-changing PR — PR previews build against staging data.
- Never manual migrations in the dashboard.
- After pushing a migration that changes an RPC signature (e.g. `generate_bills` gaining `p_contract_id`, or `20260101000023` adding `generate_bills_for_contract` / `generate_bills_for_tenant`), PostgREST must reload its schema cache or clients hit `Could not find the function … in the schema cache`. `20260101000013` and `20260101000023` end with `pg_notify('pgrst','reload schema')` to self-heal on apply. For a DB that already ran a migration before that line existed, run once: `select pg_notify('pgrst','reload schema');`. The new RPCs must be migrated before the bundle that calls them; migration 0023 also keeps the legacy `generate_bills` signature working (scoped to the caller's tenants when a JWT is present) so an older bundle stays safe during the window.

## Multi-tenant (SaaS)
- Each env (staging/prod) has its own tenant dataset — staging data never mixes with prod.
- Within one env: each owner works in their own tenant, isolated by RLS.
- Test accounts (`owner1`/`admin1`) live in the staging tenant; prod will later have its own `owner1`/`admin1` accounts, recreated.
