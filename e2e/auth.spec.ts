import { test, expect } from "@playwright/test";
import { ensureCreds, login } from "./support/harness";

ensureCreds();

test("owner signs in and sees dashboard", async ({ page }) => {
	await login(page);
	await expect(page).toHaveURL(/dashboard/);
	// The sidebar names the boarding house. It used to read "Owner Workspace" - the
	// role plus the schema's word for the house - and #181 removed that word, so the
	// assertion follows the copy instead of pinning the old string. The role stays in
	// the DOM as lowercase `owner`; `capitalize` is CSS, not text.
	await expect(page.getByText("E2E Tenant").first()).toBeVisible();
	await expect(page.locator("body")).not.toContainText("workspace");
});
