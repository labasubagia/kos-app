#!/bin/sh
# Entrypoint of the `playwright` compose service: wait for the stack and the app to
# answer, then exec whatever argv compose was given.
#
#   podman compose --profile e2e run --rm playwright                    # full suite
#   podman compose --profile e2e run --rm playwright npx playwright test e2e/bills.spec.ts
#
# The wait lives here and not in a compose `depends_on` because podman-compose
# follows only one `service_completed_successfully` hop and leaves a second
# dependent `Created` — the same reason the `app` service gates itself
# (docs/06-deployment.md). `exec` keeps the exit code, so compose reports the suite
# result and not this wrapper's.
set -eu
node scripts/wait-for-e2e-stack.mjs
# The suite runs from the `app` service's node_modules volume. If that install is
# in flight, npx would quietly go to the registry for a browser bundle it already
# has (and hang on a slow network) — fail with the reason instead.
if [ ! -x node_modules/.bin/playwright ]; then
	echo "e2e-in-container: node_modules has no playwright binary; is the app service still running npm ci?" >&2
	exit 1
fi
exec "$@"
