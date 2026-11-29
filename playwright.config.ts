import { defineConfig } from "@playwright/test";
import { storageStatePath } from "./e2e/support/harness";

const isCI = !!process.env.CI;
const port = 5173;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
	testDir: "./e2e",
	timeout: 90_000,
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
