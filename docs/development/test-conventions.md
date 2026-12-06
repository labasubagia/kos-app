# Test conventions

Which level a test belongs to, and what each level may not do. Part of this page
is enforced by `tests/unit/test-conventions.test.ts` — a rule marked ⚙ is checked
in `npm test`, and the four allowlists those checks carry may only shrink (see the
last section).

The goal is not tidiness. A rule asserted at the lowest level that can decide it
is faster, fails with a better message, and survives a refactor of the UI; a rule
asserted only in the browser is a rule nobody will notice until it breaks a
deploy.

## The three levels

| Level | Location | Runs against | May touch | Must not | Example |
|---|---|---|---|---|---|
| **Unit** | `tests/unit/**` | nothing | pure functions in `src/lib/logic/**`, `src/lib/list-*.ts`, catalogs, formatters | Postgres, a browser, imports from `$lib/data/**` or `src/routes/**` | `list-page.test.ts` — paging state machine |
| **Integration** | `tests/integration/**` | local Supabase (SQL + RPC, no browser) | tables, views, constraints, RLS, RPCs | a browser, `@playwright/test` | `rls-isolation.test.ts` — cross-tenant reads |
| **E2E** | `e2e/**` | the app (CI serves the prerendered `build/`, a local run uses `vite dev`) + local Supabase, in Chromium | everything a visitor can do: hydration, dialogs, navigation, `localStorage`, ARIA | mocks of our own backend, sleeps, geometry | `stale-response.spec.ts` — the last-request-wins wiring |

Two extra kinds of unit test are deliberately unusual: `e2e-image-pin.test.ts` and
`test-conventions.test.ts` read repository files instead of importing modules.
They live in `tests/unit/` because they need no stack and must fail in the
fastest job — they are the mechanism that keeps this page true.

## Deciding the level

Ask in this order; the first "yes" wins.

1. **Can it be decided without rendering anything?** → unit. Money arithmetic,
   date/period formatting, FIFO ordering, page clamping, catalog parity.
2. **Does it need Postgres to be true?** → integration. An invariant the database
   enforces, a view's columns, a `due_stage` classification, RLS.
3. **Does it need a browser to be true?** → e2e. Hydration, a dialog's wiring, a
   redirect, `localStorage` persistence, `aria-current`, the RPC an action calls.

When a rule spans two levels, **split it**: assert the rule itself at the lowest
level that can decide it, and keep exactly one wiring assertion at the highest.
`stale-response.spec.ts` is the reference implementation — the guard is pinned in
`list-page.test.ts` with deferred promises, and the spec keeps only "the page
really calls `load()` per fetch and hands it the newest response".

A duplicated assertion is deleted, not kept for comfort. When an e2e test restates
arithmetic an integration test already proves, the e2e copy does not add coverage —
it adds two minutes of flake surface.

## Unit rules

- No network, no database, no browser, no fake timers unless the subject is time.
- No import of `$lib/data/**` or `src/routes/**`: if a function under test needs a
  Supabase client, the test belongs in `tests/integration/`.
- A test that scans source files must state the invariant it protects in a comment
  at the top, because the failure message alone reads like a style complaint.

## Integration rules ⚙

- Never `import` from `@playwright/test`.
- Every fixture is inserted through PostgREST or SQL; nothing depends on a UI flow.
- Clean up what you insert, or scope it to a tenant the file created, so two files
  can run in parallel.
- Assert the database, not the client: a row that a UI would read is what the next
  level assumes.

## E2E rules

### Data

1. **One tenant per test, never shared.** Use the `own` fixture from
   `e2e/support/fixtures.ts`; it creates the account and workspace and disposes of
   it afterwards. A test that reads `from("memberships")` is reaching around it. ⚙
2. **Seed what the test is not asserting.** `seedRoom`, `seedRenter`, `seedFixtures`
   insert through PostgREST (~0.1 s). The form path is kept for the CRUD journeys
   and for the dialog under test. Review-only: which rows a test may seed is a
   judgement call, so no test can check it.
3. **Every row a test creates carries a unique name** from `uniqueName()`; a fixed
   name collides with a retry or with a parallel worker.
4. **Dates come from `tests/support/dates.ts`** (`isoDate`, `isoPeriod`, `monthDate`,
   `shiftPeriod`) or from `business_today()`. `new Date().toISOString().slice(0, 10)`
   names the UTC day and fails on a developer's morning run.
5. **A guest spec must be declared as one.** `signup.spec.ts` deliberately brings no
   session; it is the only spec allowed to import `test` from `@playwright/test`
   directly. ⚙

### Locators

Tiered on purpose — the cheaper selector is also the accessibility assertion.

