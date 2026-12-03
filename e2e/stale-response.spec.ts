import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { gotoApp, setPageSize } from "./support/helpers";
import { ensureCreds, expectStableFor, login, uniqueName } from "./support/harness";

ensureCreds();

/**
 * Regression for the last-request-wins guard on the list loaders.
 *
 * The first list fetch is captured, held, and served *after* a create, replaying
 * the pre-create snapshot. Without the guard that stale payload overwrites the
 * fresh list and the row the user just created disappears. Verified to fail when
 * the guard is removed from the loader.
 */
test("a late list response cannot overwrite a row created after it", async ({ page }) => {
	test.setTimeout(90_000);
	await login(page);
	const name = uniqueName("Stale");
	const db = await dbClient();

	let held = false;
	let staleDelivered = false;

	await page.route("**/rest/v1/v_locations_list?*", async (route) => {
		if (route.request().method() !== "GET" || held) return route.continue();
		held = true;
		const stale = await route.fetch(); // snapshot taken before the insert
		await new Promise((resolve) => setTimeout(resolve, 5_000));
		await route.fulfill({ response: stale }); // ... and delivered after it
		staleDelivered = true;
	});

	try {
		await gotoApp(page, "/locations");
		await setPageSize(page);
		await page.getByRole("button", { name: "Add location" }).click();
		await page.locator("[data-slot=dialog-content] input[placeholder]").fill(name);
		await page.locator("[data-slot=dialog-content] button", { hasText: "Create" }).click();

		const row = page.locator("tbody tr", { hasText: name });
		await expect(row).toHaveCount(1);

		// Wait until the stale payload has actually been handed to the page, then keep
		// asserting while the client applies it: the row must still be there.
		await expect.poll(() => staleDelivered, { timeout: 15_000 }).toBe(true);
		await expectStableFor(row, 1_000);
		await expect(row).toHaveCount(1);
	} finally {
		await db.from("locations").delete().eq("name", name);
	}
});
