import { expect, testAsGuest, OWN_TENANT_PASSWORD } from "./support/fixtures";
import { APP_SHELL, expectAppShell, uiLogin } from "./support/harness";

// A real form sign-in, so this file opts out of the pre-authenticated `page` the
// other specs get: the account is the tenant the fixture created for the test.
testAsGuest("owner signs in and sees dashboard", { tag: "@smoke" }, async ({ page, own }) => {
	await uiLogin(page, own.email, OWN_TENANT_PASSWORD);
	await expect(page).toHaveURL(/dashboard/);
	await expectAppShell(page);
	await expect(page.locator(APP_SHELL)).toBeVisible();
	// The copy no longer calls the boarding house a "workspace" (#181). The old case
	// pinned "Owner Workspace" - which was the footer's role plus that word, not the
	// tenant's name, and the name differs per environment, so it is deliberately not
	// asserted here.
	await expect(page.locator("body")).not.toContainText("workspace");
});
