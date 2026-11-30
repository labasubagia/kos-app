import { defineConfig } from "@playwright/test";
import { storageStatePath } from "./e2e/support/harness";

const isCI = !!process.env.CI;
const port = 5173;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
	testDir: "./e2e",
	timeout: 90_000,
	// A hung browser action (page never settles, click never actionable) would
	// otherwise leave the step silent until the 15-minute job timeout fires with
	// no report. Fail the run while it can still tell us what it was doing.
	globalTimeout: isCI ? 8 * 60_000 : 0,
	// CI defaults to the `dot` reporter, which prints nothing until a test
	// finishes -- so a stuck run shows an empty log. `list` prints one line per
	// test as it ends; the HTML report is what the artifact upload needs.
	reporter: isCI ? [["list"], ["html", { open: "never" }]] : [["list"]],
	// Lists re-fetch every row on each mutation; against a tenant with hundreds of
	// rows one round trip is a few seconds, so the 5s default is too tight.
	expect: { timeout: 15_000 },
	// A single retry keeps an occasional infrastructure hiccup (slow hosted
	// Supabase, cold browser) from costing a whole 3-minute CI rerun; Playwright
	// still reports such tests as "flaky".
	retries: isCI ? 1 : 0,
	fullyParallel: true,
	workers: 4,
	use: {
		baseURL,
		headless: true,
		// Label a PR with `e2e-debug` to log every Playwright API call and see
		// which action a hanging test is stuck on.
		trace: "retain-on-failure",
	},
	projects: [
		// Signs in once and saves the session for every spec project.
		{ name: "setup", testMatch: /auth\.setup\.ts$/ },
		{
			name: "chromium",
			testMatch: /.*\.spec\.ts$/,
			dependencies: ["setup"],
			use: { storageState: storageStatePath },
		},
		// Empties the tenant again after the specs and asserts nothing is left, so
		// a failing test cannot accumulate rows from run to run.
		{ name: "teardown", testMatch: /global\.teardown\.ts$/, dependencies: ["chromium"] },
	],
	webServer: {
		// CI serves the prerendered `build/` output (vite preview) instead of the
		// dev server, which compiles each route on first visit.
		command: isCI ? `npm run preview -- --port ${port} --strictPort` : `npm run dev -- --port ${port} --strictPort`,
		url: baseURL,
		reuseExistingServer: !isCI,
		timeout: 120_000,
	},
});