1. **`getByRole` / `getByLabel` / `getByText`** first, for anything a person can
   name: buttons, headings, tabs, options, fields.
2. **`data-testid`** only where no stable role or name exists: tables
   (`[data-testid=bills-table]`), dialog slots (`[data-slot=contract-info-card]`),
   numeric outputs (`[data-testid=cashflow-balance]`), state attributes
   (`data-bar-state`). Review-only: that a `data-testid` was the right choice here
   is a judgement call.
3. **Never**: a CSS class, `nth-child`, XPath outside `e2e/support/harness.ts`, or
   a success toast as proof a write happened — the toast auto-dismisses and its
   copy changes. Wait for the RPC response or the durable row instead.
4. A bare element selector (`tbody tr`) is tolerated for table structure, where no
   role distinguishes one row's content from another's — but never combined with a
   class or an index.
5. Every `data-testid` a spec references must exist in `src/`. A dead test id is a
   test that will fail for the wrong reason after a rename. The id is also required
   to be a literal: an interpolated `data-testid={…}` cannot be checked and looks
   covered when it is not. ⚙

### Waiting

- Wait for a **consequence**: `page.waitForResponse(.../rpc/...)`, `toHaveCount`,
  `toHaveURL`, `toHaveAttribute`, or a poll on the database.
- **Never** `page.waitForTimeout`. A sleep that "usually works" is the flake you
  cannot reproduce. ⚙
- No manual retry loop around a click. If an action needs five attempts, the page
  is not ready — fix the readiness signal (see `waitForHydratedForm`).

### Forbidden in `e2e/**`

| Pattern | Why | Where it lives instead |
|---|---|---|
| `page.waitForTimeout` | sleeps race the app | `waitForResponse`, polled `expect` ⚙ |
| `page.route` on `**/rest/v1/**` or `**/rpc/**` | mocks the backend the suite exists to trust | integration, or seed a real row ⚙ |
| `getBoundingClientRect` / `boundingBox` arithmetic | geometry is a visual concern and the flakiest assertion there is | a visual test, or a unit test of the layout function ⚙ |
| `test.only` | shrinks CI to one test and still goes green | `forbidOnly` in CI already, `test.skip` with a reason if truly blocked ⚙ |
| state left for the next test | order dependence; `--retries` then runs against its own leftovers | the per-test tenant |

## Allowlists may only shrink ⚙

`test-conventions.test.ts` carries four allowlists for debt that predates this
page. Each entry needs a reason on the line above it.

The list is **exact, not maximum**: the test fails both when a new file starts
violating a rule and when an entry no longer violates it. Paying the debt is a
one-line delete, and forgetting to delete it fails too — so the list can never
grow by accident and can never quietly outlive the code it excuses.

Entries are keyed by file name, which holds only while `e2e/` stays flat; the test
fails if two files would share a key. What each rule scans is also fixed, so a
helper cannot hide a violation: sleeps, geometry and backend stubs are checked
across all of `e2e/**`, while the fixture, tenant and locator rules are checked on
`*.spec.ts` (`e2e/support/global-setup.ts` resolves tenants on purpose — it has no
per-test fixture to borrow).

## Current debt

- `e2e/timeline.spec.ts`, `e2e/finance.spec.ts` — geometry assertions
  (`boundingBox`) that belong to a visual test.
- `e2e/finance.spec.ts` — stubs `monthly_cashflow` for an empty state a fresh
  per-test tenant already provides; and holds `page.clock` for a rule
  `tests/integration/daily-cashflow.test.ts` already proves.
- `e2e/finance.spec.ts`, `e2e/dashboard-period.spec.ts`,
  `e2e/dashboard-cashflow.spec.ts`, `e2e/renters-arrears.spec.ts` — resolve the
  tenant through `memberships` instead of `own.tenantId` / `ownedTenantId()`.
- `e2e/signup.spec.ts` — imports `test` from `@playwright/test` because it is the
  one spec that must start signed out.
- `e2e/support/helpers.ts` — `uiLogin` retries the whole sign-in five times and
  `generateBills` clicks up to three times. The rule above says not to; these two
  answer a pre-hydration click that a readiness wait should remove. Review-level
  debt: no check can tell a retry here from a legitimate poll.

## Running

```bash
npm test                 # unit + integration (integration skips without a stack)
npm run e2e:up           # local stack for the browser suite
npm run dev:e2e          # app on :5173 with live reload
npm run e2e:here -- e2e/bills.spec.ts   # targeted spec, the inner loop
```

The full Playwright suite runs in CI on every push, on `main`, on the merge queue
and nightly — details in `docs/06-deployment.md`. Do not run the full suite as an
inner loop; run the spec you touched.
