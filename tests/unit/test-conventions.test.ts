// The mechanical half of `docs/development/test-conventions.md`.
//
// Prose rots; a rule that only lives in a document is a rule nobody notices until
// it breaks a deploy. Every check below exists because the page above says "⚙",
// and each allowlist is *exact*: the test fails when a new file starts violating
// the rule and when an entry no longer violates it, so paying a debt that
// predates the page is a one-line delete that cannot be forgotten.
//
// Adding an entry is the decision this test is meant to make expensive. If the
// rule is wrong, fix the rule (and this file) instead of widening the list.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function files(root: string, suffix: string): string[] {
	return readdirSync(root, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(suffix))
		.map((name) => join(root, name).replaceAll("\\", "/"))
		.sort();
}

const read = (file: string): string => readFileSync(file, "utf8");
const base = (file: string): string => file.slice(file.lastIndexOf("/") + 1);

const e2eFiles = files("e2e", ".ts");
const e2eSource = new Map(e2eFiles.map((file) => [file, read(file)]));
const specFiles = e2eFiles.filter((file) => file.endsWith(".spec.ts"));

/** Specs whose source matches `rule`, by basename — the unit the allowlists use. */
function offenders(rule: (file: string, source: string) => boolean): string[] {
	return specFiles
		.filter((file) => rule(file, e2eSource.get(file) ?? ""))
		.map(base)
		.sort();
}

/**
 * The allowlist must name exactly the violating files.
 *
 * Two failures, two messages: a stale entry (the debt was paid, delete the line)
 * and a new offender (fix it, or argue for it here). `toEqual` alone would print
 * both as one diff and lose that distinction.
 */
function expectAllowlist(rule: (file: string, source: string) => boolean, allowlist: Record<string, string>): void {
	const actual = offenders(rule);
	const stale = Object.keys(allowlist)
		.filter((file) => !actual.includes(file))
		.sort();
	expect(stale, "allowlisted files that no longer violate the rule: delete their lines").toEqual([]);
	expect(actual, "files that violate the rule: fix them, or allowlist with a reason").toEqual(
		Object.keys(allowlist).sort(),
	);
}

describe("e2e specs stay on this side of the pyramid", () => {
	it("uses the per-test tenant fixture, not a bare Playwright test", () => {
		expectAllowlist((_file, source) => !source.includes('from "./support/fixtures"'), {
			// The one spec that must start signed out: it exercises signup itself.
			"signup.spec.ts": "starts signed out on purpose; needs a guest page",
		});
	});

	it("never sleeps", () => {
		const sleeping = specFiles.filter((file) => /\.waitForTimeout\s*\(/.test(e2eSource.get(file) ?? ""));
		expect(
			sleeping.map(base),
			"a fixed wait races the app: wait for the RPC response, a polled expect, or the durable row",
		).toEqual([]);
	});

	it("never asserts geometry", () => {
		expectAllowlist((_file, source) => /\.boundingBox\s*\(/.test(source), {
			// Both predate this page and belong to a visual test (see "Current debt").
			"timeline.spec.ts": "today-marker position and column width",
			"finance.spec.ts": "control heights and chart hover box",
		});
	});

	it("never stubs our own backend", () => {
		expectAllowlist((_file, source) => /page\.route\s*\(/.test(source), {
			// Both are about a response, not about the data: one holds a stale list,
			// the other freezes the page clock.
			"stale-response.spec.ts": "holds a list response to prove last-request-wins",
			"finance.spec.ts": "stubs monthly_cashflow for the empty state",
		});
	});

	it("resolves its tenant through the fixture", () => {
		expectAllowlist((_file, source) => /from\(\s*"memberships"\s*\)/.test(source), {
			"dashboard-cashflow.spec.ts": "reads tenant_id from memberships",
			"dashboard-period.spec.ts": "reads tenant_id from memberships",
			"finance.spec.ts": "reads tenant_id from memberships",
			"renters-arrears.spec.ts": "reads tenant_id from memberships",
		});
	});

	it("leaves no focused test behind", () => {
		const focused = specFiles.filter((file) => /\btest\.only\s*\(/.test(e2eSource.get(file) ?? ""));
		expect(focused.map(base)).toEqual([]);
	});
});

describe("locators", () => {
	/** `getByTestId("x")`, `data-testid="x"` and `[data-testid=x]` in the suite. */
	function referencedTestIds(): string[] {
		const ids = new Set<string>();
		for (const source of e2eSource.values()) {
			for (const match of source.matchAll(/getByTestId\(\s*["']([a-z0-9-]+)["']\s*\)/g)) ids.add(match[1]);
			for (const match of source.matchAll(/data-testid=(?:"|\[)?"?([a-z0-9-]+)/g)) ids.add(match[1]);
		}
		return [...ids].sort();
	}

	it("only references test ids that exist in src", () => {
		// One join over the tree, once: 250 files is cheap, where a per-id scan would
		// read the whole of `src/` once per id.
		const markup = [...files("src", ".svelte"), ...files("src", ".ts")].map(read).join("\n");
		const dead = referencedTestIds().filter((id) => !markup.includes(`data-testid="${id}"`));
		expect(
			dead,
			"a spec addresses a test id `src/` no longer renders: rename it, or the test now fails for the wrong reason",
		).toEqual([]);
	});

	it("uses kebab-case test ids", () => {
		const odd = referencedTestIds().filter((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id));
		expect(odd).toEqual([]);
	});
});

describe("integration tests", () => {
	it("never drives a browser", () => {
		const usingPlaywright = files("tests/integration", ".ts").filter((file) => /@playwright\/test/.test(read(file)));
		expect(usingPlaywright.map(base)).toEqual([]);
	});
});
