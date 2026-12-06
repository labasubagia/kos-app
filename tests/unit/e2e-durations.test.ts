// `npm run e2e:slow` is how the suite decides which spec is worth trimming, so
// its parser has to survive the shape the JSON reporter really writes: a spec
// nested inside a `describe` carries no `file` of its own (the parent's must be
// threaded down, or the slowest test is attributed to "unknown"), and a retried
// test reports one duration per attempt (the retry is part of what it costs the
// run). Losing either prints a plausible list that is wrong — the most expensive
// way for a ranking tool to fail, because nothing looks broken.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

		const ranked = out.split("\n").filter((line) => line.includes("e2e/"));
		expect(
			ranked.map((line) =>
				line
					.trim()
					.split(/\s{2,}/)
					.at(-1),
			),
		).toEqual([
			"the slow one",
			"retried one (2 attempts)",
			"fast one",
			"nested without a file",
			"1 test",
			"3 tests, 1 retry",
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
});
