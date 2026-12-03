#!/usr/bin/env node
// Turn Playwright's JSON report into a flake artifact.
//
// `retries: 1` in CI keeps an infrastructure hiccup from costing a whole rerun,
// but a retry that turns red→green exits the run successfully and leaves no
// trace: the HTML report shows the pass, the log shows nothing. The JSON
// reporter keeps the attempt statuses, so this walks them and writes
// `test-results/flaky.json` for every run (empty list included) and annotates
// each flaky test on the run.
//
//   node scripts/e2e-flaky-report.mjs [results.json] [--fail]
//
// `--fail` is for the nightly (E2E_RETRIES=0): a flake there is a real finding,
// while on a PR it must not turn the gate red before the quarantine list exists.
// A missing results file is not an error — the run may have died before writing
// it, and the job is already failing for its own reason.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const argv = process.argv.slice(2);
const failOnFlaky = argv.includes("--fail");
const resultsPath = argv.find((arg) => !arg.startsWith("--")) ?? "test-results/results.json";
const outPath = "test-results/flaky.json";

/** One line per spec, with every project/test attempt underneath it. */
function collectSpecs(suites, inheritedFile, out = []) {
	for (const suite of suites ?? []) {
		// Nested `describe` suites often carry no `file`; without threading the
		// parent's, an annotation would point at "unknown".
		const file = suite.file ?? inheritedFile;
		for (const spec of suite.specs ?? []) {
			out.push({
				file: spec.file ?? file ?? "unknown",
				line: spec.line ?? 0,
				title: spec.title,
				tests: spec.tests ?? [],
			});
		}
		collectSpecs(suite.suites, file, out);
	}
	return out;
}

/** GitHub annotations need `%`, CR and LF escaped, and the whole line on one row. */
const annotate = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

if (!existsSync(resultsPath)) {
	console.log(`::warning::${annotate(`flake report: ${resultsPath} not found (run died before reporting)`)}`);
	process.exit(0);
}

let data;
try {
	data = JSON.parse(readFileSync(resultsPath, "utf8"));
} catch (e) {
	console.error(`flake report: cannot parse ${resultsPath}: ${e.message}`);
	process.exit(1);
}

const specs = collectSpecs(data.suites);
const flaky = [];
const counts = { expected: 0, unexpected: 0, skipped: 0, flaky: 0, other: 0 };

for (const spec of specs) {
	for (const test of spec.tests) {
		// `other` keeps an unknown status (an interrupted run) in the total instead of
		// silently dropping it from the count line.
		if (test.status in counts) counts[test.status] += 1;
		else counts.other += 1;
		if (test.status !== "flaky") continue;

		// A flaky test passed on retry, so the first non-passed attempt is the one
		// that describes the bug. Keep one line; the trace stays in the artifacts.
		const failure = (test.results ?? []).find((r) => r.status !== "passed" && r.status !== "skipped");
		flaky.push({
			file: spec.file,
			line: spec.line,
			title: spec.title,
			project: test.projectName ?? "default",
			attempts: (test.results ?? []).length,
			firstFailure: (failure?.error?.message ?? failure?.errors?.[0]?.message ?? "").split("\n")[0].slice(0, 200),
		});
	}
}

const report = {
	generatedAt: new Date().toISOString(),
	source: resultsPath,
	stats: data.stats ?? null,
	counts,
	flaky,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

const total = counts.expected + counts.unexpected + counts.skipped + counts.flaky + counts.other;
console.log(
	`flake report: ${total} test(s) — ${counts.expected} passed, ${counts.unexpected} failed, ` +
		`${counts.flaky} flaky, ${counts.skipped} skipped` +
		(counts.other ? `, ${counts.other} other` : ""),
);
for (const f of flaky) {
	console.log(`  flaky [${f.project}] ${f.file}:${f.line} — ${f.title} (${f.attempts} attempts)`);
	if (f.firstFailure) console.log(`        first failure: ${f.firstFailure}`);
	console.log(`::warning file=${f.file},line=${f.line}::${annotate(`Flaky (${f.project}): ${f.title}`)}`);
}
console.log(`flake report written to ${outPath}`);

if (failOnFlaky && flaky.length > 0) {
	console.log(`::error::${annotate(`${flaky.length} flaky test(s) in a no-retry run`)}`);
	process.exit(1);
}
