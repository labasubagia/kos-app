// The measurement rule of `docs/development/docs-style.md`, as a machine check.
//
// A duration in a page dies on the next run: it costs an update and gives the
// reader nothing that a decision does not give. A measurement belongs in the PR
// body, which has a date and a commit.
//
// This test finds the easy case: a number with a time unit, and the same claim
// in words. An approximate duration rots exactly as fast as an exact one. The check is
// decidable without judgement, which is why it is a test and not a review step. A line
// can keep a number with a `<!-- keep: reason -->` marker, the way a secret scan
// takes a marker with a reason. The test does not check style: a reviewer does.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The pages that the rule covers: the index and the design documents. */
const PAGES = ["AGENTS.md", "README.md"];
const DIRS = ["docs", "docs/development"];

/** A number with a time unit: `3 m 34 s`, `90 s`, `2 min`, `1.6 m`. */
const DURATION =
	/\b\d+(?:[.,]\d+)?\s*(?:ms|msec|millisecond|milliseconds|µs|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/;

/** The same claim in words: `a minute or two`, `a few minutes`, `takes seconds`. */
const APPROX =
	/\b(?:a|an|one|two|three|four|five|few|several)\s+(?:\w+\s+){0,2}(?:seconds|minutes|hours)\b|\ba\s+minute\b|\btakes?\s+(?:seconds|minutes)\b/;

/** The reason that a page needs a number. */
const KEEP = /<!--\s*keep:\s*\S[^>]*-->/;

function pages(): string[] {
	const found = PAGES.filter((page) => existsSync(page));
	for (const dir of DIRS) {
		if (!existsSync(dir)) continue;
		for (const entry of readdirSync(dir)) {
			if (entry.endsWith(".md")) found.push(join(dir, entry));
		}
	}
	return found;
}

describe("a document holds no measurement", () => {
	it("finds a page", () => {
		expect(pages().length).toBeGreaterThan(5);
	});

	it("finds no duration", () => {
		const hits = pages().flatMap((page) =>
			readFileSync(page, "utf8")
				.split("\n")
				.flatMap((line, index) => {
					if (KEEP.test(line)) return [];
					const found = DURATION.test(line) || APPROX.test(line);
					return found ? [`${page}:${index + 1}: ${line.trim()}`] : [];
				}),
		);
		expect(hits).toEqual([]);
	});
});
