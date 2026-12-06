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
//
// Scope, deliberately: sleeps, geometry and backend stubs are checked across all
// of `e2e/**` (a helper can sleep as easily as a spec), while the fixture, tenant
// and locator rules are checked on `*.spec.ts` — `e2e/support/global-setup.ts`
// resolves tenants on purpose, since it has no per-test fixture to borrow.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const E2E = "e2e";
const SRC = "src";

function files(root: string, suffix: string): string[] {
	return readdirSync(root, { recursive: true, encoding: "utf8" })
		.filter((name) => name.endsWith(suffix))
		.map((name) => join(root, name).replaceAll("\\", "/"))
		.sort();
}

const read = (file: string): string => readFileSync(file, "utf8");
const base = (file: string): string => file.slice(file.lastIndexOf("/") + 1);

const e2eFiles = files(E2E, ".ts");
const e2eSource = new Map(e2eFiles.map((file) => [file, read(file)]));
const specFiles = e2eFiles.filter((file) => file.endsWith(".spec.ts"));

/** Files from `sourceFiles` whose source matches `rule`, by basename. */
function offenders(sourceFiles: string[], rule: (source: string) => boolean): string[] {
	return sourceFiles
		.filter((file) => rule(e2eSource.get(file) ?? ""))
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
function expectAllowlist(
	sourceFiles: string[],
	rule: (source: string) => boolean,
	allowlist: Record<string, string>,
): void {
	const actual = offenders(sourceFiles, rule);
	const stale = Object.keys(allowlist)
		.filter((file) => !actual.includes(file))
		.sort();
	expect(stale, "allowlisted files that no longer violate the rule: delete their lines").toEqual([]);
	expect(actual, "files that violate the rule: fix them, or allowlist with a reason").toEqual(
		Object.keys(allowlist).sort(),
	);
}

describe("e2e specs stay on this side of the pyramid", () => {
	it("keeps allowlist keys unambiguous", () => {
		// Allowlists are keyed by file name, which is only safe while `e2e/` is flat.
		const byBase = new Map<string, string[]>();
		for (const file of e2eFiles) byBase.set(base(file), [...(byBase.get(base(file)) ?? []), file]);
		const clashes = [...byBase]
			.filter(([, paths]) => paths.length > 1)
			.map(([name, paths]) => `${name}: ${paths.join(", ")}`);
		expect(clashes, "two files share a name, so one allowlist entry would excuse both").toEqual([]);
	});

	it("uses the per-test tenant fixture, not a bare Playwright test", () => {
		expectAllowlist(specFiles, (source) => !source.includes('from "./support/fixtures"'), {
			// The one spec that must start signed out: it exercises signup itself.
			"signup.spec.ts": "starts signed out on purpose; needs a guest page",
		});
	});

	it("never sleeps", () => {
		expect(
			offenders(e2eFiles, (source) => /\.waitForTimeout\s*\(/.test(source)),
			"a fixed wait races the app: wait for the RPC response, a polled expect, or the durable row",
		).toEqual([]);
	});

	it("never asserts geometry", () => {
		expectAllowlist(e2eFiles, (source) => /\.boundingBox\s*\(/.test(source), {
			// Both predate this page and belong to a visual test (see "Current debt").
			"timeline.spec.ts": "today-marker position and column width",
			"finance.spec.ts": "control heights and chart hover box",
		});
	});

	it("never stubs our own backend", () => {
		// Narrow on purpose: a route for fonts or analytics is legitimate. What the
		// suite must never do is fake a PostgREST call, which is the thing it exists
		// to trust. RPCs live under `/rpc/`, tables under `/rest/v1/`.
		const stubsBackend = (source: string): boolean =>
			[...source.matchAll(/page\.route\s*\(\s*["'`]([^"'`]*)/g)].some((match) => /rest\/v1|\/rpc\//.test(match[1]));
		expectAllowlist(e2eFiles, stubsBackend, {
			// Both are about a response, not about the data: one holds a stale list,
			// the other freezes the page clock.
			"stale-response.spec.ts": "holds a list response to prove last-request-wins",
			"finance.spec.ts": "stubs monthly_cashflow for the empty state",
		});
	});

	it("resolves its tenant through the fixture", () => {
		expectAllowlist(specFiles, (source) => /from\(\s*"memberships"\s*\)/.test(source), {
			"dashboard-cashflow.spec.ts": "reads tenant_id from memberships",
			"dashboard-period.spec.ts": "reads tenant_id from memberships",
			"finance.spec.ts": "reads tenant_id from memberships",
			"renters-arrears.spec.ts": "reads tenant_id from memberships",
		});
	});

	it("leaves no focused test behind", () => {
		expect(offenders(specFiles, (source) => /\btest\.only\s*\(/.test(source))).toEqual([]);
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

	it("spells test ids literally, so this check can see them", () => {
		// A `data-testid={` + template literal would slip past the scan below and
		// look covered while it is not.
		expect(offenders(e2eFiles, (source) => /data-testid=[$`{]/.test(source))).toEqual([]);
	});

	it("only references test ids that exist in src", () => {
		// One join over the tree, once: 250 files is cheap, where a per-id scan would
		// read the whole of `src/` once per id.
		const markup = [...files(SRC, ".svelte"), ...files(SRC, ".ts")].map(read).join("\n");
		const dead = referencedTestIds().filter((id) => !markup.includes(`data-testid="${id}"`));
		expect(
			dead,
			"a spec addresses a test id `src/` no longer renders: rename it, or the test now fails for the wrong reason",
		).toEqual([]);
	});

	it("uses kebab-case test ids", () => {
		expect(referencedTestIds().filter((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))).toEqual([]);
	});
});

describe("integration tests", () => {
	it("never drives a browser", () => {
		const usingPlaywright = files("tests/integration", ".ts").filter((file) => /@playwright\/test/.test(read(file)));
		expect(usingPlaywright.map(base)).toEqual([]);
	});
});
