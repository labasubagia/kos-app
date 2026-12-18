// The sidebar's two rules, decided without a browser: which page sits in which
// group (and that none is silently dropped), and what an admin may see.
//
// The last case matters more than it looks: the layout renders the labels through
// `$t(item.labelKey)`, which `tests/unit/i18n.test.ts` cannot resolve — it only
// reads static `$t("…")` calls. Moving the keys into `$lib/nav` would therefore
// have taken them out of the catalog guard entirely, so they are checked here.
import { describe, expect, it } from "vitest";
import { en } from "../../src/lib/i18n/en";
import { groupOfRoute, navGroups, visibleNavGroups, type NavGroup } from "../../src/lib/nav";

type Dict = { [key: string]: string | Dict };

/** Every leaf of the catalog as `a.b.c` → message. */
function flatten(dict: Dict, prefix = ""): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(dict)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === "string") out[path] = value;
		else Object.assign(out, flatten(value as Dict, path));
	}
	return out;
}

const catalog = flatten(en as unknown as Dict);
const routes = navGroups.flatMap((group) => group.items.map((item) => item.route));

describe("sidebar groups", () => {
	it("lists every page exactly once", () => {
		expect(routes.toSorted()).toEqual([...new Set(routes)].toSorted());
		expect(routes).toHaveLength(13);
	});

	it("keeps each group short enough to scan", () => {
		// The layout's rule: at most four items per heading, so no heading costs more
		// than one line. A fifth page belongs in a new group, not at the bottom.
		for (const group of navGroups) expect(group.items.length).toBeLessThanOrEqual(4);
	});

	it("names every group and page from the catalog", () => {
		const keys = navGroups.flatMap((group) => [group.labelKey, ...group.items.map((item) => item.labelKey)]);
		expect(keys.filter((key) => !(key in catalog))).toEqual([]);
		// A duplicate label key renders two pages with the same name in the sidebar.
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("marks only the workspace's own pages as owner-only", () => {
		const ownerOnly = navGroups.flatMap((group) =>
			group.items.filter((item) => item.ownerOnly).map((item) => item.route),
		);
		expect(ownerOnly).toEqual(["members", "settings"]);
	});
});

/** A `matches` callback for `groupOfRoute` that is true for one route. */
const page = (route: string) => (candidate: string) => candidate === route;

describe("groupOfRoute", () => {
	it("names the group that holds the page", () => {
		expect(groupOfRoute(navGroups, page("rooms"))).toBe("app.nav.group.property");
		expect(groupOfRoute(navGroups, page("settings"))).toBe("app.nav.group.workspace");
	});

	it("opens the first group when two hold the page", () => {
		// A duplicate route is a defect of the list, but the rule must still answer
		// one group: two open groups are the height the sidebar cannot afford.
		const twice: NavGroup[] = [
			{ labelKey: "a", items: [{ route: "bills", labelKey: "x" }] },
			{ labelKey: "b", items: [{ route: "bills", labelKey: "y" }] },
		];
		expect(groupOfRoute(twice, page("bills"))).toBe("a");
	});

	it("answers null when no group holds the page", () => {
		expect(groupOfRoute(navGroups, page("login"))).toBeNull();
		expect(groupOfRoute([], page("dashboard"))).toBeNull();
	});

	it("answers null for a group the role filter removed", () => {
		const admin = visibleNavGroups(navGroups, "admin");
		expect(groupOfRoute(admin, page("settings"))).toBeNull();
	});
});

describe("visibleNavGroups", () => {
	const minimal: NavGroup[] = [
		{ labelKey: "a", items: [{ route: "dashboard", labelKey: "x" }] },
		{
			labelKey: "b",
			items: [
				{ route: "bills", labelKey: "y" },
				{ route: "members", labelKey: "z", ownerOnly: true },
			],
		},
		{ labelKey: "c", items: [{ route: "settings", labelKey: "w", ownerOnly: true }] },
	];

	it("gives an owner every group, unfiltered", () => {
		expect(visibleNavGroups(navGroups, "owner")).toEqual(navGroups);
	});

	it("drops the owner-only pages for an admin, and the heading left empty", () => {
		expect(visibleNavGroups(minimal, "admin").map((group) => group.labelKey)).toEqual(["a", "b"]);
		// The group whose only page was owner-only disappears with it: a heading over
		// nothing is a dead end in the list.
		const admin = visibleNavGroups(minimal, "admin").find((group) => group.labelKey === "b");
		expect(admin?.items.map((item) => item.route)).toEqual(["bills"]);
	});

	it("treats a role that has not loaded yet as not owner", () => {
		// The links appear when the session resolves; until then an owner must not see
		// pages an admin could not open.
		for (const role of [null, undefined, "", "admin"]) {
			expect(visibleNavGroups(navGroups, role).map((group) => group.labelKey)).not.toContain("app.nav.group.workspace");
		}
	});

	it("returns a copy, so a filtered list cannot mutate the source", () => {
		visibleNavGroups(minimal, "admin");
		expect(minimal[1].items).toHaveLength(2);
	});
});
