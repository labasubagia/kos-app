#!/bin/sh
# The secret gate for `check (24)`, and the nightly full-history scan.
#
#   sh scripts/scan-secrets.sh
#
# Pinned binary, pinned checksum: no floating `:latest`. On a pull request the
# scan is the PR range (`origin/<base>..HEAD`); on the merge queue it is
# `origin/main..HEAD`; on a push to main, a manual run and the nightly it is the
# full history. An empty range is a failure, not a silent pass.
#
# The allowlist lives in `.gitleaks.toml`: the published Supabase local demo pair
# by its `supabase-demo` issuer fragment, never by a whole path (except
# `*.env.local`). The reason is printed here so a reviewer can challenge it.
set -eu

VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
ARCHIVE=gitleaks_${VERSION}_linux_x64.tar.gz
URL=https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${ARCHIVE}

tmp=${RUNNER_TEMP:-/tmp}
bin="$tmp/gitleaks-$VERSION"
if [ ! -x "$bin" ]; then
	curl -fsSL "$URL" -o "$tmp/$ARCHIVE"
	echo "$SHA256  $tmp/$ARCHIVE" | sha256sum -c -
	tar -xzf "$tmp/$ARCHIVE" -C "$tmp" gitleaks
	mv "$tmp/gitleaks" "$bin"
fi

echo "Secret scan allowlist: published Supabase local demo pair (issuer supabase-demo) and *.env.local — see .gitleaks.toml"

base=
case "${GITHUB_EVENT_NAME:-}" in
	pull_request)
		ref=${GITHUB_BASE_REF:-main}
		git fetch --no-tags origin "$ref:refs/remotes/origin/$ref"
		base="origin/$ref"
		;;
	merge_group)
		git fetch --no-tags origin main:refs/remotes/origin/main
		base=origin/main
		;;
esac

if [ -n "$base" ]; then
	commits=$(git rev-list --count "$base..HEAD")
	if [ "$commits" -eq 0 ]; then
		echo "Secret scan: empty range $base..HEAD — refusing to pass silently" >&2
		exit 1
	fi
	echo "Secret scan: $commits commit(s) in $base..HEAD"
	exec "$bin" git . --config .gitleaks.toml --log-opts="$base..HEAD" --redact --no-banner
fi

echo "Secret scan: full history"
exec "$bin" git . --config .gitleaks.toml --redact --no-banner
