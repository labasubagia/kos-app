# The local stack and the e2e suite

This page is for a developer who runs, debugs or changes the local stack.
To start the app, read `README.md` first. That page gives the setup and the commands.
This page owns the mechanism: the two compose projects, the ports, the engine choice, the image, the containers, the gateway, the seed and the fixtures.

## Two stacks, one set of services

CI and a developer machine both run compose: the same projects, the same migrations and the same seed.
A test that passes locally therefore behaves the same on CI.
The one thing that CI does not do is `dev:up`. It runs the e2e project, which serves the prerendered build.

Never point e2e at staging. That was a second environment, with its own data, its own auth rate limits and its own cleanup.
It also hid the bugs that appeared in only one environment (UTC vs WIB dates, tenant-wide totals).

| Commands                          | Project       | Ports                         | Data                                         |
| --------------------------------- | ------------- | ----------------------------- | -------------------------------------------- |
| `dev:up` / `dev:down`             | `kos-app-dev` | app 5174, api 54321, db 54322 | `kos-app-dev_db-data` — `dev:down` keeps it  |
| `e2e:test`, `e2e:up` / `e2e:down` | `kos-app-e2e` | app 5175, api 54421, db 54422 | `kos-app-e2e_db-data` — the cycle deletes it |

Port 5173 stays free for a host `npm run dev` on the managed Supabase project. The dev stack app uses 5174, so a UI session and the full local stack can run together.

The e2e app serves the prerendered `build/` (`npm run build` → `vite preview`, `APP_MODE=preview`). That is the artifact that CI and prod serve, with `adapter-static` and the base path. A green suite therefore means the deployed bundle works, not only the dev server.
It rebuilds on each `up`, for two reasons. First, the adapter deletes its out dir, and a container cannot delete a mount point. Second, `build/` is shared with the host through the bind mount, where a host build inlines `.env`, the hosted project.
`dev:up` keeps `vite dev` for hot reload.

## The commands

```sh
npm run dev:up              # dev stack on :5174, keeps its volume across down
npm run e2e:test            # up → full suite in Playwright's image → down -v
npm run e2e:test -- npx playwright test e2e/bills.spec.ts   # one spec, same cycle
E2E_KEEP=1 npm run e2e:test # leave the stack up; the next run is warm
npm run e2e:down            # the teardown on its own
```

Each command above goes through `scripts/compose.sh`, which picks the engine itself: Docker when its daemon answers, else podman. `COMPOSE_ENGINE=podman` forces podman.
A `docker --version` check is not enough, because it answers with a dead daemon.
There is therefore no `:podman` twin to remember, and dev and e2e cannot drift onto different paths.

`e2e:test` is the whole cycle in one command. It tears the stack down even when the suite fails (`trap`), so a run cannot leave containers behind.
`test-results/` and `playwright-report/` are bind-mounted, so they survive the teardown.
`dev:up` returns when the app answers on `:5174` (`scripts/wait-for-url.mjs`).
Arguments pass through: `npm run e2e:test -- npx playwright test e2e/bills.spec.ts` replaces the default `playwright test`.

Neither command uses `up --wait`. podman-compose has no `--wait`, and Docker's would trip over the `migrate`/`seed` one-shots that exit 0. Polling gives both engines the same path.
`e2e:up` and `e2e:down` stay for a warm loop, or for poking at the seeded stack by hand.

An all-in run pays the podman-compose start before the suite, not the tests.
A kept stack skips that start. The loop is therefore `E2E_KEEP=1`, and the all-in-one command is the gate.

## One owner worktree for each stack

Each stack has one owner worktree. The scripts record the worktree root in a file in the common git directory.
A command from another worktree stops and prints the owner path. Run the command in the owner worktree, or stop the stack there.
The guard covers `dev:up`, `dev:down`, `e2e:up`, `e2e:test`, `e2e:down`, `demo:seed`, `demo:reset`, `demo:check`, `dev:e2e` and `e2e:here`.
`dev:down` and `e2e:down` release the owner. `dev:down` keeps the database volume.
If `E2E_KEEP=1` keeps the stack, `e2e:test` keeps the owner. Otherwise `e2e:test` releases the owner after the teardown.
Set `KOS_ALLOW_FOREIGN_STACK=1` to override the owner on purpose.
With the override, `dev:up`, `e2e:up` and `e2e:test` write the current worktree as the owner.
The other commands only continue.

## Why two projects

