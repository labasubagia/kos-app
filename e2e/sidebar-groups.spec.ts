import { expect, test, testAsGuest, OWN_TENANT_PASSWORD, type Page } from "./support/fixtures";
import { gotoApp, seedAccount } from "./support/helpers";
import { uiLogin } from "./support/harness";

// The grouping rules — which page sits in which group, that none is missing, and
// what an admin may see — are `tests/unit/nav.test.ts`, because they are data plus
// a filter and not rendering. This spec keeps the two things only a browser shows:
// each list is named by its heading (so a screen reader announces "Overview, list,
// 2 items"), and an admin's sidebar really has no workspace links.

const nav = (page: Page) => page.locator("#app-sidebar nav");

test("each nav list is named by its heading", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	const group = nav(page).locator("div").first();
	await expect(group.locator("p")).toHaveText(/Overview/i);

	const headingId = await group.locator("p").getAttribute("id");
	expect(headingId).toBeTruthy();
	await expect(group.locator("ul")).toHaveAttribute("aria-labelledby", headingId!);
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

		// Not just the heading: neither owner-only page may be a link for an admin.
		await expect(nav(page).getByRole("link", { name: "Members" })).toHaveCount(0);
		await expect(nav(page).getByRole("link", { name: "Settings" })).toHaveCount(0);
	} finally {
		await guest.dispose();
	}
});
