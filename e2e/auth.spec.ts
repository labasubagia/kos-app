import { expect, testAsGuest, OWN_TENANT_PASSWORD } from "./support/fixtures";
import { APP_SHELL, expectAppShell, uiLogin, waitForHydratedForm } from "./support/harness";

// A real form sign-in, so this file opts out of the pre-authenticated `page` the
// other specs get: the account is the tenant the fixture created for the test.
testAsGuest("owner signs in and sees dashboard", async ({ page, own }) => {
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

// A failed sign-in must not navigate or persist a session: the browser is still
// on /login after the error, and no tenant can be read from a stale credential.
testAsGuest("a wrong password is rejected without a session", async ({ page, own }) => {
	await page.goto("/login");
	await waitForHydratedForm(page);
	await page.locator('input[type="email"]').fill(own.email);
	await page.locator('input[type="password"]').fill("definitely-not-the-password");
	await page.getByRole("button", { name: "Sign in" }).click();

	await expect(page.getByText(/invalid login credentials/i)).toBeVisible();
	await expect(page).toHaveURL(/\/login/);
	const authKeys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("auth-token")));
	expect(authKeys).toHaveLength(0);
});
