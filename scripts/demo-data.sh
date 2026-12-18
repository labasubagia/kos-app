#!/bin/sh
# Load, remove or check the demo dataset on the local dev stack.
#
#   npm run demo:seed     # remove the old dataset, then write the new one
#   npm run demo:reset    # remove the Demo tenant and its two accounts
#   npm run demo:check    # check the business rules against the data
#
# The stack must be up (`npm run dev:up`). The SQL runs inside the db container,
# so a host psql is not needed. The dataset is for the dev stack only; the e2e
# stack keeps one tenant for each test and needs no shared rows.
#
# Engine detection matches scripts/compose.sh: Docker when its daemon answers,
# else podman. `COMPOSE_ENGINE=podman` forces one.
set -eu

action=${1:-seed}
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

engine=${COMPOSE_ENGINE:-}
if [ -z "$engine" ]; then
	if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
		engine=docker
	elif command -v podman >/dev/null 2>&1; then
		engine=podman
	else
		echo "demo-data: neither docker (running) nor podman found" >&2
		exit 1
	fi
fi

compose() {
	"$engine" compose -p kos-app-dev -f "$root/compose.yaml" "$@"
}

node "$root/scripts/worktree-guard.mjs" check kos-app-dev

if ! compose exec -T db true >/dev/null 2>&1; then
	echo "demo-data: the dev stack is not up. Run: npm run dev:up" >&2
	exit 1
fi

# The SQL file goes in on stdin: the db container has no bind mount of the repo.
run() {
	compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q <"$1"
}

case "$action" in
seed)
	run "$root/supabase/local/demo-reset.sql" >/dev/null
	run "$root/supabase/local/demo-seed.sql" >/dev/null
	echo "demo-data: dataset written — demo22@gmail.com / demo22 (owner), demo23@gmail.com / demo23 (admin)"
	;;
reset)
	run "$root/supabase/local/demo-reset.sql" >/dev/null
	echo "demo-data: dataset removed"
	;;
check)
	run "$root/supabase/local/demo-check.sql"
	;;
*)
	echo "demo-data: unknown action '$action' (seed, reset, check)" >&2
	exit 1
	;;
esac
