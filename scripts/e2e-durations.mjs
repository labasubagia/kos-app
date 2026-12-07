#!/usr/bin/env node
// Rank the e2e suite by seconds, from Playwright's JSON report.
//
//   node scripts/e2e-durations.mjs [results.json] [--top 15]
//
// The CI job already writes `test-results/results.json` (the `json` reporter in
// `playwright.config.ts`) and uploads it as `results.json` inside the
// always-published `flake-report` artifact, so nothing has to be recorded to
// answer "what is actually slow" — only read. Run the suite locally, or unpack
// that artifact and pass the file:
//
//   npm run e2e:slow
//
// Read the per-test numbers as worker time, not wall clock: four workers run in
// parallel, so their sum is roughly four times the duration printed above them.
// Compare one test with another on the same run; take the suite's own cost from
// `stats.duration`.
//
// Paths are the report's own: relative to `testDir`, so a row reading
// `bills.spec.ts` is `e2e/bills.spec.ts` for `npm run e2e:here`.
//
// A retried test contributes every attempt. The retry is part of the cost it
// charges the suite, and counting only the last attempt would rank a flaky spec
// as if it were cheap.
import { existsSync, readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const positional = [];
let top = 15;
for (let index = 0; index < argv.length; index += 1) {
	const arg = argv[index];
	if (arg === "--top") {
		index += 1;
		top = Number(argv[index]);
		continue;
	}
	if (!arg.startsWith("--")) positional.push(arg);
}
const resultsPath = positional[0] ?? "test-results/results.json";

const MISSING = `e2e durations: ${resultsPath} not found.
Run the suite first (npm run test:e2e), or download the "flake-report" artifact of
any CI run — it holds results.json — and pass its path.`;

if (!existsSync(resultsPath)) {
	console.error(MISSING);
	process.exit(1);
}

let data;
try {
	data = JSON.parse(readFileSync(resultsPath, "utf8"));
} catch (e) {
	console.error(`e2e durations: cannot parse ${resultsPath}: ${e.message}`);
	process.exit(1);
}

/** Every spec in the tree, with the duration of each attempt it needed. */
function collectSpecs(suites, inheritedFile, out = []) {
	for (const suite of suites ?? []) {
		// Nested `describe` suites often carry no `file`; without threading the
		// parent's, a slow test would be attributed to "unknown".
		const file = suite.file ?? inheritedFile ?? "unknown";
		for (const spec of suite.specs ?? []) {
			const attempts = (spec.tests ?? []).flatMap((test) => test.results ?? []);
			out.push({
				file: spec.file ?? file,
				title: spec.title,
				ms: attempts.reduce((sum, result) => sum + (result.duration ?? 0), 0),
				attempts: attempts.length,
			});
		}
		collectSpecs(suite.suites, file, out);
	}
	return out;
}

/** Milliseconds as `12.3s`, or `1m 58s` once it is worth the second unit. */
function formatMs(ms) {
	if (!Number.isFinite(ms) || ms <= 0) return "0s";
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const minutes = Math.floor(ms / 60_000);
	return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
}

const specs = collectSpecs(data.suites).toSorted((a, b) => b.ms - a.ms);
if (specs.length === 0) {
	console.error(`e2e durations: ${resultsPath} holds no completed test.`);
	process.exit(1);
}

const totals = new Map();
for (const spec of specs) {
	const entry = totals.get(spec.file) ?? { ms: 0, tests: 0, retries: 0 };
	entry.ms += spec.ms;
	entry.tests += 1;
	entry.retries += Math.max(0, spec.attempts - 1);
	totals.set(spec.file, entry);
}
const files = [...totals.entries()].toSorted((a, b) => b[1].ms - a[1].ms);

const sum = specs.reduce((total, spec) => total + spec.ms, 0);
const retries = specs.reduce((total, spec) => total + Math.max(0, spec.attempts - 1), 0);
const stats = data.stats ?? {};
const workers = data.config?.workers;

console.log(`e2e durations · ${resultsPath}`);
console.log(
	`  wall clock ${formatMs(stats.duration)} · ${specs.length} tests in ${files.length} files` +
		`${workers ? ` · ${workers} workers` : ""}` +
		`${retries ? ` · ${retries} retr${retries === 1 ? "y" : "ies"}` : ""}`,
);
console.log(`  worker time ${formatMs(sum)} (the sum of what each test held a worker)`);

// Wide enough for the longest name in this report, so one long spec path cannot
// shift every column below it.
const fileWidth = Math.max(28, ...[...totals.keys()].map((file) => file.length));
const limit = Number.isFinite(top) && top > 0 ? top : 15;
console.log(`\nslowest tests (top ${Math.min(limit, specs.length)})`);
for (const spec of specs.slice(0, limit)) {
	const attemptNote = spec.attempts > 1 ? ` (${spec.attempts} attempts)` : "";
	console.log(`  ${formatMs(spec.ms).padStart(7)}  ${spec.file.padEnd(fileWidth)}  ${spec.title}${attemptNote}`);
}

console.log(`\nslowest files (top ${Math.min(limit, files.length)})`);
for (const [file, entry] of files.slice(0, limit)) {
	const retryNote = entry.retries ? `, ${entry.retries} retr${entry.retries === 1 ? "y" : "ies"}` : "";
	const testNote = `${entry.tests} test${entry.tests === 1 ? "" : "s"}`;
	console.log(`  ${formatMs(entry.ms).padStart(7)}  ${file.padEnd(fileWidth)}  ${testNote}${retryNote}`);
}
