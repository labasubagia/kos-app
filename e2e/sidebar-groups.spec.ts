import { expect, test, testAsGuest, OWN_TENANT_PASSWORD, type Page } from "./support/fixtures";
import { gotoApp, seedAccount } from "./support/helpers";
import { uiLogin } from "./support/harness";

// The sidebar groups its pages by domain (#256): what the workspace reports, what
// it owns, who lives in it, what money moves, and the workspace itself. Two things
// are easy to break while editing the list - a page dropped from every group, and
// the heading left behind after its links are hidden for an admin - so both are
// pinned here. Heading text is uppercased by CSS, and Playwright reads `innerText`,
// so the labels are compared case-insensitively.
const OWNER_GROUPS: [string, string[]][] = [
	["Overview", ["Dashboard", "Finance"]],
	["Property", ["Locations", "Buildings", "Rooms", "Timeline"]],
	["People", ["Renters", "Contracts"]],
	["Money", ["Bills", "Payments", "Expenses"]],
	["Workspace", ["Members", "Settings"]],
];

const nav = (page: Page) => page.locator("#app-sidebar nav");

/** The group block whose heading is `name` (a group counts once, not per link). */
const group = (page: Page, name: string) =>
	nav(page)
		.locator("div")
		.filter({ has: page.locator("p", { hasText: name }) });

test("sidebar groups the pages and names each list", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	await expect(nav(page).locator("div")).toHaveCount(OWNER_GROUPS.length);

	for (const [name, links] of OWNER_GROUPS) {
		const block = group(page, name);
		await expect(block.locator("p")).toHaveText(new RegExp(name, "i"));
		await expect(block.locator("a")).toHaveText(links);
		// The list is named by its heading, so a screen reader announces
		// "Overview, list, 2 items" instead of one anonymous list of 13 links.
		const headingId = await block.locator("p").getAttribute("id");
		expect(headingId).toBeTruthy();
		await expect(block.locator("ul")).toHaveAttribute("aria-labelledby", headingId!);
	}
});

// The admin case signs in through the form, so it starts from the signed-out page
// (`testAsGuest`) rather than the pre-authenticated one: the owner's session is
// injected into localStorage on every navigation, so it would outlive a sign-out.
testAsGuest("an admin sees no workspace group", async ({ page, own }) => {
	const guest = await seedAccount("nav-admin");
	try {
		// `invite_member` needs an existing account and sends no mail, so the guest is
		// a bare auth user: it can sign in but has never created a workspace.
		const { error } = await own.client.rpc("invite_member", { p_email: guest.email });
		expect(error).toBeNull();

		await uiLogin(page, guest.email, OWN_TENANT_PASSWORD);
		await gotoApp(page, "/dashboard");

		await expect(nav(page).locator("div")).toHaveCount(OWNER_GROUPS.length - 1);
		await expect(nav(page).locator("p")).toHaveText(OWNER_GROUPS.slice(0, -1).map(([name]) => new RegExp(name, "i")));
		// Not just the heading: neither owner-only page may be a link for an admin.
		await expect(nav(page).getByRole("link", { name: "Members" })).toHaveCount(0);
		await expect(nav(page).getByRole("link", { name: "Settings" })).toHaveCount(0);
	} finally {
		await guest.dispose();
	}
});
