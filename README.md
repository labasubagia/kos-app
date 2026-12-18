# kos-app

A SaaS app for boarding-house management. It is multi-tenant: many owners work in one deployment, and each owner has a separate data area.
Stack: SvelteKit (Svelte 5, runes), TypeScript, Tailwind CSS v4, shadcn-svelte and Supabase.
The stack is free, and the project has a single source repository.

## Stack

- **Framework**: SvelteKit (`adapter-static` → static site)
- **UI**: Tailwind CSS v4 (`@tailwindcss/vite`), shadcn-svelte (vega preset)
- **Lint/format**: oxlint + oxvelte (Svelte) + oxfmt (Rust)
- **Backend**: Supabase (Postgres + Auth + RLS + Edge Functions)

## Setup

```sh
npm install
cp .env.example .env   # fill with real Supabase values
npm run dev
```

The env vars are declared in `src/env.ts` through `defineEnvVars`.
This app has only public (`PUBLIC_*`) variables. They are inlined at build time, and they are safe to ship, because RLS does the authorization and no secret does.
Never put the Supabase service-role key in `src/env.ts`. It is a full-access credential, and only a local script or test reads it, from the ignored `.env`.

## Scripts

| Command                           | Action                                        |
| --------------------------------- | --------------------------------------------- |
| `npm run dev`                     | dev server on :5173, against managed Supabase |
| `npm run build`                   | production build → `build/` (adapter-static)  |
| `npm run preview`                 | preview production build                      |
| `npm run check`                   | svelte-check                                  |
| `npm run lint`                    | oxlint + oxvelte                              |
| `npm run format` / `format:check` | oxfmt write / check                           |
| `npm run test`                    | vitest (unit + DB flow tests)                 |
| `npm run test:e2e`                | Playwright e2e (`e2e/`) on the host           |
| `npm run dev:up` / `dev:down`     | dev stack, waits for :5174, keeps volume      |
| `npm run e2e:test`                | whole e2e cycle: up → suite → down -v         |
| `npm run e2e:up` / `e2e:down`     | the e2e stack alone, when you want it up      |
| `npm run demo:seed`               | load the demo dataset on the dev stack        |
| `npm run demo:check`              | check the business rules against that data    |
| `npm run demo:reset`              | remove the demo workspace and its accounts    |

## The local stack

Two compose projects run the stack: `kos-app-dev` for the dev server, and `kos-app-e2e` for the suite.
For a workspace that reaches the edges of the business rules, read `docs/development/demo-data.md`.

```sh
npm run dev:up                # dev stack on :5174, keeps its volume across down
npm run e2e:test              # up → full suite → down -v
E2E_KEEP=1 npm run e2e:test   # keep the stack, for the next run
```

`docs/development/e2e-stack.md` owns the rest: the ports, the engine choice, the image, the containers, the gateway, the seed and the fixtures.

## Deploy

- Staging: Netlify (`netlify.toml`). It is off, so there is no preview URL for each PR. `docs/06-deployment.md` gives the reason. Test against the local stack instead.
- Production: GitHub Pages (live, deployed from `main`)

## Docs

See `docs/` for the PRD, the business rules, the data model, the tech stack, the roadmap and the deployment.
