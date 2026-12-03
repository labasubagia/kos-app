import { defineConfig } from "@playwright/test";

const isCI = !!process.env.CI;
// CI overrides so the nightly and the smoke gate differ without a second config:
// the nightly adds `--fail` on the flake report, the smoke gate gets a shorter
// wall clock.
const envInt = (name: string, fallback: number): number => {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
};
const port = 5173;
const baseURL = `http://localhost:${port}`;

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
	fullyParallel: true,
	workers: 4,
	use: {
		baseURL,
		headless: true,
		// Label a PR with `e2e-debug` to log every Playwright API call and see
		// which action a hanging test is stuck on.
		trace: "retain-on-failure",
	},
	// Deletes accounts a crashed worker left behind; each test's own tenant is
	// disposed by its fixture, so there is no shared tenant to reset or empty.
	globalSetup: "./e2e/support/global-setup.ts",
	projects: [{ name: "chromium", testMatch: /.*\.spec\.ts$/ }],
	webServer: {
		// CI serves the prerendered `build/` output (vite preview) instead of the
		// dev server, which compiles each route on first visit.
		command: isCI ? `npm run preview -- --port ${port} --strictPort` : `npm run dev -- --port ${port} --strictPort`,
		url: baseURL,
		reuseExistingServer: !isCI,
		timeout: 120_000,
	},
});
