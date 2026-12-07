// `npm run e2e:slow` is how the suite decides which spec is worth trimming, so
// its parser has to survive the shape the JSON reporter really writes: a spec
// nested inside a `describe` carries no `file` of its own (the parent's must be
// threaded down, or the slowest test is attributed to "unknown"), and a retried
// test reports one duration per attempt (the retry is part of what it costs the
// run). Losing either prints a plausible list that is wrong — the most expensive
// way for a ranking tool to fail, because nothing looks broken.
//
// The last case guards the other half of the contract: the missing-file message
// sends the reader to the `flake-report` artifact, so that upload has to keep
// carrying `results.json` on every run — a green run is the one worth measuring,
// and a failure-only artifact would turn the message into a dead end.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../scripts/e2e-durations.mjs", import.meta.url));

let dir = "";

/** A report holding a nested spec without a file, a retried test, and a plain one. */
const report = {
	config: { workers: 4 },
	stats: { duration: 119_000 },
	suites: [
		{
			file: "e2e/bills.spec.ts",
			specs: [
				{ file: "e2e/bills.spec.ts", title: "fast one", tests: [{ results: [{ duration: 1_200 }] }] },
				{
					file: "e2e/bills.spec.ts",
					title: "retried one",
					tests: [{ results: [{ duration: 2_000 }, { duration: 1_500 }] }],
				},
			],
			suites: [{ specs: [{ title: "nested without a file", tests: [{ results: [{ duration: 800 }] }] }] }],
		},
		{
			file: "e2e/timeline.spec.ts",
			specs: [{ file: "e2e/timeline.spec.ts", title: "the slow one", tests: [{ results: [{ duration: 41_200 }] }] }],
		},
	],
};

function writeReport(content: unknown, name = "results.json"): string {
	dir = mkdtempSync(join(tmpdir(), "e2e-durations-"));
	const path = join(dir, name);
	writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
	return path;
}

/** The three columns of every ranked row: duration, file, and the rest. */
function rows(out: string): { ms: string; file: string; rest: string }[] {
	return [...out.matchAll(/^ {2,}(\S+)\s{2,}(\S+)\s{2,}(.+)$/gm)].map(([, ms, file, rest]) => ({ ms, file, rest }));
}

/** Run the script and return its status plus both streams, without throwing. */
function run(args: string[]): { status: number; out: string; err: string } {
	try {
		const out = execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", stdio: "pipe" });
		return { status: 0, out, err: "" };
	} catch (e) {
		const failure = e as { status?: number; stdout?: string; stderr?: string };
		return { status: failure.status ?? 1, out: failure.stdout ?? "", err: failure.stderr ?? "" };
	}
}

afterEach(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = "";
});

describe("npm run e2e:slow", () => {
	it("ranks tests by the time they held a worker, retries included", () => {
		const { status, out } = run([writeReport(report)]);
		expect(status).toBe(0);

		const [tests, files] = out.split("slowest files");
		expect(rows(tests).map((row) => `${row.ms} ${row.file} — ${row.rest}`)).toEqual([
			"41.2s e2e/timeline.spec.ts — the slow one",
			"3.5s e2e/bills.spec.ts — retried one (2 attempts)",
			"1.2s e2e/bills.spec.ts — fast one",
			"0.8s e2e/bills.spec.ts — nested without a file",
		]);
		expect(rows(files).map((row) => `${row.ms} ${row.file} — ${row.rest}`)).toEqual([
			"41.2s e2e/timeline.spec.ts — 1 test",
			"5.5s e2e/bills.spec.ts — 3 tests, 1 retry",
		]);
	});

	it("attributes a spec nested in a describe to its parent's file", () => {
		const { out } = run([writeReport(report)]);
		expect(out).toContain("0.8s  e2e/bills.spec.ts");
		expect(out).not.toContain("unknown");
	});

	it("prints the run's wall clock and worker time separately", () => {
		const { out } = run([writeReport(report)]);
		expect(out).toContain("wall clock 1m 59s · 4 tests in 2 files · 4 workers · 1 retry");
		expect(out).toContain("worker time 46.7s");
	});

	it("limits both sections with --top", () => {
		const { out } = run([writeReport(report), "--top", "1"]);
		expect(out).toContain("slowest tests (top 1)");
		expect(out).not.toContain("fast one");
		expect(out).not.toContain("e2e/bills.spec.ts");
	});

	it("reads test-results/results.json when given no path", () => {
		dir = mkdtempSync(join(tmpdir(), "e2e-durations-"));
		mkdirSync(join(dir, "test-results"));
		writeFileSync(join(dir, "test-results", "results.json"), JSON.stringify(report));

		const out = execFileSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8", stdio: "pipe" });
		expect(out).toContain("e2e durations · test-results/results.json");
		expect(out).toContain("the slow one");
	});

	it("names the CI artifact when the report is missing", () => {
		const { status, err } = run([join(tmpdir(), "e2e-durations-does-not-exist.json")]);
		expect(status).toBe(1);
		expect(err).toContain("not found");
		expect(err).toContain("flake-report");
	});

	it("fails on a report it cannot parse instead of printing an empty ranking", () => {
		const { status, err } = run([writeReport("{oops")]);
		expect(status).toBe(1);
		expect(err).toContain("cannot parse");
	});

	it("fails on a report with no completed test", () => {
		const { status, err } = run([writeReport({ suites: [] })]);
		expect(status).toBe(1);
		expect(err).toContain("no completed test");
	});

	it("ships in the artifact its own error message points at, on every run", () => {
		const workflow = readFileSync(new URL("../../.github/workflows/e2e.yml", import.meta.url), "utf8");
		const start = workflow.indexOf("- name: Upload flake report");
		expect(start, "e2e.yml no longer uploads a flake report").toBeGreaterThan(-1);
		const step = workflow.slice(start, workflow.indexOf("- name:", start + 10));

		expect(step, "a green run must carry the report too").toContain("if: always()");
		expect(step).toContain("test-results/results.json");
	});

	it("is written by a local run too, not only in CI", () => {
		// The reporter used to be `isCI ? […json…] : [["list"]]`, so a run in the dev
		// loop — exactly where a spec is trimmed — left no report to rank. The JSON
		// entry has to sit outside the CI branch for this tool to be useful locally.
		const config = readFileSync(new URL("../../playwright.config.ts", import.meta.url), "utf8");
		const reporter = config.slice(config.indexOf("reporter:"), config.indexOf("expect:"));

		expect(reporter).toContain('["json", { outputFile: "test-results/results.json" }]');
		expect(reporter, "the report must not be behind isCI").not.toMatch(/: \[\["list"\]\],/);
	});
});
