# Repository Guidelines

## Project Overview
SaaS multi-tenant web app for boarding-house management (rooms, tenants, contracts, monthly bills, payments). Each owner (tenant) gets an isolated data area and can add admins (e.g., spouse/children). **Status: implemented** — locations/buildings/rooms, renters, contracts (check-in/out, extend), bills (due-date driven, late fees, arrears), payments (FIFO or per-period), expenses, dashboard, finance, members and settings are live, with vitest DB flows and Playwright e2e suites in CI. **Language: the entire development process is in English** — docs, issues, PRs, commits, code, comments, and discussions. The UI itself is localized (`svelte-i18n`, `en` source catalog + Bahasa Indonesia): a visitor opens in their device language (Indonesian if the device asks for it, English otherwise) and can switch in Settings.

## Architecture & Data Flow
- **Frontend**: SvelteKit + `adapter-static` → static artifacts on GitHub Pages (prod, live). Netlify hosts the staging site and PR previews only while its site is connected — currently disabled, its free plan is exhausted. No app server.
- **Backend/data**: Supabase (Postgres + Auth + RLS + Edge Functions). All data integrity is enforced in Postgres.
- **Component UI**: shadcn-svelte (bits-ui + Tailwind CSS), dependency `@tailwindcss/vite`.
- **Data flow**: UI → Supabase SDK (JS) → API/RLS → Postgres. No custom REST API; heavy logic lives in DB (constraints + RLS) or Edge Functions (bill generation).
- **Multi-tenant**: `tenants` ↔ `memberships` (role `owner`/`admin`); business tables carry `tenant_id`; RLS `tenant_id IN (SELECT tenant_id FROM memberships WHERE user_id = auth.uid())`.

## Key Directories
- `docs/` — design decisions (current source of truth):
  - `01-prd.md` — scope, personas, P0/P1/P2
  - `02-business-rules.md` — invariants, room status, FIFO, deposit
  - `03-data-model.md` — Postgres schema, RLS, partial unique index
  - `04-tech-stack.md` — free stack
  - `05-roadmap.md` — implementation phases
  - `06-deployment.md` — staging/prod env
- `docs/development/test-conventions.md` — which test level owns what (unit / integration / e2e), the locator and data rules, and the allowlists; the rules marked ⚙ are enforced by `tests/unit/test-conventions.test.ts`.
- `docs/ux-flow/`, `docs/ux-paths/`, `docs/screenshots/` — regenerable review artifacts (skill output). Gitignored on purpose: they describe a past commit, so regenerate them with the skill instead of committing them.
- `src/routes/` — SvelteKit routes (`(app)` pages, login/signup/create-tenant).
- `src/lib/data/` — data access, one module per domain; `src/lib/db.ts` is the barrel pages import.
- `src/lib/components/ui/` — generated shadcn-svelte primitives only; `src/lib/components/app/` — project-owned components (list shells: filter bar, list card, entity dialog, menus, pagination, record detail, row actions); `src/lib/components/` — single-purpose feature components (date picker, month filter, contract card, renter detail).
- **Table row actions come only from `src/lib/components/app/row-actions.svelte`** — icon-only buttons with a hover tooltip, one `gap-1`, one `size="icon-sm"`, and `tone="destructive"` for delete. The actions `<th>` takes `actionsColumnClass(count)` (add `"compact"` for the dense bills table) and the loading row takes `RowActionsSkeleton` with the same count, so a new column never re-invents its padding, width or colour.
- `src/lib/i18n/` — the translation layer: `index.ts` (init, stored locale, `Intl` tags), `locales.ts` (the locale list), `detect.ts` (device-language detection), `en.ts` (source catalog, every key), `id.ts` (Bahasa Indonesia, typed against `en`). Components read `$t("key")` / `$locale` from `svelte-i18n`.
- `src/lib/list-page.svelte.ts` — shared paged-list state (race guard + page clamp).
- `supabase/migrations/` — SQL migrations (schema source of truth); `supabase/checks/rls-audit.sql`; `supabase/seed-demo.mjs` — local/staging demo data only.
- `tests/` — vitest unit + DB-flow tests; `e2e/` — Playwright suites; `scripts/` — CI and reset helpers.

