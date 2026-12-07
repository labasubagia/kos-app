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
const port = 5173;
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
	// test as it ends; the JSON report is the only place a retried (flaky) test is
	// still visible, because a retry that turns red→green exits the run
	// successfully, and it is what `npm run e2e:slow` ranks.
	//
	// The JSON report is written on every run, local included: a ranking tool that
	// only works on CI output cannot answer "which spec is slow" in the loop where
	// specs are trimmed. The HTML report stays CI-only -- nothing opens it locally.
	reporter: [
		["list"],
		["json", { outputFile: "test-results/results.json" }],
		...(isCI ? [["html", { open: "never" }] as const] : []),
	],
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
		// The suite asserts English strings everywhere, and a real visitor now gets
		// Bahasa Indonesia by default, so every browser context starts with the
		// stored choice pinned to `en`. `i18n.spec.ts` switches to `id` in the page
		// itself, which is the path a real owner takes.
		storageState: {
			cookies: [],
			origins: [{ origin: baseURL, localStorage: [{ name: "kos.locale", value: "en" }] }],
		},
		// Label a PR with `e2e-debug` to log every Playwright API call and see
		// which action a hanging test is stuck on.
		trace: "retain-on-failure",
		// A PNG of the failing state is the quickest way to read a layout
		// regression from the artifact without replaying the trace.
		screenshot: "only-on-failure",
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
				command: isCI ? `npm run preview -- --port ${port} --strictPort` : `npm run dev -- --port ${port} --strictPort`,
				url: baseURL,
				reuseExistingServer: !isCI,
				timeout: 120_000,
			},
});
