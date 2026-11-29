import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { gotoApp } from "./support/helpers";
import { ensureCreds, login, uniqueName } from "./support/harness";

ensureCreds();

/**
 * Regression for the last-request-wins guard on the list loaders. The first
 * list fetch is held and served *after* a create, replaying the pre-create
 * snapshot: without the guard that stale payload overwrites the fresh list and
 * the row the user just created disappears.
 */
test("a late list response cannot overwrite a row created after it", async ({ page }) => {
	await login(page);
	const name = uniqueName("Stale");
	const db = await dbClient();

	let held = false;
	await page.route("**/rest/v1/locations?*", async (route) => {
		if (route.request().method() !== "GET" || held) return route.continue();
		held = true;
		const stale = await route.fetch(); // snapshot taken before the insert
		await new Promise((resolve) => setTimeout(resolve, 5_000));
		await route.fulfill({ response: stale }); // ... and delivered after it
	});

	try {
		await gotoApp(page, "/locations");
		await page.getByRole("button", { name: "Add location" }).click();
		await page.locator("[data-slot=dialog-content] input[placeholder]").fill(name);
		await page.locator("[data-slot=dialog-content] button", { hasText: "Create" }).click();

		const row = page.locator("tbody tr", { hasText: name });
		await expect(row).toHaveCount(1);

		// The stale response lands in this window; the guard must ignore it.
		await page.waitForTimeout(7_000);
		await expect(row).toHaveCount(1);
		await expect(page.getByText("Loading…")).toHaveCount(0);
	} finally {
		await db.from("locations").delete().eq("name", name);
	}
});
