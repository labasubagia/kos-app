// The index contract of `AGENTS.md`.
//
// Deliberately two rules, both decidable without judgement: every path the
// index names exists, and every guide in `docs/development/` is named there.
// A pointer that rots — a renamed guide, a moved page — fails here instead of
// silently never being read, which is the one failure mode a prose index cannot
// avoid on its own. It does not check the wording: style needs a reviewer.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const AGENTS = "AGENTS.md";
const GUIDE_DIR = "docs/development";
const PREFIXES = ["docs/", "src/", "tests/", "e2e/", "scripts/", "supabase/", ".github/"];

const index = readFileSync(AGENTS, "utf8");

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

	it("names every guide in docs/development", () => {
		const unlisted = readdirSync(GUIDE_DIR)
			.filter((name) => name.endsWith(".md"))
			.filter((name) => !index.includes(`docs/development/${name}`));
		expect(unlisted).toEqual([]);
	});
});
