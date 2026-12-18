#!/bin/sh
# `app` service entrypoint: wait for the stack, install if the lockfile moved, then
# serve the app in one of two modes.
#
#   APP_MODE=dev (default)  vite dev — hot reload, for the dev stack (`dev:up`).
#   APP_MODE=preview        npm run build + vite preview — the prerendered `build/`,
#                           the artifact CI and prod serve. `compose.e2e.yaml` sets
#                           this, so a green container suite means the deployed
#                           bundle works, not just the dev server.
#
# The gate is the sign-in probe a human wants (scripts/wait-for-e2e-stack.mjs): the
# app opens when login works, not when the container starts.
set -eu
node scripts/wait-for-e2e-stack.mjs

# `npm ci` only when package-lock.json changed: doing it on every `up` cost ~40 s and
# emptied `node_modules` under the Playwright runner, whose `npx` then went to the
# registry for a browser bundle it already had.
if [ ! -f node_modules/.lock-hash ] || ! cmp -s package-lock.json node_modules/.lock-hash; then
	echo "== package-lock.json changed (or first run): npm ci =="
	npm ci
	cp package-lock.json node_modules/.lock-hash
fi

if [ "${APP_MODE:-dev}" = "preview" ]; then
	# Always rebuild, never reuse `build/`. Two reasons: the adapter deletes its out
	# dir, and a mount point (a named volume over `build/`) cannot be deleted from
	# inside a container — `Device or resource busy 'build'`; and `build/` is shared
	# with the host through the bind mount, where a host `npm run build` inlines
	# `.env` — the hosted project — into the very directory this stack would serve.
	# ~10-20 s on the one `up` that starts this container, and E2E_KEEP makes it once.
	echo "== APP_MODE=preview: building the prerendered bundle =="
	npm run build
	exec npm run preview -- --host 0.0.0.0 --port "${APP_PORT:-5174}"
fi

# Same port in as out, so vite's HMR websocket points at the origin the browser is
# actually on. `APP_PORT` comes from the compose project (dev: 5174, e2e: 5175 via
# compose.e2e.env), which is what lets both stacks be up at once and leaves 5173
# for a host `npm run dev`.
exec npm run dev -- --host 0.0.0.0 --port "${APP_PORT:-5174}"
