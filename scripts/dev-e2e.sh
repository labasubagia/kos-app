#!/bin/sh
# Host dev server against the e2e stack, for the local iteration loop
# (docs/06-deployment.md): the stack stays up (`npm run e2e:up`), this runs the
# app in dev mode — not the container's preview build — so edits hot-reload and
# targeted specs (`npm run e2e:here -- e2e/<spec>.spec.ts`) run against them.
#
#   npm run dev:e2e
#
# The Supabase URL is the e2e stack's published gateway (compose.e2e.env); the
# anon key is read from tests/support/local-env.ts — the published local demo
# pair — instead of being copied into a third file.
#
# Before starting, the app port is checked: a stale `npm run dev` from an earlier
# session (or another checkout) keeps answering on it, vite refuses to bind and
# only says so deep in its own output, and the specs then drive that server — which
# may be pointed at the hosted project instead of the stack (#271).
set -eu

port=$(sed -n 's/^API_PORT=//p' compose.e2e.env)
if [ -z "$port" ]; then
	echo "dev-e2e: compose.e2e.env has no API_PORT" >&2
	exit 1
fi

key=$(node -p "require('fs').readFileSync('tests/support/local-env.ts', 'utf8').match(/LOCAL_SUPABASE_ANON_KEY =\\s*\"([^\"]+)\"/)[1]")
if [ -z "$key" ]; then
	echo "dev-e2e: could not read LOCAL_SUPABASE_ANON_KEY from tests/support/local-env.ts" >&2
	exit 1
fi

app_port=5173
app_url="http://127.0.0.1:${app_port}"

node scripts/worktree-guard.mjs check kos-app-e2e
node scripts/check-dev-server.mjs "$app_url" "$port"

export PUBLIC_SUPABASE_URL="http://127.0.0.1:${port}"
export PUBLIC_SUPABASE_ANON_KEY="$key"
exec npm run dev -- --port "$app_port" --strictPort
