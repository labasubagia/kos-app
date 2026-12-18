#!/bin/sh
# Targeted e2e spec(s) from the host, against the running e2e stack — the local
# iteration loop (docs/06-deployment.md). CI still runs the whole suite; this is
# for iterating on one spec without paying for the other forty-nine.
#
#   npm run dev:e2e          # terminal 1: stack up + app in dev mode (live reload)
#   npm run e2e:up           # (once; the stack stays up until e2e:down)
#   npm run e2e:here -- e2e/timeline.spec.ts
#
# The test process needs the stack's URL for its PostgREST fixtures; the app the
# browser visits is whatever answers on localhost:5173 (Playwright reuses a
# running dev server), which must be `npm run dev:e2e` so its Supabase URL and
# kong's CORS allowlist agree.
set -eu

if [ "$#" -eq 0 ]; then
	echo "e2e-here: pass at least one spec, e.g. npm run e2e:here -- e2e/timeline.spec.ts" >&2
	echo "         (the full suite is `npm run test:e2e`; CI runs it on every push)" >&2
	exit 2
fi

node scripts/worktree-guard.mjs check kos-app-e2e

if ! curl -sf -o /dev/null --max-time 3 http://localhost:5173/; then
	echo "e2e-here: nothing answers on localhost:5173 — start the dev server first:" >&2
	echo "         npm run dev:e2e   (and npm run e2e:up for the stack)" >&2
	exit 1
fi

port=$(sed -n 's/^API_PORT=//p' compose.e2e.env)
export PUBLIC_SUPABASE_URL="http://127.0.0.1:${port}"
exec npx playwright test "$@"