The suite needs `down -v` to throw its stack away. While dev and e2e were one project, that `-v` also deleted the dev database: "my data is gone after a test run".
Different project names mean different volume sets. Different ports (`compose.e2e.env`) mean both stacks can be up at once, so you can leave dev running while you iterate on specs.
`compose.e2e.yaml` layers only the `playwright` runner over the same services. The ports are interpolated (`APP_PORT`/`API_PORT`/`DB_PORT`, defaulting to the dev numbers), which is what lets one service definition serve both projects.

An existing single-project volume moves over with this command:

```sh
podman volume create kos-app-dev_db-data && podman volume export kos-app-e2e_db-data -o /tmp/db.tar && podman volume import kos-app-dev_db-data /tmp/db.tar
```

## The browser and the image

**No host browser install.** `e2e:test` runs inside the Playwright image that `compose.e2e.yaml` pins. Its tag is the `@playwright/test` version in `package.json`, and `tests/unit/e2e-image-pin.test.ts` compares the two.
Chromium and its OS packages are baked in, so there is no host `npx playwright install`. There is also no `--with-deps`, whose `apt-get` step is what hangs on a slow or locked mirror.
The runner borrows the host's network namespace, so the published ports are the browser's ports, and the CORS list of kong needs nothing extra.
In a bridged container, `127.0.0.1:54421` would be the test container itself, not the API.
The alternative is a second app service or a forwarder, plus a second CORS origin, so no URL, app env or session key changes.
This works on Linux only. Docker Desktop's VM has no host namespace, so the suite stays on the host there.

## The seed and the keys

`supabase/local/seed.sql` creates the account that the suite signs in as (`e2e-local@test.dev`), with its owner tenant, idempotently. A second `up` on a kept volume is therefore a no-op.
The keys are the **published Supabase local demo pair**. They are not credentials, and they sign nothing outside the container.
Each line that GitGuardian would flag carries `# ggignore`, so the report stays clean without an explanation in each PR.
`tests/support/local-env.ts` carries the same pair for the test process, so e2e never reads `.env`. A checkout with a hosted `.env` therefore cannot silently point the suite at staging.

A second dataset exists for a manual look at the app, and `up` does not load it. `docs/development/demo-data.md` owns it: the accounts, the cases it holds and its reset.

## One tenant for each test

