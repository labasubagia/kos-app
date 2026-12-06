# i18n and Bahasa Indonesia: implementation assessment

Baseline: current working tree on `main`. This document checks what i18n exists
today, what adding Bahasa Indonesia (`id`) would actually cost, which approach
fits a prerendered SvelteKit static app, and in what order the work should land.
It is an assessment, not a plan that has been approved.

> **Implemented (#254).** Option A below shipped: `svelte-i18n` with 680 keys in
> `src/lib/i18n/en.ts` and `id.ts`, a per-device switch in the sidebar and in
> Settings, the device's own language as the first guess (English when it is
> neither), and locale-aware month/day/date formatting. The 33 files in the work list are extracted, the e2e suite pins
> `en` through `playwright.config.ts` and `e2e/i18n.spec.ts` covers the switch,
> and `tests/unit/i18n.test.ts` keeps the catalogs in step. The decisions at the
> end resolved to: per-device preference, public screens included, and — after
> review — **device language first, English as the fallback** instead of a fixed
> `id` default.

## Finding in one line

There is **no i18n layer at all** and the UI is **100% English** today, so this is
a first-time localization (extract ~550 strings → `en` catalog → `id` catalog),
not adding a second language to an already-localized app.

## Baseline verified

| Check | Result |
| --- | --- |
| i18n packages in `package.json` | none — no `svelte-i18n`, no `paraglide`, no `typesafe-i18n` |
| `grep -i 'i18n\|locale\|translat'` across `src/`, `docs/` | no hits except the language-convention lines in `AGENTS.md` / `docs/04-tech-stack.md` |
| Indonesian words in `.svelte` files (`kamar`, `tagihan`, `penyewa`, …) | **0** |
| User-visible text locations | 33 route/component files (excluding generated `src/lib/components/ui/`) |
| Distinct UI strings | **580** rough candidates → ~540 real message keys |
| Raw markup text nodes | 394 |
| `placeholder` / `aria-label` / `title` / `label` attributes | 165 |
| Prerendered pages | 17 (`prerender: { entries: ["*"] }` in `vite.config.ts`) |
| e2e text/label assertions | **284** across 30 spec files |
| `<html lang>` | hardcoded `en` in `src/app.html` |
| DB enum values | English identifiers already (`available`, `occupied`, `unpaid`, `water`, …) |

Two facts change the shape of the work:

1. **The UI is English while the product is Indonesian-facing.** `AGENTS.md` and
   `docs/04-tech-stack.md:43` both say end-user UI strings are Indonesian, but
   every label is English (`Rooms`, `Renters`, `Bills`, `Arrears`). So "add Bahasa
   Indonesia" is really "localize to `id` and pick which locale is the default".
2. **The app is prerendered static.** Locale must be chosen at runtime in the
   browser; there is no server to negotiate `Accept-Language`.

### Where the text lives (the real work list)

