import { expect, test } from "./support/fixtures";
import { gotoApp, seedAccount } from "./support/helpers";

// `invite_member` requires an existing account and sends no mail, so the invitee
// here is a bare auth account (created with the service role, no tenant). An
// account made by `ownTenantClient` already owns a workspace and the one-
// membership rule would reject the invite.
test("owner invites an admin by email and removes them", async ({ page, own }) => {
	const guest = await seedAccount("member-guest");
	try {
		await test.step("invite the account by email", async () => {
			await gotoApp(page, "/members");
			await page.locator("#invite-email").fill(guest.email);
			await page.getByRole("button", { name: "Invite" }).click();
			await expect(page.locator("tbody tr", { hasText: guest.email })).toContainText("admin");
		});

		await test.step("remove the invited admin", async () => {
			await page.getByRole("button", { name: `Remove ${guest.email}` }).click();
			await expect(page.locator("tbody tr", { hasText: guest.email })).toHaveCount(0);
		});

		await test.step("the owner row has no remove control", async () => {
			await expect(page.locator("tbody tr", { hasText: own.email })).toBeVisible();
			await expect(page.getByRole("button", { name: `Remove ${own.email}` })).toHaveCount(0);
		});
	} finally {
		await guest.dispose();
	}
});