## Development Commands
```bash
# scaffold SvelteKit (sv CLI, successor to create-svelte)
npx sv create . --template minimal --types ts --no-add-ons
# Tailwind + shadcn-svelte
npx shadcn-svelte@latest init --preset vega --base-color neutral --css src/app.css
# lint/format (Rust): oxlint + oxvelte (.svelte) + oxfmt
npm run lint && npm run format
# git hooks: husky runs lint-staged on staged files (oxlint/oxvelte/oxfmt)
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
- **Issue template**: issue bodies MUST follow the issue template — `.github/ISSUE_TEMPLATE/` (`bug_report.yml`, `feature_request.yml`, `chore.yml`) — and include the required `###` sections matching the label. The label drives which template applies: `bug` → `### Description`, `### Steps to Reproduce`, `### Expected Behavior`, `### Actual Behavior`; `enhancement` → `### Goal`, `### Acceptance Criteria`, `### Scope & Non-Goals`; `chore` → `### Context`, `### Task Breakdown`. `.github/workflows/issue-validation.yml` enforces this; an issue missing its sections fails validation, so fill them before opening the issue.
- **Branching**: `feat/<desc>` / `fix/<desc>` off `main`; PR required. The PR body MUST include the closing keyword `fixes #<id>` (or `closes #<id>`) for its issue so GitHub auto-closes it on merge; otherwise the issue stays open after merge.
- **PR body**: must follow `.github/PULL_REQUEST_TEMPLATE.md` — the `## Description`, `## Type of change`, `## Changes`, `## Testing`, `## Checklist`, and `## Database / Migrations` headings are required. `.github/workflows/pr-validation.yml` fails the PR when one is missing; a body that only says `Closes #<id>` and a summary fails.
- **PR** → CI (`svelte-check`, lint, build, and `e2e.yml`), plus a Netlify deploy preview whenever that site is connected (currently disabled). After opening a PR, check and monitor its CI runs until all jobs pass (Actions tab / PR check list); never merge or mark done with red CI. With no preview, verify UI work against the local stack (`npm run e2e:up` + `npm run dev:e2e`), never against staging or prod data.
- **The secret gate is `check (24)`.** It runs `scripts/scan-secrets.sh` with a pinned gitleaks binary (version and checksum): the PR range on `pull_request`, `origin/main..HEAD` on `merge_group`, full history on `main` and on manual runs. There is no scheduled scan: `check (24)` is the gate, and the `schedule`-gated copy that used to sit in `e2e.yml` only added a permanent `skipping` row to every PR's checks. An empty range fails instead of passing silently. `.gitleaks.toml` allowlists only the published Supabase local demo pair by its `supabase-demo` issuer fragment and `*.env.local`; a real token in those same files still fails. GitGuardian's summary is corroboration, not the gate.
- **GitGuardian — read the summary, not the icon.** The app reports `success`, `neutral` or `failure`; a `neutral` (rendered "skipping") conclusion **still satisfies** the required check, so it does not block a merge. It means "nothing scannable in the diff" — or, as with #213, that findings were classified below the fail threshold while the summary read "8 secrets uncovered". Open the check and read the `output.summary` on every PR; a `neutral` with findings is a failure that the gate let through. Keep secrets out of the diff rather than allowlisting them. The one exception is the local stack's published Supabase demo pair, which `compose.yaml` and `tests/support/local-env.ts` must carry for `npm run e2e:up` to need no env file; those lines carry `# ggignore` **with a comment saying why**, so a clean report is still the signal — an unreviewed `# ggignore` is not.
- **E2E gate — always the full suite in CI; targeted specs locally** (`e2e.yml`, details in `docs/06-deployment.md`):
  - **The whole suite (~2 min on 4 workers)** runs on every push to a non-draft PR, on every push to `main`, on `ready_for_review`, on `merge_group`, on the **nightly** `18:00 UTC`, and on `workflow_dispatch`. There is no smoke subset: the tests are ~2 min of a ~3.5 min job and the stack is the rest, so a grep split hid coverage without buying time. Drafts run nothing; a **docs-only PR starts the workflow and skips the suite** — the skipped job still reports `success`, which is what the required check needs. Do not put `paths-ignore` back on the `pull_request` trigger: a workflow filtered out by path leaves its checks pending forever and blocks the PR (#262).
  - **The only run label is `e2e-debug`** — it re-runs the suite with every Playwright API call logged, which is how a hanging test is pinpointed. Any other label change does not start a run.
  - **Merge queue**: `e2e` is a required check, so `ci.yml` and `pr-validation.yml` carry the `merge_group` trigger too; a required check that stays silent on a queue ref blocks every merge. Do not "clean up" those triggers (and why the PR-body validator returns success without a `pull_request` payload).
  - **Flake**: every CI run uploads the `flake-report` artifact (`test-results/flaky.json`, plus `test-results/results.json` for `npm run e2e:slow`). A red→green retry exits the run green, so the artifact is the only signal. Do not re-run to get green; if it lists a flaky test, open an issue with the artifact. The nightly fails on a non-empty list.
  - **Cheap fixtures**: insert rows a spec is not asserting the creation of through PostgREST (`seedRoom`, `seedRenter`, `seedFixtures` in `e2e/support/helpers.ts`). One UI-created location → building → room → renter is ~18 s; the same rows through the API are ~0.4 s. Keep the form path only in the CRUD journeys (`locations`, `renter-room`, `bulk-rooms`) and for the check-in dialog itself.
  - **Local**: iterate with targeted specs, not the full suite — the full suite is CI's gate, not the inner loop. Keep the e2e stack up (`npm run e2e:up`) and the app in dev mode with live reload (`npm run dev:e2e` — host `vite dev` on 5173 pointed at the stack, the app container's preview build is not involved), then run just the spec you are working on: `npm run e2e:here -- e2e/timeline.spec.ts`. The whole suite still runs in CI on every push, so a green targeted run + green CI is the normal loop; `npm run test:e2e` (full, host) and `npm run e2e:test -- npx playwright test e2e/<spec>.spec.ts` (targeted, in-container) remain available. `npm run e2e:flaky` reads the last JSON report.
