import { test, expect } from "@playwright/test";
import { createBuilding, createLocation } from "./support/helpers";
import { ensureCreds, login, uniqueName } from "./support/harness";

ensureCreds();

test("building CRUD round-trip under a fresh location", async ({ page }) => {
	await login(page);
	const location = uniqueName("Loc");
	const name = uniqueName("B");
	await createLocation(page, location);
	await createBuilding(page, location, name);

	// A building with no rooms yet says so instead of showing a percentage.
	await expect(page.locator("tbody tr", { hasText: name })).toContainText("No rooms");

	const row = page.locator("tbody tr", { hasText: name });
	await row.locator('button[title="Delete"]').click();
	// Scope to the table: the success toast also contains the name.
	await expect(row).toHaveCount(0);
});
