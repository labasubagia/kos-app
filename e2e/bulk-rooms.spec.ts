import { test, expect, type Page } from "@playwright/test";
import { ensureCreds, fillByLabel, login, uniqueName } from "./support/harness";
import { createBuilding, createLocation, gotoApp, setPageSize } from "./support/helpers";
import { dbClient } from "../tests/support/db";

ensureCreds();

/** Every dialog carries its own content slot; the specs address it the same way. */
const dialog = (page: Page) => page.locator("[data-slot=dialog-content]");

// Modelling one location with 3 buildings × 4 rooms used to cost 16 form submissions
// and 16 page navigations, and every room re-decided which building it belonged to
// (#178). These cases walk the child actions that remove the per-room round trip.
test("a location row offers Add building with the location already chosen", async ({ page }) => {
	test.setTimeout(120_000);
	const location = uniqueName("Loc parent");
	const building = uniqueName("Building parent");

	await login(page);
	await createLocation(page, location);

	await gotoApp(page, "/locations");
	await setPageSize(page);
	// The child action lives on the parent row, not only in the toolbar.
	await page
		.locator("tbody tr", { hasText: location })
		.getByRole("link", { name: /Add building/ })
		.click();

	await expect(page).toHaveURL(/buildings\?location=/);
	await expect(dialog(page)).toBeVisible();
	// The location field already holds the row's location: nothing to re-decide.
	await expect(page.locator("#bld-loc")).toContainText(location);
	await fillByLabel(page, "Name", building);
	await dialog(page).getByRole("button", { name: "Create" }).click();
	await expect(page.locator("tbody tr", { hasText: building })).toHaveCount(1);
});

test("a building row offers Add room with the building already chosen", async ({ page }) => {
	test.setTimeout(120_000);
	const location = uniqueName("Loc child");
	const building = uniqueName("Building child");

	await login(page);
	await createLocation(page, location);
	await createBuilding(page, location, building);

	await gotoApp(page, "/buildings");
	await setPageSize(page);
	await page
		.locator("tbody tr", { hasText: building })
		.getByRole("link", { name: /Add room/ })
		.click();

	await expect(page).toHaveURL(/rooms\?building=/);
	await expect(dialog(page)).toBeVisible();
	await expect(page.locator("#room-building")).toContainText(building);
});

test("save and add another models four rooms in one visit", async ({ page }) => {
	test.setTimeout(180_000);
	const location = uniqueName("Loc batch");
	const building = uniqueName("Building batch");
	const rent = "750000";

	await login(page);
	await createLocation(page, location);
	await createBuilding(page, location, building);

	await gotoApp(page, "/buildings");
	await setPageSize(page);
	await page
		.locator("tbody tr", { hasText: building })
		.getByRole("link", { name: /Add room/ })
		.click();
	await expect(page).toHaveURL(/rooms\?building=/);

	await fillByLabel(page, "Name", uniqueName("R"));
	await fillByLabel(page, "Capacity", "1");
	await fillByLabel(page, "Monthly rent", rent);
	await dialog(page).getByRole("button", { name: "Save and add another" }).click();
	await expect(dialog(page).getByRole("button", { name: "Save and add another" })).toBeEnabled();

	const secondary = () => dialog(page).getByRole("button", { name: "Save and add another" });

	for (let n = 2; n <= 4; n += 1) {
		// Still open, still holding building, type, capacity, rent and status - only
		// the name has to be typed again.
		await expect(dialog(page)).toBeVisible();
		// The save has to land first: the fields are disabled while it is in flight and
		// the name box is cleared when it does, so a keystroke typed before that would be
		// wiped - which is exactly what this action is meant to avoid.
		await expect(secondary()).toBeEnabled();
		await expect(page.locator("#room-building")).toContainText(building);
		await expect(page.locator("#room-rent")).toHaveValue(rent);
		await fillByLabel(page, "Name", uniqueName("R"));
		await dialog(page)
			.getByRole("button", { name: n === 4 ? "Create room" : "Save and add another" })
			.click();
	}
	// Closed, not unmounted: bits-ui keeps the content node in the DOM, so "hidden"
	// is the honest assertion and "count 0" would assert the library's internals.
	await expect(dialog(page)).toBeHidden();

	// Never left the page: four rooms cost one navigation, not four.
	await expect(page).toHaveURL(/\/rooms(\?|$)/);

	const c = await dbClient();
	const { data: rooms, error } = await c
		.from("v_rooms_list")
		.select("name, monthly_rent, status")
		.eq("building_name", building);
	expect(error, `read rooms of ${building}: ${error?.message}`).toBeNull();
	expect(rooms?.length, "four rooms in one visit").toBe(4);
	// The rent typed once is what all four carry, and the status stayed at its default.
	expect(rooms?.every((r) => Number(r.monthly_rent) === Number(rent))).toBe(true);
	expect(rooms?.every((r) => r.status === "available")).toBe(true);
});
