import { expect, test } from "./support/fixtures";
import { gotoApp } from "./support/helpers";

test("owner saves the workspace contract defaults", async ({ page }) => {
	await gotoApp(page, "/settings");
	await page.locator("#grace-days").fill("5");
	await page.locator("#late-fee").fill("20000");
	// Wait for the write before reopening the page: the tenant row is saved by a
	// PATCH, and a page opened first can read the previous values — the shape that
	// produced #269. The response is the readiness signal, not a sleep.
	const saved = page.waitForResponse((r) => r.url().includes("/rest/v1/tenants") && r.request().method() === "PATCH");
	await page.getByRole("button", { name: "Save changes" }).click();
	expect((await saved).ok(), "saving the workspace defaults must answer").toBe(true);

	await gotoApp(page, "/settings");
	await expect(page.locator("#grace-days")).toHaveValue("5");
	await expect(page.locator("#late-fee")).toHaveValue("20000");
});
