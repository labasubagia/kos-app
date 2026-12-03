import { test, expect } from "@playwright/test";
import { APP_SHELL, ensureCreds, login } from "./support/harness";

ensureCreds();

test("owner signs in and sees dashboard", { tag: "@smoke" }, async ({ page }) => {
	await login(page);
	await expect(page).toHaveURL(/dashboard/);
	await expect(page.locator(APP_SHELL)).toBeVisible();
	// The copy no longer calls the boarding house a "workspace" (#181). The old case
	// pinned "Owner Workspace" - which was the footer's role plus that word, not the
	// tenant's name, and the name differs per environment ("CI Tenant" in CI, "E2E
	// Tenant" on staging), so it is deliberately not asserted here.
	await expect(page.locator("body")).not.toContainText("workspace");
});