- **Issue ↔ PR gap review (mandatory before merge)**: explicitly compare the PR against its issue before merging — read every `### Acceptance Criteria` item and the `### Scope & Non-Goals` section, then state for each whether the PR implements it, tests it, or deliberately departs from it. Also confirm the PR body references the issue with `fixes #<id>` and matches `.github/PULL_REQUEST_TEMPLATE.md`. A requirement that is unimplemented, silently dropped, or contradicted by the diff is a gap: fix it, or surface it in the PR and update the issue, before merging — never after. Report the gap list in the merge summary (implemented / deferred / not applicable) so an unchecked or reworded criterion is never passed off as done.
- **Acceptance criteria**: before merging, tick every acceptance-criteria checkbox in the issue body. GitHub does not tick them when a PR closes the issue, so do it by hand (`gh api -X PATCH repos/<owner>/<repo>/issues/<id> -F body=@body.md`, since `gh issue edit` trips on the deprecated Projects-classic query) and only tick what CI or a manual check actually verified.

- **Status tracking**: GitHub Projects (3-column board) — *Todo / In Progress / Done*. Assign the issue, drag columns.
- **Prod release** (SemVer `v<major>.<minor>.<patch>`, e.g. `v1.0.0`): merging to `main` auto-deploys via `.github/workflows/deploy.yml` → GitHub Pages; create the tag to mark the release.
- Supabase migrations handled per PR (`supabase db diff`); review before merge.
- **Merge policy**: never merge a PR without explicit user approval. Propose the PR, then wait for the user to approve before merging.

## Code Conventions & Common Patterns
- **Naming**: kebab-case tables/emails, lowercase enum types (`kosong`, `owner`).
- **Error handling**: guardrails client-side; final integrity in DB (RLS + constraints). No empty try/catch.
- **Async**: SvelteKit `load` functions + `supabase` client; `await` all queries.
- **State management**: props/events + small stores; avoid complex stores (YAGNI).
- **Tenant context**: inject `tenant_id` from user session (via `memberships`); never hardcode.
- **Format & language**: English for every development artifact — code, identifiers, comments, commits, issues, PRs, docs, discussions. User-facing text comes from the catalogs (`IDR`, `Y-m-d` stay as data).
- **i18n**: no user-visible string literal in `src/routes/**` or `src/lib/components/**` (outside `components/ui/`). Add a key to `src/lib/i18n/en.ts`, translate it in `id.ts` (the type makes a missed key a `svelte-check` error), then use `$t("key")`. `tests/unit/i18n.test.ts` fails on an unknown `$t` key, an empty message, an untranslated key or a dropped `{placeholder}`. Month and day names come from the locale-aware helpers in `src/lib/logic/bills.ts` / `timeline.ts` (`periodLabel(p, $locale, $t("common.allMonths"))`), never from a hardcoded array. Domain acronyms stay Indonesian where they name the thing readers know — `NIK` in `id`, "National ID" in `en` (NIK is issued to any resident, so "citizen ID" is wrong).
- **Locale is a per-device preference** (`kos.locale` in `localStorage`, like the theme), not workspace data: no migration, and the prerendered HTML ships in the fallback language (`en`). With no stored choice the app reads `navigator.languages` and opens in `id` or `en`, falling back to `en`.

## Important Files
- `docs/03-data-model.md` — authoritative schema (tenants, memberships, kamar, penyewa, kontrak, tagihan, pembayaran).
- `docs/02-business-rules.md` — invariants: 1 active contract/room; monthly bill; FIFO payment; deposit.
- `docs/06-deployment.md` — env wiring (staging Supabase active, prod live on GitHub Pages, Netlify previews currently disabled).

## Runtime/Tooling Preferences
- **Runtime**: Node (LTS) + npm; SvelteKit via Vite.
- **Package manager**: npm.
- **DB**: PostgreSQL (Supabase).
- **Tooling**: Supabase CLI for migrations; GitHub Actions for CI/deploy; shadcn-svelte (Tailwind) for UI; oxlint/oxvelte/oxfmt (Rust) for lint/format.

## Testing & QA
- **Which level owns a test is not a preference**: read `docs/development/test-conventions.md` before adding one. A rule that can be decided without rendering goes to `tests/unit/`, one that needs Postgres to `tests/integration/`, and only browser wiring belongs in `e2e/`. Each e2e spec takes its own tenant from the `own` fixture and addresses `data-testid` only where no role or label exists.
- Unit tests include `tests/unit/i18n.test.ts` (catalog parity, unknown `$t` keys, ICU placeholders) and `tests/unit/locale-detect.test.ts` (device-language matching and the English fallback).
- On implementation: test the end-to-end flow check-in → bill → pay → check-out (see roadmap Phase 5); verify RLS blocks cross-tenant access (test with 2 different-tenant accounts).
- Static verification: TypeScript (`svelte-check`) + lint after every change.
