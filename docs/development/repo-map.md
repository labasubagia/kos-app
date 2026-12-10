# Repository map

This page gives the purpose of each folder and the rule for each folder.
Read this page before you add, move or delete a file.

## Where a file goes

Use this list to find the home of a new file. Read the first line that matches.

1. A rule with no rendering and no database call goes in `src/lib/logic/`.
2. A Supabase call goes in `src/lib/data/<domain>.ts`. Do not call Supabase in a component.
3. A shared list shell or a shared row action goes in `src/lib/components/app/`.
4. A component for one feature goes in `src/lib/components/`.
5. A user-visible text goes in the `src/lib/i18n` catalogs. Do not put it in a component.
6. A schema change goes in `supabase/migrations/`.
7. A test goes in the level that the test conventions page gives.

## Which page owns which fact

Read this table before you change a fact. Update the owner page in the same PR.
When two pages give the same fact, the second copy drifts. Point to the owner page.

| Fact | Owner |
| --- | --- |
| the product scope and the roadmap | `docs/01-prd.md`, `docs/05-roadmap.md` |
| a business rule: late fee, arrears, FIFO payment | `docs/02-business-rules.md` |
| a table, a column, an enum, the RLS policy | `docs/03-data-model.md` |
| the stack and the reason for each choice | `docs/04-tech-stack.md` |
| the CI trigger, the e2e gate, the secrets, the release, the migration apply | `docs/06-deployment.md` |
| the purpose of a folder and the row of this table | `docs/development/repo-map.md` |
| a rule for app code | `docs/development/code-conventions.md` |
| an issue, a PR, a branch, the review rounds, a merge, the docs check | `docs/development/git-workflow.md` |
| the test level and the e2e rule | `docs/development/test-conventions.md` |
| the STE100 rule | `docs/development/docs-style.md` |
| setup and the commands of the app | `README.md` |
| the local stack and the e2e suite: the projects, the ports, the image, the containers, the gateway, the seed, the fixtures | `docs/development/e2e-stack.md` |
| the demo dataset for a manual check: the accounts, the cases, the reset | `docs/development/demo-data.md` |

## The tree

| Path | Purpose | Rule |
| --- | --- | --- |
| `src/routes/` | SvelteKit routes: the `(app)` pages, login, signup and create-tenant | a page composes the shared shells. It does not write a shell again. |
| `src/lib/data/` | one module for each domain | the only place with a Supabase call |
| `src/lib/db.ts` | the data barrel | pages import `$lib/db`. A page does not import a data module directly. |
| `src/lib/logic/` | pure functions for money, dates, periods, bill layout, timeline layout and chart axis | no database, no browser, no component |
| `src/lib/components/ui/` | the shadcn-svelte primitives | generated code. Do not edit by hand. Generate it again with the shadcn-svelte CLI. The table family is the one patched exception; `tests/unit/ui-overrides.test.ts` pins it. |
| `src/lib/components/app/` | the project list shells: filter bar, list card, entity dialog, menu, pagination, record detail, row actions and the row-action skeleton | one home for each shell. A page uses the shell and does not copy it. |
| `src/lib/components/` | a component for one feature | no data call and no user-visible text |
| `src/lib/i18n/` | the translation layer: `en.ts` catalog, `id.ts` catalog, `detect.ts`, `locales.ts` | one source catalog. The other catalog is typed against it. |
| `src/lib/stores/` | the small stores | keep a store small. Use a prop or an event first. |
| `supabase/migrations/` | the SQL migrations: the source of truth for the schema | review each migration before the merge |
| `supabase/checks/` | the RLS and guard audit query | run it as the service role. The reviewed inventory is migration `20260101000027`. |
| `tests/unit/` | the vitest unit tests | no database, no browser |
| `tests/integration/` | the vitest tests against the local Postgres | no browser |
| `e2e/` | the Playwright suites | a real browser and a real stack. No backend mock. |
| `scripts/` | the CI, stack and reset helpers | a script must run with `sh` or `node` |
| `docs/` | the design decisions: PRD, business rules, data model, tech stack, roadmap and deployment | the current source of truth |
| `docs/development/` | the contributor guides | read the page that the `AGENTS.md` index names |

## Generated and ignored files

Do not commit these files. The repository ignores them on purpose.

| Path | Reason |
| --- | --- |
| `src/lib/data/schema.ts` | generated from the database types |
| `build/`, `test-results/`, `playwright-report/` | build and test output |
| `docs/ux-flow/`, `docs/ux-paths/`, `docs/screenshots/` | skill output. It describes one commit. Make it again with the skill. |

## Data flow

The UI calls the Supabase JavaScript SDK. The SDK calls the API and the RLS policies. Postgres stores the data.
There is no REST API of our own.
A heavy rule lives in Postgres (a constraint or an RLS policy) or in an Edge Function (bill generation).
The tenant rule and the policy expression live in `docs/03-data-model.md`. Do not write them again here.