`e2e/support/fixtures.ts` gives each test its own user and owner tenant. It injects that session before the app's first script, and it disposes of both afterwards.
Tests therefore cannot see the rows of another test, and a retry starts clean. There is no shared account, no setup/teardown project and no `e2e:reset`.
`e2e/support/global-setup.ts` sweeps the `@test.dev` accounts that a killed worker left behind, and wipes their tenants through `tests/support/tenant-reset.ts`, which is RLS-scoped plus filtered by `tenant_id`.
The sweep skips a recent account, so a concurrent run is never touched.
`auth.spec.ts` and `signup.spec.ts` use the guest fixture, because they exercise the form.
The suite timeout is in `playwright.config.ts`. A per-test tenant adds one more sign-up to a spec, and the heaviest spec still fits (#211).

## The containers, the gateway and their quirks

These are the details that a broken image, a 401 from the gateway or a missing table sends you to.

- The migrations record themselves in `_local_migrations`, so `dev:up` then skips them instead of replaying them.
- The `playwright` service lives in `compose.e2e.yaml`, so it can never take part in `dev:up`. `profiles: [e2e]` also keeps it out of `e2e:up`.
- The entrypoint (`scripts/e2e-in-container.sh`) gates on a working sign-in and on the app answering, the way `app` gates itself.
- Rootful Docker writes `test-results/` and `playwright-report/` as root. Rootless podman leaves them yours.
- After a Docker run, run `sudo chown -R "$USER" test-results playwright-report`.
- A host run still works and stays the fallback: `npm run test:e2e`, with `npx playwright install chromium` once and no `--with-deps`.
- **Local iteration runs targeted specs against a dev-mode app, not the full suite**. The full suite is the CI gate, and it runs on every push. The inner loop must not pay for the specs it does not touch.
- The loop is:

  ```sh
  npm run e2e:up        # the stack, once — it stays up until e2e:down
  npm run dev:e2e       # terminal 1: host vite dev on 5173 against the e2e stack
  npm run e2e:here -- e2e/timeline.spec.ts   # terminal 2: just the spec at hand
  ```

- `dev:e2e` (`scripts/dev-e2e.sh`) runs the app in **dev mode**, not the container's preview build, so edits hot-reload while specs run.
- It points `PUBLIC_SUPABASE_URL` at the e2e stack's gateway (the `API_PORT` from `compose.e2e.env`). It reads the public local demo anon key from `tests/support/local-env.ts` instead of copying it into a third file.
- Port 5173 is not arbitrary. The kong CORS allowlist (`supabase/local/kong.yml`) covers only 5173, 5174 and 5175, so a browser on another origin cannot call the stack.
- `e2e:here` (`scripts/e2e-here.sh`) exports the same URL for the test process's PostgREST fixtures.
- It refuses to run without a spec argument, because the full suite is `test:e2e`'s job. It fails with a hint when nothing answers on 5173.
- `dev:e2e` also refuses to start when a dev server already answers on 5173. It names the Supabase URL that server points at.
- The reason: a stale `npm run dev` from an earlier session serves the app built from the repo `.env`, the hosted project.
- vite then only prints a command-lock error, and the specs run against that app instead of this checkout's. Each one stops on `/signup`.
- A targeted run inside the container also works when the host dev server is out of the picture: `npm run e2e:test -- npx playwright test e2e/<spec>.spec.ts`.
- `src/lib/supabase.ts` still splits the browser URL (the published `api` port) from SSR (`PUBLIC_SUPABASE_INTERNAL_URL=http://gateway:8000`, unit-tested). Inside the container, `127.0.0.1` is the container.
- `scripts/app-in-container.sh` runs `npm ci` only when `package-lock.json` changed.
- Re-installing on each `up` also emptied `node_modules` under the Playwright runner, whose `npx` then went to the registry for a browser bundle it already had.
- A generator plus `--env-file` was the previous shape: two commands and a file to keep in sync, for values that are public anyway.
- GoTrue needs two details. `confirmation_token`/`recovery_token`/`email_change*` must be `''` and not NULL: it scans them into strings, and NULL is a 500.
- The `auth.identities` row must point at the user for a password login.
- The gateway omits Kong's key-auth/ACL plugins on purpose. PostgREST still verifies the JWT and RLS is the boundary, and a second consumers list next to `supabase/config.toml` would only drift.
- Its CORS list carries every origin the browser can be on: 5173 for a host `npm run dev`, 5174 for the dev stack app, and 5175 for the e2e app. It also carries the headers that supabase-js sends.
- Without `accept-profile`/`content-profile` the preflight fails with `request header field accept-profile is not allowed`. The app then looks broken in the browser while curl works.
- **These files were verified with `podman compose up -d`** (Podman 5.7, podman-compose 1.5). Four things are easy to get wrong, and the files now state them.
  - **Images are fully qualified.** The supabase images use the same `public.ecr.aws/supabase/*` mirror that the CLI pulls from. podman-compose does not resolve a short name on a machine without `unqualified-search-registries`, and Docker Hub's `supabase/kong:2.8.1` denies access.
  - **`db-init` sets role passwords.** The image creates `authenticator`, `supabase_auth_admin` and `supabase_storage_admin` with no password, while `pg_hba`'s catch-all rule is `scram-sha-256`. GoTrue and PostgREST therefore die with `failed SASL auth`. The step connects as `supabase_admin`, the image's superuser, and it is idempotent. `postgres` is not a superuser until `db-init` promotes it.
  - **`migrate` records what it applied** in `_local_migrations`. `up` on an existing volume then skips instead of replaying `create type role_type` and dying. The CLI keeps the same state in `supabase_migrations.schema_migrations`.
  - **No service is two one-shots deep.** podman-compose follows one `service_completed_successfully` hop and leaves the next dependent `Created`. A 4-service repro verified it: `a → b` ran, `c → b` never started.
  - `migrate` and `seed` therefore hang off `db: service_healthy` and order themselves by polling: `auth.users`, then the last row of `_local_migrations`. `app` depends on `gateway` only, and gates itself with `scripts/wait-for-e2e-stack.mjs` on a successful sign-in.
- Tests do not read `.env` and need neither value. The first request is slow, because Vite optimizes its dependencies.

## The engines and the HMR port

Verified locally on both engines, and with Docker in CI.
`compose.yaml` avoids the swarm keys and `container_name`, so both implementations read it.
The `app` container listens on the port it publishes, so vite's HMR websocket matches the origin the browser is on.
For hot reload against the stack, run only the service containers (`… up -d db db-init auth rest gateway migrate seed`) and `npm run dev` on the host.
Then export `PUBLIC_SUPABASE_URL` and `PUBLIC_SUPABASE_ANON_KEY`, because `.env` points at the hosted project. Tests never read it.
