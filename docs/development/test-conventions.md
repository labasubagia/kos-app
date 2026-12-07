# Test conventions

This page gives the level of a test, and what each level must not do.

Almost all of this page is a **review** rule. That is deliberate.
One rule has a test (`⚙`): each test id that the suite addresses must still be rendered by `src/`. A machine can check that, and a reviewer cannot.
The other rules are not mechanised here: no sleeps, no backend stubs, no geometry, and a tenant for each test.
A text scan for those rules fails in practice. One helper (`wait()` wrapping `waitForTimeout`) bypasses the scan. The scan also goes quietly wrong when a file moves, and it needs an allowlist that then needs its own maintenance.
A brittle enforcement is worse than a clear rule, so review argues those rules.

The goal is not tidiness. A rule asserted at the lowest level that can decide it is faster, and it fails with a better message. It also survives a refactor of the UI.
A rule asserted only in the browser is a rule that nobody notices until it breaks a deploy.

## The three levels

| Level | Location | Runs against | May touch | Must not | Example |
|---|---|---|---|---|---|
| **Unit** | `tests/unit/**` | nothing | pure modules under `src/lib/` — logic helpers, list state, nav data, catalogs, formatters | Postgres, a browser, imports from `$lib/data/**` or `src/routes/**` | `list-page.test.ts` — paging state machine |
| **Integration** | `tests/integration/**` | local Supabase (SQL + RPC, no browser) | tables, views, constraints, RLS, RPCs | a browser, `@playwright/test` | `rls-isolation.test.ts` — cross-tenant reads |
| **E2E** | `e2e/**` | the app (CI serves the prerendered `build/`, a local run uses `vite dev`) + local Supabase, in Chromium | everything a visitor can do: hydration, dialogs, navigation, `localStorage`, ARIA | mocks of our own backend, sleeps, geometry | `stale-response.spec.ts` — the last-request-wins wiring |

Two kinds of unit test are deliberately unusual: `e2e-image-pin.test.ts` and `test-conventions.test.ts` read repository files instead of importing modules.
They live in `tests/unit/` because they need no stack, and they must fail in the fastest job. They are the mechanism that keeps this page true.

## Deciding the level

Ask these questions in order. The first "yes" wins.

1. **Can it be decided without rendering anything?** Then use a unit test. Examples: money arithmetic, date and period formatting, FIFO ordering, page clamping, catalog parity.
2. **Does it need Postgres to be true?** Then use an integration test. Examples: an invariant that the database enforces, the columns of a view, a `due_stage` classification, RLS.
3. **Does it need a browser to be true?** Then use an e2e test. Examples: hydration, the wiring of a dialog, a redirect, `localStorage` persistence, `aria-current`, the RPC that an action calls.

A rule can span two levels. Then **split it**: assert the rule itself at the lowest level that can decide it, and keep exactly one wiring assertion at the highest.
`stale-response.spec.ts` is the reference. The guard is pinned in `list-page.test.ts` with deferred promises, and the spec keeps only one statement: the page really calls `load()` for each fetch and hands it the newest response.

Delete a duplicated assertion. Do not keep it for comfort.
When an e2e test restates arithmetic that an integration test already proves, the e2e copy adds no coverage. It adds flake surface and no coverage.

## Unit rules

- Use no network, no database, no browser and no fake timer. Fake timers are allowed only when the subject is time.
- Do not import `$lib/data/**` or `src/routes/**`. If a function under test needs a Supabase client, the test belongs in `tests/integration/`.
- A test that scans source files must state the invariant in a comment at the top. Without it, the failure message alone reads like a style complaint.

## Integration rules

- Never `import` from `@playwright/test`.
- Insert each fixture through PostgREST or SQL. Nothing depends on a UI flow.
- Clean up what you insert, or scope it to a tenant that the file created. Two files can then run in parallel.
- Assert the database, not the client. The next level assumes the row that a UI would read.

## E2E rules

### Data

1. **One tenant for each test. Never share it.** Use the `own` fixture from `e2e/support/fixtures.ts`. It creates the account and the workspace, and it disposes of them afterwards. A test that reads `from("memberships")` is reaching around the fixture.
2. **Seed what the test does not assert.** `seedRoom`, `seedRenter` and `seedFixtures` insert through PostgREST, which is fast. Keep the form path for the CRUD journeys and for the dialog under test.
   Which rows a test may seed is a judgement call, so no test can check it. This rule is for the reviewer.
3. **Each row that a test creates carries a unique name** from `uniqueName()`. A fixed name collides with a retry or with a parallel worker.
4. **Take a date from `tests/support/dates.ts`** (`isoDate`, `isoPeriod`, `monthDate`, `shiftPeriod`) or from `business_today()`. `new Date().toISOString().slice(0, 10)` names the UTC day, and it fails on a developer's morning run.
5. **A guest spec must say so.** `signup.spec.ts` deliberately brings no session. It is the only spec that may import `test` from `@playwright/test` directly.

### Locators

The list is tiered on purpose: the cheaper selector is also the accessibility assertion.

