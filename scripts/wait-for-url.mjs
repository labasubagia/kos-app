// Poll one URL until it answers, for `npm run dev:up`. Prints the URL it settled on
// and exits non-zero with the URL it could not reach, so a stack that never comes up
// names the address instead of failing silently.
const [, , url, timeout] = process.argv;
if (!url) throw new Error("wait-for-url: usage: node scripts/wait-for-url.mjs <url> [timeout_ms]");

const deadline = Date.now() + Number(timeout ?? 180_000);
for (;;) {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
		if (res.ok) {
			console.log(`wait-for-url: ${url} answers`);
			process.exit(0);
		}
	} catch {
		// container still starting, or the dev server still compiling
	}
	if (Date.now() > deadline) throw new Error(`wait-for-url: ${url} did not answer within the timeout`);
	await new Promise((r) => setTimeout(r, 1000));
}
