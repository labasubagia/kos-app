# Repository Guidelines

## Project Overview
SaaS multi-tenant web app for boarding-house management (rooms, tenants, contracts, monthly bills, payments). Each owner (tenant) gets an isolated data area and can add admins (e.g., spouse/children). **Status: implemented** — locations/buildings/rooms, renters, contracts (check-in/out, extend), bills (due-date driven, late fees, arrears), payments (FIFO or per-period), expenses, dashboard, finance, members and settings are live, with vitest DB flows and Playwright e2e suites in CI. **Language: the entire development process is in English** — docs, issues, PRs, commits, code, comments, and discussions. The UI itself is localized (`svelte-i18n`, `en` source catalog + Bahasa Indonesia): a visitor opens in their device language (Indonesian if the device asks for it, English otherwise) and can switch in Settings.

## Architecture & Data Flow
- **Frontend**: SvelteKit + `adapter-static` → static artifacts on GitHub Pages (prod, live). Netlify hosts the staging site and PR previews only while its site is connected — currently disabled, its free plan is exhausted. No app server.
- **Backend/data**: Supabase (Postgres + Auth + RLS + Edge Functions). All data integrity is enforced in Postgres.
- **Component UI**: shadcn-svelte (bits-ui + Tailwind CSS).
- **Data flow**: UI → Supabase SDK (JS) → API/RLS → Postgres. No custom REST API; heavy logic lives in DB (constraints + RLS) or Edge Functions (bill generation).
- **Multi-tenant**: `tenants` ↔ `memberships` (role `owner`/`admin`); business tables carry `tenant_id`; RLS `tenant_id IN (SELECT tenant_id FROM memberships WHERE user_id = auth.uid())`.

## Key Directories
Folder structure only; read the code for what lives inside.
- `docs/` — design decisions (current source of truth): PRD and scope, business rules, data model, tech stack, roadmap, deployment. `docs/development/` holds contributor guides.
- `docs/ux-flow/`, `docs/ux-paths/`, `docs/screenshots/` — regenerable review artifacts (skill output). Gitignored on purpose: they describe a past commit, so regenerate them with the skill instead of committing them.
- `src/routes/` — SvelteKit routes (`(app)` pages, login/signup/create-tenant).
- `src/lib/data/` — data access, one module per domain, behind a single barrel; heavy rules stay in Postgres.
- `src/lib/logic/` — pure functions (money, dates, periods, bill and timeline layout, chart axis): the first home for a rule that needs no rendering and no database.
- `src/lib/components/ui/` — generated shadcn-svelte primitives only; `src/lib/components/app/` — project-owned list shells (filter bar, list card, entity dialog, menus, pagination, record detail, row actions); `src/lib/components/` — single-purpose feature components.
- `src/lib/i18n/` — the translation layer: one source catalog, one translation typed against it, device-language detection, and the per-device stored locale.
- `supabase/migrations/` — SQL migrations (schema source of truth), with an RLS audit query and a demo seeder for local/staging only.
- `tests/` — vitest unit + DB-flow tests; `e2e/` — Playwright suites; `scripts/` — CI, stack and reset helpers.

## Development Commands
```bash
# scaffold SvelteKit (sv CLI, successor to create-svelte)
npx sv create . --template minimal --types ts --no-add-ons
# Tailwind + shadcn-svelte
npx shadcn-svelte@latest init --preset vega --base-color neutral --css src/app.css
# lint/format (Rust): oxlint + oxvelte for .svelte + oxfmt
npm run lint && npm run format
# git hooks: husky runs lint-staged on staged files
# installed by `npm install` via the prepare script; bypass with --no-verify
# Supabase migrations (per env)
supabase link --project-ref <staging|prod>
supabase db push
# deploy
git push origin staging          # → Netlify preview, only while its site is connected (currently disabled)
git push origin main             # → GitHub Pages (prod): auto-deploys via GitHub Actions
git tag v<major>.<minor>.<patch> # SemVer release marker, e.g. v1.0.0
git push origin v1.0.0           # push the tag (release metadata only; no deploy)
```

