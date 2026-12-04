import { defineConfig } from "@playwright/test";

// Pin the runner to UTC so a local WIB machine and CI agree on "now": the app
// bills on Asia/Jakarta (`business_today()`), and `tests/support/dates.ts` is what
// converts, so no test may depend on the host's zone. Overridable, but a suite that
// passes only in one zone is the bug this prevents.
process.env.TZ ??= "UTC";

const isCI = !!process.env.CI;
// CI overrides so the nightly can turn a flaky run red without a second config:
// the nightly adds `--fail` on the flake report.
const envInt = (name: string, fallback: number): number => {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
};
// `PW_PORT` is what lets two worktrees run the suite at once: the default 5173 is
// where a host `npm run dev` usually sits, and reusing that server tests the wrong
// tree. The port is checked before `webServer` starts (scripts/e2e-port.mjs), so a
// busy port names itself instead of failing after a timeout.
const envPort = process.env.PW_PORT;
const port = envPort ? Number(envPort) : 5173;
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
	throw new Error(`PW_PORT=${envPort} is not a port (1-65535)`);
}
// Reuse is opt-in and explicit: a server that is already on the port is only
// trusted when the caller says it is theirs. `--strictPort` below still makes a
// second copy fail fast instead of silently moving to another port.
const reuseExistingServer = process.env.PW_REUSE === "1";
// Overridable for a runner that is not on the host network; the `playwright`
// compose service does not need it — it borrows the host's namespace, so
// `localhost` is the published app there too.
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`;
// Inside the container there is no dev server to start: `reuseExistingServer`
// alone would still try `vite preview` the moment CI is set for its reporters.
const externalApp = !!process.env.E2E_APP_EXTERNAL;

export default defineConfig({
	testDir: "./e2e",
	// A per-test tenant costs a user + tenant + wipe on top of the journey, and the
	// first test of each worker also pays the dev server's cold dependency scan.
	// Measured at 1.6 m for the heaviest spec, so 90 s was the timeout, not a bug
	// (#211); 180 s leaves room without hiding a hang.
	timeout: 180_000,
	// A hung browser action (page never settles, click never actionable) would
	// otherwise leave the step silent until the 15-minute job timeout fires with
	// no report. Fail the run while it can still tell us what it was doing.
	globalTimeout: isCI ? envInt("E2E_GLOBAL_TIMEOUT_MS", 8 * 60_000) : 0,
	// CI defaults to the `dot` reporter, which prints nothing until a test
	// finishes -- so a stuck run shows an empty log. `list` prints one line per
	// test as it ends; the HTML report is what the artifact upload needs; the JSON
	// report is the only place a retried (flaky) test is still visible, because a
	// retry that turns red→green exits the run successfully.
	reporter: isCI
		? [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]]
		: [["list"]],
	// Lists re-fetch every row on each mutation; against a tenant with hundreds of
	// rows one round trip is a few seconds, so the 5s default is too tight.
	expect: { timeout: 15_000 },
	// A single retry keeps an occasional infrastructure hiccup (slow hosted
	// Supabase, cold browser) from costing a whole 3-minute CI rerun; Playwright
	// still reports such tests as "flaky", and `scripts/e2e-flaky-report.mjs`
	// turns that into an artifact. Keep the retry on the nightly too: with retries
	// off a flaky test just fails sometimes, indistinguishable from a broken one.
	// There `--fail` on a non-empty report is what makes the flake red.
	retries: isCI ? envInt("E2E_RETRIES", 1) : 0,
	// A stray `test.only` left in a spec would shrink CI to one test and still go
	// green; fail the run instead.
	forbidOnly: isCI,
	fullyParallel: true,
	workers: 4,
	use: {
		baseURL,
		headless: true,
		// Label a PR with `e2e-debug` to log every Playwright API call and see
		// which action a hanging test is stuck on.
		trace: "retain-on-failure",
		// A PNG of the failing state is the quickest way to read a layout
		// regression from the artifact without replaying the trace.
		screenshot: "only-on-failure",
		// The runner clock is UTC, but the app bills on Asia/Jakarta
		// (`business_today()`), and the Finance page derives its range in the
		// browser. In UTC that asks for a month the Jakarta-dated rows are not in
		// after 17:00, so the tiles read 0. Give the browser the same zone the
		// product bills in; the libs stay UTC (`process.env.TZ`), which is the split
		// #211 asked for.
		timezoneId: "Asia/Jakarta",
	},
	// Deletes accounts a crashed worker left behind; each test's own tenant is
	// disposed by its fixture, so there is no shared tenant to reset or empty.
	globalSetup: "./e2e/support/global-setup.ts",
	projects: [{ name: "chromium", testMatch: /.*\.spec\.ts$/ }],
	webServer: externalApp
		? undefined
		: {
				// CI serves the prerendered `build/` output (vite preview) instead of the
				// dev server, which compiles each route on first visit.
				command: `${reuseExistingServer ? "" : "node scripts/e2e-port.mjs && "}${
					isCI ? `npm run preview -- --port ${port} --strictPort` : `npm run dev -- --port ${port} --strictPort`
				}`,
				url: baseURL,
				reuseExistingServer,
				timeout: 120_000,
			},
});
