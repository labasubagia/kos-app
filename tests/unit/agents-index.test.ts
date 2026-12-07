// The index contract of `AGENTS.md`.
//
// Deliberately three rules, each decidable without judgement. Every path the
// index names exists. Every guide in `docs/development/` is named there. Each
// index row gives a trigger and an owner, not a bare path.
// A pointer can rot: a guide gets a new name or a page moves. That case fails
// here. Without this test the pointer stays wrong, and the guide is never read.
// The test does not check the wording: style needs a reviewer.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const AGENTS = "AGENTS.md";
const GUIDE_DIR = "docs/development";
const PREFIXES = ["docs/", "src/", "tests/", "e2e/", "scripts/", "supabase/", ".github/"];

const index = readFileSync(AGENTS, "utf8");

/** The rows of the Index table: the path, the trigger and the owner. */
function indexRows(text: string): string[][] {
	return text
		.split("\n")
		.filter((line) => line.startsWith("| `docs/"))
		.map((line) =>
			line
				.split("|")
				.slice(1, -1)
				.map((cell) => cell.trim()),
		);
}

/** The path-like tokens in backticks, without a glob or a `<placeholder>`. */
function pathRefs(text: string): string[] {
	const refs = [...text.matchAll(/`([^`\n]+)`/g)]
		.map((match) => match[1].trim())
		.filter((span) => PREFIXES.some((prefix) => span.startsWith(prefix)))
		.filter((span) => !span.includes("*") && !span.includes("<") && !span.endsWith("/"));
	return [...new Set(refs)];
}

describe("the AGENTS.md index", () => {
	it("names only paths that exist", () => {
		expect(pathRefs(index).filter((ref) => !existsSync(ref))).toEqual([]);
	});

	it("gives each index row a path, a trigger and an owner", () => {
		const rows = indexRows(index);
		expect(rows.length).toBeGreaterThan(0);
		for (const [path, trigger, owner] of rows) {
			expect(path).toMatch(/^`docs\/\S+\.md`$/);
			expect((trigger ?? "").length).toBeGreaterThan(0);
			expect((owner ?? "").length).toBeGreaterThan(0);
		}
	});

	it("names every guide in docs/development", () => {
		const unlisted = readdirSync(GUIDE_DIR)
			.filter((name) => name.endsWith(".md"))
			.filter((name) => !index.includes(`docs/development/${name}`));
		expect(unlisted).toEqual([]);
	});
});