## Development Workflow (GitHub)
- **Every task** (feature, bug, refactor) → create an **Issue** first with a label (`bug`, `enhancement`, `chore`, `docs`). Tiny typo/doc fixes may go straight to PR without an issue.
- **Issue template**: issue bodies follow the issue template for their label — `bug` → Description, Steps to Reproduce, Expected Behavior, Actual Behavior; `enhancement` → Goal, Acceptance Criteria, Scope & Non-Goals; `chore` → Context, Task Breakdown. A workflow validates the sections; fill them before opening the issue.
- **Branching**: `feat/<desc>` / `fix/<desc>` (or `chore/<desc>`) off `main`; PR required.
- **PR body**: follows the PR template — Description, Type of change, Changes, Testing, Checklist, Database / Migrations. A workflow fails the PR when a section is missing; a body that only says "closes #<id>" and a summary fails. The closing keyword `fixes #<id>` (or `closes #<id>`) must appear **as plain text**, not inside code formatting, or GitHub will not close the issue on merge.
- **PR** → CI (type check, lint, build, the full e2e suite), plus a Netlify deploy preview whenever that site is connected (currently disabled). After opening a PR, monitor its checks until all jobs pass; never merge or mark done with red CI. With no preview, verify UI work against the local stack, never against staging or prod data.
- **Secrets**: a required scan gates every PR, and GitGuardian runs as corroboration — **read its summary, not the icon**. A `neutral` conclusion still satisfies the check, so it does not block a merge; it can mean "nothing scannable in the diff" or that findings were classified below the fail threshold while the summary counted secrets. Keep secrets out of the diff instead of allowlisting them. The only allowed exception is the published Supabase local demo pair needed for a stack that starts with no env file, and those lines carry an ignore marker **with a comment saying why**; an unreviewed marker is not a pass.
- **E2E gate — the full suite in CI, targeted specs locally** (details in the deployment doc):
  - The **whole suite** runs on every push to a non-draft PR, on `main`, on `ready_for_review`, on the merge queue, on a nightly schedule and on manual dispatch. There is no smoke subset — a grep split hides coverage without buying time. Drafts run nothing. A **docs-only PR still starts the workflow and skips the suite**: the skipped job reports success, which is what the required check needs. Never put `paths-ignore` on the trigger: a workflow filtered out by path leaves its checks pending forever and blocks the PR.
  - The only run label is `e2e-debug`: it re-runs the suite with every Playwright call logged, which is how a hanging test is pinpointed.
  - A required check that stays silent on a merge-queue ref blocks every merge, so the other workflows carry the queue trigger too.
  - **Flake**: a red→green retry exits the run green, so the uploaded report is the only signal. Do not re-run to get green; if it lists a flaky test, open an issue with the artifact. The nightly turns a non-empty list into a failure.
  - **Cheap fixtures**: a spec seeds the rows it is not asserting the creation of through the API helpers, and keeps the form path only for the CRUD journeys and for the dialog under test.
  - **Local**: iterate with the spec you are touching, not the full suite — the suite is CI's gate, not the inner loop. The stack runs on either container engine (Docker when its daemon answers, else podman) and the targeted runs are in the test conventions guide.
- **Issue ↔ PR gap review (mandatory before merge)**: compare the PR against its issue first — every acceptance-criteria item and the scope/non-goals, then state for each whether the PR implements it, tests it, or deliberately departs from it. A requirement that is unimplemented, silently dropped or contradicted by the diff is a gap: fix it, or surface it in the PR and update the issue, before merging. Report the gap list in the merge summary so an unchecked criterion is never passed off as done.
- **Acceptance criteria**: before merging, tick every acceptance-criteria checkbox in the issue body. GitHub does not tick them when a PR closes the issue, so do it by hand, and only tick what CI or a manual check actually verified.
- **Status tracking**: GitHub Projects (3-column board) — *Todo / In Progress / Done*. Assign the issue, drag columns.
- **Prod release** (SemVer `v<major>.<minor>.<patch>`): merging to `main` auto-deploys to GitHub Pages; the tag marks the release.
- Supabase migrations handled per PR (`supabase db diff`); review before merge.
- **Merge policy**: never merge a PR without explicit user approval. Propose the PR, then wait for the user to approve before merging.

## Code Conventions & Common Patterns
- **Naming**: kebab-case tables/emails, lowercase enum types (`kosong`, `owner`).
- **Error handling**: guardrails client-side; final integrity in DB (RLS + constraints). No empty try/catch.
- **Async**: SvelteKit `load` functions + `supabase` client; `await` all queries.
- **State management**: props/events + small stores; avoid complex stores (YAGNI).
- **Tenant context**: inject `tenant_id` from user session (via `memberships`); never hardcode.
- **One home per shared UI pattern**: table row actions, the row-action column and its skeleton come from the single shared component in `src/lib/components/app/`, not from each page — a new column must not re-invent its padding, width or colour. Same idea for the list shells: a list page composes them, it does not re-implement them.
- **Format & language**: English for every development artifact — code, identifiers, comments, commits, issues, PRs, docs, discussions. User-facing text comes from the catalogs (`IDR`, `Y-m-d` stay as data).
- **i18n**: no user-visible string literal in `src/routes/**` or `src/lib/components/**` (outside `components/ui/`). Add the key to the source catalog, translate it in the same change, then read it through the translation function — the catalogs are typed against each other, so a missed key is a type error. Month and day names come from the locale-aware helpers, never from a hardcoded array. Unit tests guard unknown keys, empty messages and dropped placeholders. Domain acronyms stay Indonesian where they name the thing readers know — `NIK` in `id`, "National ID" in `en` (NIK is issued to any resident, so "citizen ID" is wrong).
- **Locale is a per-device preference** (`kos.locale` in `localStorage`, like the theme), not workspace data: no migration, and the prerendered HTML ships in the fallback language (`en`). With no stored choice the app reads the device languages and opens in `id` or `en`, falling back to `en`.

## Runtime/Tooling Preferences
- **Runtime**: Node (LTS) + npm; SvelteKit via Vite.
- **Package manager**: npm.
- **DB**: PostgreSQL (Supabase).
- **Tooling**: Supabase CLI for migrations; GitHub Actions for CI/deploy; shadcn-svelte (Tailwind) for UI; oxlint/oxvelte/oxfmt (Rust) for lint/format.

## Testing & QA
- **Which level owns a test is not a preference**: read the test conventions guide before adding one. A rule that can be decided without rendering goes to the unit level, one that needs Postgres to the integration level, and only browser wiring belongs in e2e. Each e2e spec takes its own tenant and addresses test ids only where no role or label exists.
- Catalog parity and device-language detection have their own unit tests; do not re-prove them in a browser.
- On implementation: test the end-to-end flow check-in → bill → pay → check-out, and verify RLS blocks cross-tenant access (two accounts, two tenants).
- Static verification: TypeScript (`svelte-check`) + lint after every change.
