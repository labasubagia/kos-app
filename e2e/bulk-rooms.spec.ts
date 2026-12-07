import { test, expect } from "./support/fixtures";
import { dialog, fillByLabel, selectOption, uniqueName } from "./support/harness";
import { createBuilding, createLocation, gotoApp, seedRoom, setPageSize } from "./support/helpers";

// Modelling one location with 3 buildings × 4 rooms used to cost 16 form submissions
// and 16 page navigations, and every room re-decided which building it belonged to
// (#178). These cases walk the child actions that remove the per-room round trip.
test("a location row offers Add building with the location already chosen", async ({ page }) => {
	const location = uniqueName("Loc parent");
	const building = uniqueName("Building parent");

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
	const location = uniqueName("Loc child");
	const building = uniqueName("Building child");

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

test("save and add another models four rooms in one visit", async ({ page, own }) => {
	const location = uniqueName("Loc batch");
	const building = uniqueName("Building batch");
	const rent = "750000";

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

	const c = own.client;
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

async function openRoomRun(page: import("@playwright/test").Page, building: string, pattern = "A-101") {
	await gotoApp(page, "/rooms");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add room" }).click();
	await selectOption(page, "Building", building);
	await page.getByRole("button", { name: "Create a run…" }).click();
	await page.locator("#room-name").fill(pattern);
	await page.locator("#room-run-count").fill("12");
	await fillByLabel(page, "Capacity", "1");
	await fillByLabel(page, "Monthly rent", "750000");
}

test("one submit creates a run of twelve rooms", async ({ page, own }) => {
	const location = uniqueName("Loc run");
	const building = uniqueName("Building run");
	await createLocation(page, location);
	await createBuilding(page, location, building);
	await openRoomRun(page, building);

	await expect(page.getByTestId("room-run-preview")).toContainText("A-101 … A-112");
	await dialog(page).getByRole("button", { name: "Create rooms" }).click();
	// The dialog closes when the run is done; the rows below are the proof that it
	// wrote them. The toast is not: its copy changes and it dismisses itself.
	await expect(dialog(page)).toBeHidden({ timeout: 20_000 });

	const { data: rooms, error } = await own.client
		.from("v_rooms_list")
		.select("name, monthly_rent")
		.eq("building_name", building)
		.order("name");
	expect(error, `read rooms of ${building}: ${error?.message}`).toBeNull();
	expect(rooms?.map((room) => room.name)).toEqual(Array.from({ length: 12 }, (_, index) => `A-${String(101 + index)}`));
	expect(rooms?.every((room) => Number(room.monthly_rent) === 750000)).toBe(true);
	await setPageSize(page);
	await expect(page.locator("tbody tr")).toHaveCount(12);
});

test("a run stops before inserting when a name exists in that building", async ({ page, own }) => {
	const location = uniqueName("Loc run conflict");
	const building = uniqueName("Building run conflict");
	await seedRoom(own.client, { location, building, room: "A-105", rent: "750000" });
	await openRoomRun(page, building);

	await dialog(page).getByRole("button", { name: "Create rooms" }).click();
	await expect(page.getByText("These room names already exist in this building: A-105.")).toBeVisible();
	await expect(dialog(page)).toBeVisible();

	const { data: rooms, error } = await own.client.from("v_rooms_list").select("name").eq("building_name", building);
	expect(error, `read rooms of ${building}: ${error?.message}`).toBeNull();
	expect(rooms?.map((room) => room.name)).toEqual(["A-105"]);
});

test("a partial run names the room the constraint rejected", async ({ page, own }) => {
	const location = uniqueName("Loc partial");
	const targetBuilding = uniqueName("Building target");
	await createLocation(page, location);
	await createBuilding(page, location, targetBuilding);
	// Six names fit varchar(100); 1000 and up are one character too long. The
	// run must report the six that landed and name the six the length check rejected.
	const pattern = `${"R".repeat(97)}994`;
	await openRoomRun(page, targetBuilding, pattern);

	await dialog(page).getByRole("button", { name: "Create rooms" }).click();
	await expect(page.getByText("Created 6 of 12 rooms")).toBeVisible({ timeout: 20_000 });
	const report = page.locator("[data-sonner-toast]").filter({ hasText: "Created 6 of 12 rooms" });
	const reportText = await report.innerText();
	for (const n of [994, 995, 996, 997, 998, 999]) expect(reportText).toContain(`${pattern.slice(0, -3)}${n}`);
	for (const n of [1000, 1001, 1002, 1003, 1004, 1005]) expect(reportText).toContain(`${pattern.slice(0, -3)}${n}`);

	const { data: rooms, error } = await own.client
		.from("v_rooms_list")
		.select("name")
		.eq("building_name", targetBuilding)
		.order("name");
	expect(error, `read rooms of ${targetBuilding}: ${error?.message}`).toBeNull();
	expect(rooms?.length).toBe(6);
	expect(rooms?.some((room) => room.name.endsWith("1000"))).toBe(false);
});
