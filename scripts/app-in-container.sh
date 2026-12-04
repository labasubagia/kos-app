#!/bin/sh
# `app` service entrypoint: wait for the stack, then serve the dev server.
#
# The gate is the same sign-in probe a human wants (scripts/wait-for-e2e-stack.mjs):
# the dev server opens when login works, not when the container starts.
#
# `npm ci` runs only when package-lock.json changed. Doing it on every `up` cost
# ~40 s per boot and — worse — emptied `node_modules` (the named volume) while the
# `playwright` runner was starting: its `npx playwright` then went to the registry
# to fetch a bundle the volume already had, and hung there.
set -eu
node scripts/wait-for-e2e-stack.mjs
if [ ! -f node_modules/.lock-hash ] || ! cmp -s package-lock.json node_modules/.lock-hash; then
	echo "== package-lock.json changed (or first run): npm ci =="
	npm ci
	cp package-lock.json node_modules/.lock-hash
fi
# The published port matches the listening port, so vite's HMR websocket points at
# the origin the browser is actually on. `APP_PORT` comes from the compose project
# (dev: 5173, e2e: 5175 via compose.e2e.env), which is what lets both stacks be up
# at once without a host `npm run dev` colliding with either.
exec npm run dev -- --host 0.0.0.0 --port "${APP_PORT:-5173}"
