// Refuse to start the local iteration loop when a dev server is already answering
// on the app port, and say which backend it is pointed at.
//
// Why this is not just "port busy": vite already reports a command lock, but its
// message names no occupant and no backend — and a stale `npm run dev` left from an
// earlier session serves the app built from whatever `.env` the checkout had, not
// the local stack `dev-e2e.sh` points at. The suite then injects a session for the
// local project while that app keys its own by the hosted one, finds nothing, and
// every spec stops on /signup (#271). Worse, the app being driven is talking to the
// hosted project, which is exactly what the "never verify against staging" rule
// forbids.
//
// Reading the same `/_app/env.js` module the browser would is what makes the
// message actionable. A port that does not answer is left to vite's own check: a
// loopback connect that hangs (a filtered port, some containers) is
// indistinguishable from a free one, so refusing there would block the loop for
// everyone in that situation — and vite still reports a real occupant by itself.
//
//   node scripts/check-dev-server.mjs <app-url> <api-port>
const [, , appUrl, rawApiPort] = process.argv;
const apiPort = rawApiPort?.trim();

function fail(...lines) {
	for (const line of lines) console.error(`check-dev-server: ${line}`);
	process.exit(1);
}

if (!appUrl || !apiPort) fail("usage: node scripts/check-dev-server.mjs <app-url> <api-port>");

/** The Supabase URL the app on `appUrl` serves, or null when it cannot be read. */
async function servedSupabaseUrl() {
	try {
		const base = process.env.BASE_PATH ?? "";
		const res = await fetch(new URL(`${base}/_app/env.js`, appUrl), { signal: AbortSignal.timeout(5000) });
		if (!res.ok) return null;
		const body = await res.text();
		return body.match(/PUBLIC_SUPABASE_URL["']?\s*[:=]\s*["']([^"']+)["']/)?.[1] ?? null;
	} catch {
		return null;
	}
}

const served = await servedSupabaseUrl();
if (!served) process.exit(0);

/** Same stack, whichever way the occupant spelled loopback. */
function onLocalStack(value) {
	try {
		const url = new URL(value);
		return (url.hostname === "127.0.0.1" || url.hostname === "localhost") && url.port === apiPort;
	} catch {
		return false;
	}
}

if (onLocalStack(served)) {
	fail(
		`a dev server is already running on ${appUrl} against the local stack.`,
		"It may be another checkout's code — this loop must serve this working tree.",
		"Stop that server (Ctrl-C in its terminal), then run npm run dev:e2e again.",
	);
}

fail(
	`a dev server is already running on ${appUrl} and is pointed at ${served},`,
	`not the local stack (http://127.0.0.1:${apiPort}). That is the app every spec would drive.`,
	"`npm run dev:e2e` would not start a server of its own, so this is a stale one from",
	"an earlier session (often a plain `npm run dev`). Stop it, then run npm run dev:e2e",
	"again — see #271.",
);
