// Guards for the patched table components. The folder `src/lib/components/ui/`
// is generated code, but the table family carries hand-applied rhythm overrides.
// Each patched file starts with a marker comment in its script block. A
// regeneration overwrites the marker, so these checks fail and tell you to
// reapply the overrides. The docs point to this file as the owner of the
// exception list, so the docs cannot drift from it.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const UI_DIR = "src/lib/components/ui";
const MARKER = "patched: table-rhythm";
const DOCS = ["docs/development/code-conventions.md", "docs/development/repo-map.md"];

/** Each patched file and a substring that only the patched version has. */
const PATCHED: { file: string; has: string[] }[] = [
	{ file: "table/table-row.svelte", has: ["has-aria-expanded:bg-muted/50"] },
	{ file: "table/table-head.svelte", has: ["h-10 px-3"] },
	{ file: "table/table-cell.svelte", has: ["h-10 border-b px-3 py-1"] },
	{ file: "table/table-footer.svelte", has: ["[&_td]:border-b-0"] },
];

describe("patched ui table components", () => {
	it("confirms the generator is shadcn-svelte", () => {
		const config = JSON.parse(readFileSync("components.json", "utf8"));
		expect(config.$schema).toContain("shadcn-svelte.com");
	});

	it("marks each patched file", () => {
		for (const { file } of PATCHED) {
			const path = join(UI_DIR, file);
			expect(existsSync(path), `${path} exists`).toBe(true);
			const source = readFileSync(path, "utf8");
			expect(source).toContain(MARKER);
		}
	});

	it("pins the override signature in each patched file", () => {
		for (const { file, has } of PATCHED) {
			const source = readFileSync(join(UI_DIR, file), "utf8");
			for (const pin of has) {
				expect(source).toContain(pin);
			}
		}
	});

	it("keeps the row separator off the row element", () => {
		const source = readFileSync(join(UI_DIR, "table/table-row.svelte"), "utf8");
		// The row must not carry `border-b` in its own classes. The separator
		// lives on the cells, so the cell's `h-10` is border-box for every row.
		const base = source.match(/"hover:[^"]*"/)?.[0];
		expect(base, "the row's hover class exists").toBeDefined();
		expect(base).not.toContain("border-b");
	});

	it("points the docs at this file as the owner of the exception list", () => {
		for (const doc of DOCS) {
			const source = readFileSync(doc, "utf8");
			expect(source).toContain("tests/unit/ui-overrides.test.ts");
		}
	});
});
