// The mechanical half of `docs/development/test-conventions.md`.
//
// Deliberately one rule, the only one a text scan can decide honestly: every
// `data-testid` the e2e suite addresses is still rendered by `src/`. A reviewer
// cannot check that by reading a diff, a rename in `src/` breaks the spec with a
// misleading timeout when it goes stale, and there is no taste in the answer.
//
// The rest of the page — no sleeps, no backend stubs, no geometry assertions,
// per-test tenants — is a review rule, not a scan rule. A scan for those is
// trivially bypassed by one helper (`wait()` wrapping `waitForTimeout`), goes
// quietly wrong the moment a file moves, and needs an allowlist that then needs
// its own maintenance. Those stay with review, where the judgement already is.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const E2E = "e2e";
const SRC = "src";
const UI_PRIMITIVES = "src/lib/components/ui/";

function files(root: string, suffix: string): string[] {
	return readdirSync(root, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(suffix))
		.map((name) => join(root, name).replaceAll("\\", "/"))
		.toSorted();
}

const read = (file: string): string => readFileSync(file, "utf8");

const suite = files(E2E, ".ts").map(read).join("\n");

/**
 * `getByTestId("x")`, `data-testid="x"` and `[data-testid=x]` in the suite.
 *
 * The charset is deliberately wide (`[^"'\]\s]+`): matching only kebab-case would
 * drop a badly named id before either check below could report it, and the
 * kebab-case test could then never fail.
 */
function referencedTestIds(): string[] {
	const ids = new Set<string>();
	for (const match of suite.matchAll(/getByTestId\(\s*["']([^"']+)["']\s*\)/g)) ids.add(match[1]);
	for (const match of suite.matchAll(/data-testid=(?:"|\[)?"?([^"'\]\s]+)/g)) ids.add(match[1]);
	return [...ids].toSorted();
}

describe("labels", () => {
	it("associate every label with its control", () => {
		// A `<Label>` without `for=` is invisible to a screen reader and does not focus
		// its control when clicked; it is also how the expense dialog's amount and notes
		// fields stayed unlabelled while the e2e helper kept clicking them by DOM
		// proximity (#317). Generated shadcn primitives are exempt: they are not ours to
		// edit, and none of them renders a label.
		const offenders: string[] = [];
		for (const file of files(SRC, ".svelte")) {
			if (file.startsWith(UI_PRIMITIVES)) continue;
			for (const match of read(file).matchAll(/<Label(?=[\s.>])([^>]*)>/g)) {
				if (!match[1].includes("for=")) offenders.push(file);
			}
		}
		expect(offenders.toSorted(), "give the label a for= id and the control that id").toEqual([]);
	});
});

describe("e2e test ids", () => {
	it("spells them literally", () => {
		// `data-testid={` + template literal would slip past the scan below and look
		// covered while it is not.
		const dynamic = files(E2E, ".ts").filter((file) => /data-testid=[$`{]|getByTestId\(\s*`/.test(read(file)));
		expect(dynamic, "write the id as a literal so this check can see it").toEqual([]);
	});

	it("only references ids src still renders", () => {
		// One join over the tree, once: a per-id scan would read all of `src/` per id.
		const markup = [...files(SRC, ".svelte"), ...files(SRC, ".ts")].map(read).join("\n");
		const dead = referencedTestIds().filter((id) => !markup.includes(`data-testid="${id}"`));
		expect(
			dead,
			"a spec addresses a test id `src/` no longer renders: rename it, or the spec now fails with a misleading timeout",
		).toEqual([]);
	});

	it("uses kebab-case ids", () => {
		expect(referencedTestIds().filter((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))).toEqual([]);
	});
});
