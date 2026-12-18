#!/bin/sh
# One entry point for both compose projects, on whichever engine is installed.
#
#   npm run dev:up      # compose.sh dev up    — stack up, returns when the app answers
#   npm run dev:down    # compose.sh dev down  — keeps the db volume
#   npm run e2e:test    # compose.sh e2e run   — up → suite → down -v
#   npm run e2e:up      # compose.sh e2e up
#   npm run e2e:down    # compose.sh e2e down  — deletes the e2e volumes
#
# Engine: Docker when its daemon answers, else podman; `COMPOSE_ENGINE=podman`
# forces one. Docker's `up --wait` is not used anywhere — podman-compose has no
# `--wait`, and Docker's would trip over the `migrate`/`seed` one-shots exiting 0.
# Readiness is polled instead: the app URL for `dev up`, and for `e2e run` the
# runner's own gate (scripts/e2e-in-container.sh → scripts/wait-for-e2e-stack.mjs)
# on a working sign-in.
#
# `E2E_KEEP=1 npm run e2e:test` skips the teardown: the stack costs ~35 s of
# migrations on a cold volume, so the iteration loop keeps it and the all-in-one
# command is the gate. Nothing here is docker- or podman-specific beyond the engine
# command itself, so both runtimes take the same path — no `:podman` twins.
set -eu

engine=${COMPOSE_ENGINE:-}
if [ -z "$engine" ]; then
	if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
		engine=docker
	elif command -v podman >/dev/null 2>&1; then
		engine=podman
	else
		echo "compose.sh: neither docker (running) nor podman found" >&2
		exit 1
	fi
fi

dev_compose() {
	"$engine" compose -p kos-app-dev -f compose.yaml "$@"
}

e2e_compose() {
	"$engine" compose -p kos-app-e2e --env-file compose.e2e.env \
		-f compose.yaml -f compose.e2e.yaml "$@"
}

guard() {
	node scripts/worktree-guard.mjs "$@"
}

# Forward the per-run knobs into the runner. They cannot live in the service
# definition: DEBUG changes per run, and an empty E2E_RETRIES would read as `0` in
# playwright.config.ts, not as "unset". Set-but-empty is dropped for that reason.
# `NAME=value`, never bare `-e NAME`: podman-compose dies on the pass-through form
# with `dictionary update sequence element #0 has length 1`.
forward=""
forward_env() {
	eval "value=\${$1-}"
	[ -n "${value:-}" ] || return 0
	forward="$forward -e $1=$value"
}

target=${1:-}
[ $# -gt 0 ] && shift
command=${1:-up}
[ $# -gt 0 ] && shift

case $target in
dev)
	app_port=${APP_PORT:-5174}
	case $command in
	up)
		guard claim kos-app-dev
		dev_compose up -d
		node scripts/wait-for-url.mjs "http://127.0.0.1:${app_port}"
		;;
	down)
		guard check kos-app-dev
		dev_compose down
		guard release kos-app-dev
		echo "compose.sh: dev stack down, the db volume is kept (docker/podman volume rm to delete it)"
		;;
	*)
		echo "compose.sh: unknown dev command '$command' (up, down)" >&2
		exit 2
		;;
	esac
	;;
e2e)
	case $command in
	up)
		guard claim kos-app-e2e
		e2e_compose up -d
		;;
	down)
		guard check kos-app-e2e
		e2e_compose down -v
		guard release kos-app-e2e
		;;
	run | test)
		guard claim kos-app-e2e
		forward_env CI
		forward_env E2E_RETRIES
		forward_env E2E_GLOBAL_TIMEOUT_MS
		forward_env DEBUG
		e2e_compose up -d
		if [ "${E2E_KEEP:-}" = "1" ]; then
			echo "compose.sh: E2E_KEEP=1, leaving the stack up (npm run e2e:down to remove it)"
			e2e_compose --profile e2e run -T --rm $forward playwright "$@"
		else
			# `|| true`: a teardown failure must not mask the suite's exit code.
			trap 'e2e_compose down -v && guard release kos-app-e2e || true' EXIT
			e2e_compose --profile e2e run -T --rm $forward playwright "$@"
		fi
		;;
	*)
		echo "compose.sh: unknown e2e command '$command' (up, down, run)" >&2
		exit 2
		;;
	esac
	;;
*)
	echo "compose.sh: usage: compose.sh {dev|e2e} {up|down|run} [args]" >&2
	exit 2
	;;
esac