| File | Strings | Text nodes | Attrs |
| --- | --- | --- | --- |
| `src/routes/(app)/contracts/+page.svelte` | 57 | 53 | 21 |
| `src/routes/(app)/rooms/+page.svelte` | 54 | 22 | 16 |
| `src/routes/(app)/dashboard/+page.svelte` | 41 | 20 | 3 |
| `src/routes/(app)/payments/+page.svelte` | 41 | 47 | 20 |
| `src/routes/(app)/bills/+page.svelte` | 39 | 31 | 16 |
| `src/routes/(app)/expenses/+page.svelte` | 37 | 20 | 15 |
| `src/routes/(app)/buildings/+page.svelte` | 33 | 15 | 13 |
| `src/routes/(app)/renters/+page.svelte` | 32 | 26 | 16 |
| `src/routes/(app)/locations/+page.svelte` | 26 | 12 | 11 |
| `src/lib/components/renter-detail-dialog.svelte` | 24 | 25 | 0 |
| `src/routes/(app)/finance/+page.svelte` | 20 | 22 | 3 |
| `src/routes/(app)/+layout.svelte` (nav) | 18 | 7 | 4 |
| `src/lib/components/app/occupancy-timeline.svelte` | 15 | 11 | 2 |
| `src/lib/components/contract-info-card.svelte` | 9 | 7 | 0 |
| `src/routes/(app)/settings/+page.svelte` | 8 | 20 | 1 |
| 20 remaining files (`members`, `timeline`, login/signup/create-tenant, app/* shells, pickers) | ~80 | ~75 | ~34 |

The top 9 route pages carry roughly 65% of the strings, so the work is
concentrated, not spread thin.

### Already partially locale-aware (must not be regressed)

| Call site | State today |
| --- | --- |
| `src/lib/logic/bills.ts:121` | `toLocaleString("id-ID")` for money |
| `src/lib/logic/finance.ts:307` | `toLocaleString("id-ID")` for compact chart numbers |
| `src/routes/(app)/rooms/+page.svelte:334` | `toLocaleString("id-ID")` |
| `src/routes/(app)/finance/+page.svelte:148-150` | `Intl.DateTimeFormat("en-GB")` ×3 |
| `src/lib/components/date-picker.svelte:29`, `date-range-picker.svelte:57` | `Intl.DateTimeFormat("en-GB")` |

Money and month labels are already Indonesian; day labels are `en-GB`. A locale
switch has to move these together, or the app shows "12 Feb 2027" next to
`Rp 1.200.000`.

## What "Indonesian" has to cover beyond labels

| Concern | Today | With `id` |
| --- | --- | --- |
| Plural suffixes | inline `bill${n === 1 ? "" : "s"}` (`bills/+page.svelte:394`), `${n} rooms`, `${n} months`, `{ciGrace} days` | Indonesian has no plural inflection — these collapse to one form. Keeping ICU plural messages lets `en` stay correct. |
| Interpolation | template literals in toasts (`Generated ${created} bills for ${period}`) | needs named params in the catalog, not concatenation |
| Dates | ISO `Y-m-d` in data (correct, per `docs/02`), `en-GB` in a few display spots | display format should follow the locale, data format must not change |
| Number/currency | `id-ID` in 3 spots, hardcoded | should follow locale; `id` is the business default (IDR) |
| `aria-label` / `placeholder` | English, hand-written | must be translated too — screen-reader users lose the UI otherwise |
| `<html lang>` | static `en` | must follow the active locale (a11y + `Intl` checks) |

## Options

| | A. `svelte-i18n` v4 | B. Paraglide (`@inlang/paraglide-js` 3.x) | C. Hand-rolled rune dictionary |
| --- | --- | --- | --- |
| Model | runtime store + JSON dictionaries | compile-time functions, tree-shaken | `$state` locale + `as const` dictionary |
| Setup cost | low: `init`, `register`, `waitLocale` | medium: Vite plugin, `project.inlang`, generated `src/lib/paraglide/` | low: one module (~80 LOC) |
| Switching locale | `$locale = "id"` — instant, no reload | cookie strategy works offline, but URL strategy means doubled prerender (17 → 34 pages) + `data-sveltekit-reload` | `$state` assignment — instant |
| Type safety of keys | none (string keys, misses fail at runtime) | full — missing key is a TS error | full — `keyof typeof en` |
| Bundle | ~20 kB runtime, all dictionaries | only used messages, no runtime | all dictionaries, no runtime |
| ICU plurals / dates | yes (`$t` ICU, `$date`, `$number`) | yes (plural variants in catalog) | no — hand-write helpers |
| Svelte 5 | peer `svelte: ^3 \|\| ^4 \|\| ^5`, `$t` store syntax | runes-native, `m.*()` functions | runes-native |
| Fits `adapter-static` + `prerender: { entries: ["*"] }` | yes, no routing change | only with cookie strategy; URL strategy rewrites paths, which touches `$app/paths` `resolve()` and the `BASE_PATH` handling in `vite.config.ts` | yes |
| Extraction tooling | none — manual keys | `paraglide-js compile` can extract from source | none — manual keys, but `keyof` catches drift |

Ruled out: `typesafe-i18n` (maintenance mode, generator-based, redundant next to
Paraglide). Full URL-prefixed routing for either library is ruled out for now —
17 prerendered pages × 2 locales, plus `BASE_PATH` for GitHub Pages, is a routing
change this feature does not need.

**Recommendation: A (`svelte-i18n`) for the catalog, with the locale kept in
localStorage.** It is the smallest diff to a static app: no build plugin, no
routing change, instant switching, and ICU covers the plural/interpolation cases
above. Option C is a credible fallback if the ~20 kB and the "keys are strings"
downside matter more than ICU; B is the better long-term choice only if
locale-prefixed URLs or server-side locale detection ever become a requirement.

## Proposed shape (if approved)

```
src/lib/i18n/index.ts          init, register("en"|"id"), waitLocale, persisted locale
src/lib/i18n/en.json           source of truth, keys are dot-namespaced
src/lib/i18n/id.json           Bahasa Indonesia
```

- Keys: `nav.dashboard`, `room.status.occupied`, `bills.generate.cta`,
  `bills.generated` (`{count} bills generated for {period}`), `errors.*`.
- Shared vocabulary lives once (`common.save`, `common.cancel`, `field.name`)
  because `Name`, `Amount`, `Status` and `Delete` repeat across pages.
- Locale preference: `localStorage` (`kos.locale`), same pattern as the theme
  (`mode-watcher`) and `column-menu` — no migration, since a locale is a
  per-device display preference, not workspace data. If it should be per
  workspace later, it becomes a `tenants.settings` column and a migration.
- Switcher: a `Language` row in the existing **Appearance** card of
  `src/routes/(app)/settings/+page.svelte:256`, plus optionally the sidebar
  footer next to `ThemeSwitcher`.
- `<html lang>`: set from the active locale in the root layout (keeps `en` for
  the prerendered shell, updated on mount).
- Default locale: **the device's language** (`navigator.languages`), `id` when the
  device asks for Indonesian and `en` for anything else; `en` also stays the
  prerender value, so the static HTML never has to change. This is the one
  decision that changes the e2e suite (below).

## Risk register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| 284 e2e text assertions across 30 specs (`getByRole("button", { name: "Record payment" })`, `getByText("unpaid")`, `getByLabel("Rows per page")` …) | switching the default to `id` breaks most of the suite at once | pin `en` for tests through the existing `page.addInitScript` localStorage seed in `e2e/support/fixtures.ts:37` (it already seeds the auth session), and add one `id` spec that asserts a translated page. Do the default flip in its own PR. |
| Extraction churn across 33 files | large diff, easy to drop a string (`aria-label` most of all) | do it per page group (see phases), and add a lint-level guard: no bare text nodes in `/routes`/`components/app` (or a script that flags string literals in `.svelte`) |
| Mixed `Intl` locales (5 × `en-GB`, 3 × `id-ID`) | half-translated formatting | centralize into `$date`/`$number` with formats defined in `i18n/index.ts` |
| Toast/validation strings built by concatenation | ungrammatical translations | convert to ICU messages with named params before translating |
| `prerender: { entries: ["*"] }` | a runtime-only locale is fine, but any locale in the URL would double the build | no locale in the URL (decision above) |
| Docs drift | `AGENTS.md` / `docs/04` claim UI strings are Indonesian while they are English | fix both lines in the same PR |
| Indonesian copy quality | machine translation reads wrong to actual owners | review `id.json` against the domain vocabulary in `docs/03-data-model.md` (kamar, penyewa, kontrak, tagihan, pembayaran) before merging |

## Phases and effort

| Phase | Work | Size |
| --- | --- | --- |
| 0 | Add `svelte-i18n`, `i18n/index.ts`, `en.json`, locale persistence, `<html lang>` sync, switcher in settings | S (½ day) |
| 1 | Extract the 9 list/route pages: dashboard, locations, buildings, rooms, renters, contracts, bills, payments, expenses | L (2 days) |
| 2 | Extract `finance`, `timeline`, `members`, `settings`, app shell (nav, filter bar, list card, pagination, column menu, sort menu), dialogs and pickers | M (1 day) |
| 3 | Translate `id.json` (~540 keys), review against domain vocabulary | M (1 day) |
| 4 | e2e: pin the test locale to `en`, add an `id` smoke spec, run the full suite | S–M (½ day) |
| 5 | Flip default to `id`, update `AGENTS.md` + `docs/04` | S (½ day) |

Total: roughly **5–6 focused days** for one developer, phase 4 being the only
step that touches CI-blocking tests. Phases 0–2 are mechanical; phase 3 is the
only one that needs a fluent reviewer.

## Definition of done

- No user-visible string literal left in `src/routes/**` or `src/lib/components/**`
  (outside `components/ui/`), enforced by a check in CI.
- `en.json` and `id.json` have identical key sets; a unit test fails on drift.
- Every `placeholder`, `aria-label` and `title` is translated.
- `<html lang>` matches the active locale.
- Money, dates and numbers format per locale; ISO `Y-m-d` stays in data.
- Full e2e suite green with the test locale pinned, plus one `id` spec.
- `docs/04-tech-stack.md:43` and `AGENTS.md` match the implemented policy.

## Decisions needed before starting

1. Default locale for new visitors: `id`, `en`, or the device language (chosen)?
2. Locale scope: per device (localStorage, recommended) or per workspace
   (`tenants.settings` + migration)?
3. Also localize the marketing-ish public screens (`login`, `signup`,
   `create-tenant`)? They are included above; excluding them saves ~15 keys.
