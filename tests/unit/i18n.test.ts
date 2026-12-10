// Guards for the message catalogs. `id.ts` is typed against `en.ts`, so a missing
// key is already a `svelte-check` error; these checks cover what the type system
// cannot see: an empty translation, and a `$t("…")` call that names a key nobody
// defined (which renders as the key itself at runtime).
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { en } from "../../src/lib/i18n/en";
import { id } from "../../src/lib/i18n/id";

type Dict = { [key: string]: string | Dict };

/** Every leaf of a catalog as `a.b.c` → value. */
function flatten(dict: Dict, prefix = ""): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(dict)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === "string") out[path] = value;
		else Object.assign(out, flatten(value as Dict, path));
	}
	return out;
}

function sources(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) sources(path, out);
		else if (/\.(svelte|ts)$/.test(path)) out.push(path);
	}
	return out;
}

/** The `{name}` placeholders of a message, sorted so order does not matter. */
function placeholders(message: string): string {
	return (message.match(/\{(\w+)/g) ?? []).toSorted().join(",");
}

const enFlat = flatten(en as unknown as Dict);
const idFlat = flatten(id as unknown as Dict);

/** Remove `{…}` blocks at any depth, so a scan sees only the markup text. */
function stripBraces(source: string): string {
	let out = "";
	let depth = 0;
	for (const ch of source) {
		if (ch === "{") depth += 1;
		else if (ch === "}") depth = Math.max(0, depth - 1);
		else if (depth === 0) out += ch;
	}
	return out;
}

describe("i18n catalogs", () => {
	it("translates every English key", () => {
		const missing = Object.keys(enFlat).filter((key) => !(key in idFlat));
		expect(missing).toEqual([]);
	});

	it("has no extra keys in Indonesian", () => {
		const extra = Object.keys(idFlat).filter((key) => !(key in enFlat));
		expect(extra).toEqual([]);
	});

	it("has no empty message", () => {
		const empty = Object.entries({ ...enFlat, ...idFlat })
			.filter(([, value]) => value.trim() === "")
			.map(([key]) => key);
		expect(empty).toEqual([]);
	});

	it("keeps the same ICU placeholders in both languages", () => {
		// A translation that drops `{period}` loses the value silently, so compare
		// the placeholder names rather than trusting the wording.
		const mismatched = Object.keys(enFlat).filter((key) => placeholders(enFlat[key]) !== placeholders(idFlat[key]));
		expect(mismatched).toEqual([]);
	});

	it("defines every key the code asks for", () => {
		const used = new Set<string>();
		for (const file of sources("src")) {
			if (file.includes("/i18n/")) continue;
			const source = readFileSync(file, "utf8");
			// Static keys only: a template literal (`$t(`status.bill.${x}`)`) cannot be
			// resolved here, and those families are checked by the test below.
			for (const match of source.matchAll(/\$t\(\s*"([\w.]+)"/g)) used.add(match[1]);
		}
		const unknown = [...used].filter((key) => !(key in enFlat));
		expect(unknown).toEqual([]);
	});

	it("resolves the dynamic key families used in templates", () => {
		// `status.bill.*`, `status.room.*`, `status.roomType.*` and `status.method.*`
		// are looked up with a value from the database, so every enum member has to
		// exist or the raw code would leak into the UI.
		const expected = [
			"status.bill.unpaid",
			"status.bill.partial",
			"status.bill.paid",
			"status.room.available",
			"status.room.upcoming",
			"status.room.occupied",
			"status.room.maintenance",
			"status.roomType.regular",
			"status.roomType.vip",
			"status.method.cash",
			"status.method.transfer",
			"status.expense.water",
			"status.expense.electricity",
			"status.expense.maintenance",
			"status.expense.other",
		];
		expect(expected.filter((key) => !(key in enFlat) || !(key in idFlat))).toEqual([]);
	});

	it("renders no user-visible word from a literal in a route or component", () => {
		// The invariant: a word in a markup text node must come from the catalog
		// through `$t`. The scan strips comments, script and style blocks and `{…}`
		// expressions, then flags a text node that still holds a word. It reads only
		// `.svelte` markup, and the generated `src/lib/components/ui/` is out of scope.
		const offenders: string[] = [];
		for (const file of [...sources("src/routes"), ...sources("src/lib/components")]) {
			if (!file.endsWith(".svelte") || /[/\\]ui[/\\]/.test(file)) continue;
			let markup = readFileSync(file, "utf8");
			markup = markup.replace(/<!--[\s\S]*?-->/g, " ");
			markup = markup.replace(/<script[^>]*>[\s\S]*?<\/script>/g, " ");
			markup = markup.replace(/<style[^>]*>[\s\S]*?<\/style>/g, " ");
			markup = stripBraces(markup).replace(/&[a-zA-Z]+;/g, " ");
			for (const match of markup.matchAll(/>([^<>]+)</g)) {
				if (/[A-Za-z]{2,}/.test(match[1])) {
					offenders.push(`${file}: ${match[1].trim().replace(/\s+/g, " ").slice(0, 60)}`);
				}
			}
		}
		expect(offenders).toEqual([]);
	});
});
