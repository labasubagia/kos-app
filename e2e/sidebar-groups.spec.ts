import { expect, test, testAsGuest, OWN_TENANT_PASSWORD, type Page } from "./support/fixtures";
import { gotoApp, seedAccount } from "./support/helpers";
import { uiLogin } from "./support/harness";

// The grouping rules — which page sits in which group, that none is missing, which
// group a page opens, and what an admin may see — are `tests/unit/nav.test.ts`,
// because they are data plus a filter and not rendering (#256, #441).
// This spec keeps the things only a browser shows: the heading is a control with
// `aria-expanded`, each list is named by its heading (so a screen reader announces
// "Overview, list, 2 items"), one group is open at a time, and an admin's sidebar
// really has no workspace links.

const nav = (page: Page) => page.locator("#app-sidebar nav");
const heading = (page: Page, name: RegExp | string) => nav(page).getByRole("button", { name });

test("the heading of the open group names its list", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	const overview = heading(page, "Overview");
	await expect(overview).toHaveAttribute("aria-expanded", "true");
	// The count is decoration: a screen reader hears the group name only.
	await expect(overview).toHaveAccessibleName("Overview");

	const headingId = await overview.getAttribute("id");
	expect(headingId).toBeTruthy();
	await expect(nav(page).locator("ul").first()).toHaveAttribute("aria-labelledby", headingId!);
});

test("the group of the current page is the open one", async ({ page }) => {
	await gotoApp(page, "/bills");
	await expect(heading(page, "Money")).toHaveAttribute("aria-expanded", "true");
	await expect(nav(page).getByRole("link", { name: "Expenses" })).toBeVisible();
	// The other groups are closed, so their links are absent — not just hidden.
	await expect(heading(page, "Overview")).toHaveAttribute("aria-expanded", "false");
	await expect(nav(page).getByRole("link", { name: "Dashboard" })).toHaveCount(0);

	await gotoApp(page, "/dashboard");
	await expect(heading(page, "Overview")).toHaveAttribute("aria-expanded", "true");
	await expect(nav(page).getByRole("link", { name: "Dashboard" })).toBeVisible();
	await expect(nav(page).getByRole("link", { name: "Expenses" })).toHaveCount(0);
});

test("a heading opens its group and closes the open one", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	const money = heading(page, "Money");

	await money.click();
	await expect(money).toHaveAttribute("aria-expanded", "true");
	await expect(nav(page).getByRole("link", { name: "Payments" })).toBeVisible();
	await expect(heading(page, "Overview")).toHaveAttribute("aria-expanded", "false");

	// A second click closes it: the reader can put the whole menu away.
	await money.click();
	await expect(money).toHaveAttribute("aria-expanded", "false");
	await expect(nav(page).getByRole("link", { name: "Payments" })).toHaveCount(0);
});

test("the group of the current page keeps its mark while another group is open", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	const overview = heading(page, "Overview");
	const property = heading(page, "Property");
	await expect(overview).toHaveAttribute("data-holds-page", "true");

	await property.click();
	await expect(property).toHaveAttribute("aria-expanded", "true");
	// The mark follows the page, not the open group: otherwise the reader loses
	// track of where they are as soon as they look at another group.
	await expect(overview).toHaveAttribute("data-holds-page", "true");
	await expect(property).not.toHaveAttribute("data-holds-page", "true");
});

// The admin case signs in through the form, so it starts from the signed-out page
// (`testAsGuest`): the owner's session is injected into localStorage on every
// navigation, so it would outlive a sign-out.
testAsGuest("an admin's sidebar offers no workspace pages", async ({ page, own }) => {
	const guest = await seedAccount("nav-admin");
	try {
		// `invite_member` needs an existing account and sends no mail, so the guest is
		// a bare auth user: it can sign in but has never created a workspace.
		const { error } = await own.client.rpc("invite_member", { p_email: guest.email });
		expect(error).toBeNull();

		await uiLogin(page, guest.email, OWN_TENANT_PASSWORD);
		await gotoApp(page, "/dashboard");

		// Open every group, so the check covers the links that a closed group hides.
		for (const name of ["Overview", "Property", "People", "Money"]) {
			await heading(page, name).click();
		}

		// Not just the heading: neither owner-only page may be a link for an admin.
		await expect(heading(page, "Workspace")).toHaveCount(0);
		await expect(nav(page).getByRole("link", { name: "Members" })).toHaveCount(0);
		await expect(nav(page).getByRole("link", { name: "Settings" })).toHaveCount(0);
	} finally {
		await guest.dispose();
	}
});
