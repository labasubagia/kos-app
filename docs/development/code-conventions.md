# Code conventions

This page gives the rules for app code.
Read this page before you write or change a file in `src/`.

## Naming

| Item | Rule | Example |
| --- | --- | --- |
| file | kebab-case | `record-detail.svelte`, `list-page.svelte.ts` |
| Svelte component | kebab-case, one word group | `row-actions.svelte` |
| TypeScript value and function | camelCase | `formatIDR`, `tenantId` |
| TypeScript type | PascalCase | `PageRequest`, `SortState` |
| SQL table and column | snake_case, lowercase | `tenant_id`, `due_date` |
| SQL enum type and value | snake_case type, lowercase value | `bill_status`, `paid` |
| database function | snake_case | `generate_bills` |

An enum value uses English. Use `owner`, `admin`, `available`, `occupied`, `unpaid`, `partial`, `paid`, `cash` or `transfer`.
Do not add a new enum value in the client. Add it in a migration.

## Errors

Use two layers. Each layer has a job.

1. The client gives a guardrail. Check the input in the form and show a message in the form.
2. The database gives the final check with RLS and constraints. Do not repeat a database rule in the client and do not trust the client.

Keep a limit in `src/lib/logic/limits.ts` when two files need it.
Show the message with a catalog key, for example `$t("rooms.errors.runCount", { values: { min, max } })`.
Show a data error with `toast.error` and a catalog key. Do not show a raw error from the SDK.
Do not write an empty `try`/`catch`. Catch the error, then show it or throw it.

## Async and data

The app has no server. Each page is prerendered at build time.
A page does not use a SvelteKit `load` function. There is no server to run it.
Get the data in `onMount` and call `$lib/db`. Do not call `supabase` in a component.

- Use `await` on each query.
- Do not start a query and leave the promise open.
- Give the error a path to the user. Do not ignore the result.
- A list page uses `createListPage` for paging, sorting and filter state.

## State

Use a prop and an event first. Use a small store from `src/lib/stores/` when two distant components need the same value.
Do not add a store for one page. Do not add a state library.

## Tenant context

Take `tenant_id` from the session through `memberships`. Do not hardcode it and do not accept it from a form field.
The RLS policy decides which rows a user can read or write. The client does not filter by tenant as its only protection.

## Shared UI: one home for each pattern

A list page composes the shared shells. It does not write a shell again.

| Need | Use |
| --- | --- |
| row actions | `src/lib/components/app/row-actions.svelte` with `actionsColumnClass` |
| row-action skeleton | `src/lib/components/app/row-actions-skeleton.svelte` |
| list container | `src/lib/components/app/list-card.svelte` |
| filter bar | `src/lib/components/app/filter-bar.svelte` |
| create and edit dialog | `src/lib/components/app/entity-dialog.svelte` |
| pagination | `src/lib/components/app/table-pagination.svelte` |
| detail panel | `src/lib/components/app/record-detail.svelte` |

A new column must not make its own padding, width or colour. If a shell needs a new option, add the option to the shell.
Do not copy the shell into a page and change the copy.

## Generated components

The folder `src/lib/components/ui/` is generated code. Generate it again with the shadcn-svelte CLI. Do not edit it by hand.

The table family is the one exception. Those files carry a patched marker at the top of the script block. Regeneration overwrites the marker, and the parity test in `tests/unit/ui-overrides.test.ts` then fails. Reapply the overrides after you regenerate.

To add a new override: add the marker, extend the list in the test, and update this page and the repo-map row in the same PR.

## i18n

A user-visible string never appears as a literal in `src/routes/**` or `src/lib/components/**`.
The folder `src/lib/components/ui/` is generated code, so the rule does not apply there.

Do these steps in one change:

1. Add the key to `src/lib/i18n/en.ts`.
2. Add the same key to `src/lib/i18n/id.ts` with the Indonesian text.
3. Read the key with `t` or `$t`.

The catalogs are typed against each other, so a missing key is a type error.
Take a month name and a day name from the locale helper. Do not write a hardcoded array.
Keep a placeholder in both catalogs, for example `{min}`. A unit test fails when a placeholder is missing.
Keep a domain acronym in Indonesian when the reader knows it: `NIK` in `id`, "National ID" in `en`.
NIK is issued to any resident, so "citizen ID" is wrong.

## Locale is a device preference

The locale is not workspace data. Do not add a migration for it.
The app stores the choice in `localStorage` under `kos.locale`, as it does for the theme.
The prerendered HTML uses the fallback language, `en`.
With no stored choice, the app reads the device languages and opens in `id` or `en`.

## Money and dates

Keep the format in a logic helper. Do not format money or a date in a component.
Use `formatIDR` and `formatCompactIDR` for money.
Pass a date as `Y-m-d`. Do not send a display string to the database.
The currency code `IDR` and the date pattern are data, not translation keys.

## Static check

Run the type check and the lint after each change:

```bash
npm run check
npm run lint
```
