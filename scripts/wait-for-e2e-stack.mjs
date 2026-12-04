// Wait until the compose e2e stack can actually sign a user in, then exit.
//
// Why this exists: `app` must not depend on the `migrate`/`seed` one-shots
// transitively. podman-compose handles one `service_completed_successfully` hop
// (db-init → auth) but leaves a second one `Created` — verified with a 4-service
// repro: a → b ran, c → b never started. So `app` depends on `gateway` only and
// gates itself here, which is also the readiness a human wants: the dev server
// opens when sign-in works, not when the container starts.
//
// Runs in the app container: the browser URL is unreachable there, so use the
// internal one.
const url = process.env.PUBLIC_SUPABASE_INTERNAL_URL || process.env.PUBLIC_SUPABASE_URL;
const anon = process.env.PUBLIC_SUPABASE_ANON_KEY;
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASS;

if (!url || !anon || !email || !password) {
	throw new Error("wait-for-stack: missing PUBLIC_SUPABASE_INTERNAL_URL / ANON_KEY / E2E_EMAIL / E2E_PASS");
}

const deadline = Date.now() + 180_000;
let signedIn = false;
for (;;) {
	try {
		const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
			method: "POST",
			headers: { apikey: anon, "content-type": "application/json" },
			body: JSON.stringify({ email, password }),
			signal: AbortSignal.timeout(5000),
		});
		if (res.ok) {
			console.log("wait-for-stack: sign-in works");
			signedIn = true;
			break;
		}
	} catch {
		// gateway not up yet, or migrations/seed still running
	}
	if (Date.now() > deadline) {
		throw new Error(`wait-for-stack: ${url} could not sign in as ${email} within 180s`);
	}
	await new Promise((r) => setTimeout(r, 2000));
}

// Optional second gate, set by the `playwright` service: sign-in only proves the
// gateway works, and that runner starts next to `app` (the dev server may still be
// installing or compiling). Unset inside the `app` container itself.
const appUrl = process.env.E2E_APP_URL;
if (signedIn && appUrl) {
	for (;;) {
		try {
			const res = await fetch(appUrl, { signal: AbortSignal.timeout(5000) });
			if (res.ok) {
				console.log(`wait-for-stack: ${appUrl} answers, starting the app`);
				break;
			}
		} catch {
			// dev server still booting
		}
		if (Date.now() > deadline) {
			throw new Error(`wait-for-stack: ${appUrl} did not answer within 180s`);
		}
		await new Promise((r) => setTimeout(r, 1000));
	}
}
process.exit(0);
