// The sidebar's pages, grouped by the domain they belong to (#256): what the
// workspace reports, what it owns, who lives in it, what money moves, and the
// workspace itself. Each group holds at most four items, so no heading costs more
// than one line of scanning.
//
// The sidebar shows one group at a time (#441). A list of 13 links is taller than
// the window on a laptop screen, so the reader had to scroll to reach the last
// group. One open group keeps the list short at every window height: five
// headings plus at most four links.
//
// The data, the role filter and the open-group rule live here, away from the
// layout, because they are rules rather than rendering: which page sits in which
// group, what an admin may see, and which group a page opens.
// `tests/unit/nav.test.ts` proves all three without a browser; the icons stay in
// the layout, so this module has no component imports and stays cheap to load.
import type { Path } from "$app/types";

export interface NavItem {
	/** A route id resolved against the app's base path. */
	route: Path;
	/** The catalog key for the label — never a literal, so a language switch is live. */
	labelKey: string;
	/** Owner-only pages: the workspace's members and settings. */
	ownerOnly?: boolean;
}

export interface NavGroup {
	labelKey: string;
	items: NavItem[];
}

export const navGroups: NavGroup[] = [
	{
		labelKey: "app.nav.group.overview",
		items: [
			{ route: "dashboard", labelKey: "app.nav.dashboard" },
			{ route: "finance", labelKey: "app.nav.finance" },
		],
	},
	{
		labelKey: "app.nav.group.property",
		items: [
			{ route: "locations", labelKey: "app.nav.locations" },
			{ route: "buildings", labelKey: "app.nav.buildings" },
			{ route: "rooms", labelKey: "app.nav.rooms" },
			{ route: "timeline", labelKey: "app.nav.timeline" },
		],
	},
	{
		labelKey: "app.nav.group.people",
		items: [
			{ route: "renters", labelKey: "app.nav.renters" },
			{ route: "contracts", labelKey: "app.nav.contracts" },
		],
	},
	{
		labelKey: "app.nav.group.money",
		items: [
			{ route: "bills", labelKey: "app.nav.bills" },
			{ route: "payments", labelKey: "app.nav.payments" },
			{ route: "expenses", labelKey: "app.nav.expenses" },
		],
	},
	{
		labelKey: "app.nav.group.workspace",
		items: [
			{ route: "members", labelKey: "app.nav.members", ownerOnly: true },
			{ route: "settings", labelKey: "app.nav.settings", ownerOnly: true },
		],
	},
];

/**
 * The groups a role may see.
 *
 * An admin sees the workspace group empty, and a heading over nothing is a dead
 * end in the list, so empty groups are dropped rather than rendered. A role that
 * has not loaded yet is treated as "not owner": the links appear when the
 * session resolves, instead of flashing pages the visitor may not open.
 */
export function visibleNavGroups(groups: NavGroup[], role: string | null | undefined): NavGroup[] {
	return groups
		.map((group) => ({
			...group,
			items: group.items.filter((item) => !item.ownerOnly || role === "owner"),
		}))
		.filter((group) => group.items.length > 0);
}

/**
 * The group that holds the page the reader is on.
 *
 * The sidebar opens this group and closes the others, so the menu shows the links
 * around the current page. A null answer means no group holds the page — a route
 * outside the sidebar, or a group that the role filter removed — and the sidebar
 * then starts with every group closed.
 *
 * `matches` is passed in rather than the URL: the layout compares the route
 * against the base-prefixed pathname, and a rule that took a string would have to
 * repeat that comparison in the test.
 */
export function groupOfRoute(groups: NavGroup[], matches: (route: Path) => boolean): string | null {
	for (const group of groups) {
		if (group.items.some((item) => matches(item.route))) return group.labelKey;
	}
	return null;
}
