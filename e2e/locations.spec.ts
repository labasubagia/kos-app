import { test, expect } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, seedRoom, setPageSize } from "./support/helpers";

// Location CRUD is one of the few flows worth driving through the forms; the
// hierarchy case below asserts what the lists render, so its rows are inserted
// through PostgREST instead of four more form submissions.
test("location CRUD round-trip", async ({ page }) => {
	const name = uniqueName("L");
	await gotoApp(page, "/locations");
	await page.getByRole("button", { name: "Add location" }).click();
	await dialog(page).locator("input[placeholder]").fill(name);
	await dialog(page).getByRole("button", { name: "Create" }).click();
	await expect(page.getByText(name)).toBeVisible();

	const row = page.locator("tbody tr", { hasText: name });
	await row.getByRole("button", { name: "Delete", exact: true }).click();
	// Scope to the table: the success toast also contains the name.
	await expect(row).toHaveCount(0);
});

test("hierarchy: one tenant can hold multiple locations; building→room resolves under each", async ({ page, own }) => {
	const loc1 = uniqueName("LocA");
	const loc2 = uniqueName("LocB");
	const bld = uniqueName("Bld");
	const room = uniqueName("Rm");

	// Both locations belong to the same (per-test) tenant; the second one carries
	// the building and room whose labels the lists must resolve.
	const c = own.client;
	await seedRoom(c, { location: loc1, building: uniqueName("BldA"), room: uniqueName("RmA"), rent: "500000" });
	await seedRoom(c, { location: loc2, building: bld, room, rent: "500000" });

	await gotoApp(page, "/locations");
	await setPageSize(page);
	await expect(page.getByText(loc1)).toBeVisible();
	await expect(page.getByText(loc2)).toBeVisible();

	// Every location row carries its occupancy: a fresh location with one room and
	// no contract sits at 0%.
	const locRow = page.locator("tbody tr", { hasText: loc2 });
	await expect(locRow.getByTestId("occupancy-cell")).toHaveAttribute("data-pct", "0");
	await expect(locRow.getByTestId("occupancy-cell")).toContainText("0%");

	await gotoApp(page, "/rooms");
	await setPageSize(page);
	const row = page.locator("tbody tr", { hasText: room });
	await expect(row.getByText(bld)).toBeVisible();
	await expect(row.getByText(loc2)).toBeVisible();
	await expect(row.getByText("available")).toBeVisible();
});