1. **Use `getByRole` / `getByLabel` / `getByText` first**, for anything that a person can name: buttons, headings, tabs, options, fields.
2. **Use `data-testid` only where no stable role or name exists**: tables (`[data-testid=bills-table]`), dialog slots (`[data-slot=contract-info-card]`), numeric outputs (`[data-testid=cashflow-balance]`), state attributes (`data-bar-state`).
   Whether a `data-testid` was the right choice here is a judgement call. This rule is for the reviewer.
3. **Never use** a CSS class, `nth-child`, XPath, or a success toast as proof that a write happened. The toast auto-dismisses, and its copy changes. Wait for the RPC response or for the durable row.
4. A bare element selector (`tbody tr`) is tolerated for table structure, where no role tells one row's content from another's. Never combine it with a class or an index.
5. Each `data-testid` that a spec references must exist in `src/`. A dead test id is a test that fails for the wrong reason after a rename. The id must also be a literal: a test cannot check an interpolated `data-testid={…}`, and that id looks covered when it is not. ⚙
6. Each `<Label>` carries `for=` and points at its control's id, in a dialog and in a page filter alike. A label without `for=` is not announced with its control, and a click does not focus the control.
   `tests/unit/test-conventions.test.ts` fails on a label without `for=`.
   In a dialog, `fillByLabel`/`selectOption` resolve the field through that label. The failure text is `dialog field "…" has a label without a for= id`.
   The old fallback searched the nearest `div` for something clickable. It found a control and asserted against it, while the field had no accessible name at all. ⚙

### Waiting

- Wait for a **consequence**: `page.waitForResponse(.../rpc/...)`, `toHaveCount`, `toHaveURL`, `toHaveAttribute`, or a poll on the database.
- **Never** use `page.waitForTimeout`. A sleep that "usually works" is the flake that you cannot reproduce.
- Do not write a manual retry loop around a click. If an action needs five attempts, the page is not ready. Fix the readiness signal (see `waitForHydratedForm`).

### Forbidden in `e2e/**`

| Pattern | Why | Where it lives instead |
|---|---|---|
| `page.waitForTimeout` | sleeps race the app | `waitForResponse`, polled `expect` |
| `page.route` on `**/rest/v1/**` or `**/rpc/**` | mocks the backend the suite exists to trust | integration, or seed a real row |
| `getBoundingClientRect` / `boundingBox` arithmetic | geometry is a visual concern and the flakiest assertion there is | a visual test, or a unit test of the layout function |
| `test.only` | shrinks CI to one test and still goes green | `forbidOnly` in CI already, `test.skip` with a reason if truly blocked |
| state left for the next test | order dependence; `--retries` then runs against its own leftovers | the per-test tenant |

## Known exceptions

There is no open test debt. What remains is by decision, and each line gives the reason, so a reader does not "fix" it back.

- `e2e/signup.spec.ts` imports `test` from `@playwright/test`. It is the one spec that must start signed out.
- **No assertion measures an element.** The two `boundingBox` comparisons are gone: the left edge of `timeline`'s column against its lane, and the control heights of `finance`.
  A pixel comparison is the flakiest thing that a browser test can hold, and it duplicated nothing that a unit test could not do.
  When a layout regression matters, add a visual test with a baseline pinned to the Playwright image. Do not bring back pixel arithmetic.
  The one `boundingBox` left in `finance.spec.ts` is not an assertion. It aims the mouse at the chart to trigger a tooltip.
- **`setPageSize` clicks a size option once.** A table that is already at the target size is skipped. The list is re-scanned only because the second footer of the bills page appears late, never to redo a click.
  If a background list refetch closes the popover under the cursor, the spec fails and names the defect.
- **A denial test asserts that an error came back, not which error.** `expect(error, "B writing into tenant A must be rejected").not.toBeNull()` is the shape that `tests/integration/` uses.
  The PostgREST text differs between an RLS refusal (`new row violates row-level security policy`), a missing grant, and an RPC's own `raise exception`. Pinning the string couples the suite to a server message.
  A transport failure cannot pass in its place: each of these tests has already run successful queries against the same client in the same test.
  If you want a stronger check, assert the **code** (`42501`, `P0001`) and not the prose.

## Running

```bash
npm test                 # unit + integration (integration skips without a stack)
npm run e2e:up           # local stack for the browser suite
npm run dev:e2e          # app on :5173 with live reload
npm run e2e:here -- e2e/bills.spec.ts   # targeted spec, the inner loop
npm run e2e:slow         # rank tests by seconds from the last results.json
```

The full Playwright suite runs in CI on each push, on `main`, on the merge queue and nightly. The details are in `docs/06-deployment.md`.
Do not run the full suite as an inner loop. Run the spec that you touched.
`npm run e2e:slow` ranks tests by seconds from `test-results/results.json`. A local run writes that file too, because the JSON reporter is not CI-only. Each CI run carries it as `results.json` inside the `flake-report` artifact, and a green run counts as well.
Rank before you trim a spec by guesswork.
