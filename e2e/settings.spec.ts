import { expect, test } from "./support/fixtures";
import { gotoApp } from "./support/helpers";

test("owner saves the workspace contract defaults", async ({ page }) => {
	await gotoApp(page, "/settings");
	await page.locator("#grace-days").fill("5");
	await page.locator("#late-fee").fill("20000");
	await page.getByRole("button", { name: "Save changes" }).click();

	await gotoApp(page, "/settings");
	await expect(page.locator("#grace-days")).toHaveValue("5");
	await expect(page.locator("#late-fee")).toHaveValue("20000");
});
