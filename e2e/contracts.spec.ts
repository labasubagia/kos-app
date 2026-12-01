import { test, expect } from "@playwright/test";
import { ensureCreds, fillByLabel, login, selectOption, uniqueName } from "./support/harness";
import { createBuilding, createLocation, createRenter, createRoom, gotoApp, pickDate } from "./support/helpers";

ensureCreds();

const setup = async (page: import("@playwright/test").Page) => {
	const location = uniqueName("Loc");
	const building = uniqueName("Bld");
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	await login(page);
	await createLocation(page, location);
	await createBuilding(page, location, building);
	await createRoom(page, { building, name: room, rent: "500000" });
	await createRenter(page, renter);
	return { location, building, room, renter };
};

test("comboboxes render names, not uuids, in the check-in dialog", async ({ page }) => {
	test.setTimeout(120_000);
	const { room, renter } = await setup(page);

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dialog = page.locator("[data-slot=dialog-content]");
	const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/;

	await selectOption(page, "Renter", renter);
	const renterTrigger = dialog.locator("[data-slot=combobox-trigger]", { hasText: renter }).first();
	await expect(renterTrigger).toHaveText(renter);
	await expect(renterTrigger).not.toHaveText(uuid);

	await selectOption(page, "Room", room);
	const roomTrigger = dialog.locator("[data-slot=combobox-trigger]", { hasText: room }).first();
	await expect(roomTrigger).toContainText(room);
	await expect(roomTrigger).not.toHaveText(uuid);
});

test("check-in fills the monthly rent when a room is picked", async ({ page }) => {
	test.setTimeout(120_000);
	const { room, renter } = await setup(page);

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dialog = page.locator("[data-slot=dialog-content]");
	await selectOption(page, "Renter", renter);
	await selectOption(page, "Room", room);
	await expect(dialog.locator("#ci-rent")).toHaveValue("500000");
});

test("check-in uses a calendar date picker fed end-to-end", async ({ page }) => {
	test.setTimeout(120_000);
	const { room, renter } = await setup(page);

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dialog = page.locator("[data-slot=dialog-content]");
	const startTrigger = dialog.locator("[data-slot=date-picker-trigger]").first();
	await expect(startTrigger).toContainText("Select start date");

	const start = new Date();
	await pickDate(page, startTrigger, start);
	await expect(startTrigger).not.toContainText("Select start date");

	await selectOption(page, "Renter", renter);
	await selectOption(page, "Room", room);
	await fillByLabel(page, "Monthly rent", "500000");
	await dialog.getByRole("button", { name: "Check in" }).click();

	const row = page.locator("tbody tr", { hasText: renter });
	await expect(row.getByText("Active")).toBeVisible();
	const iso = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
	await expect(row).toContainText(iso);
});

test("check-in narrows the room list by the chosen building", async ({ page }) => {
	test.setTimeout(150_000);
	const { location, building, room } = await setup(page);

	// A second building in the same location keeps the assertion about the
	// building picker alone (not about the location picker).
	const otherBuilding = uniqueName("Bld2");
	const otherRoom = uniqueName("Rm2");
	await createBuilding(page, location, otherBuilding);
	await createRoom(page, { building: otherBuilding, name: otherRoom, rent: "600000" });

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dialog = page.locator("[data-slot=dialog-content]");

	await selectOption(page, "Building", building);
	await expect(dialog.locator("#ci-building")).toContainText(building);

	await dialog.locator("#ci-room").click();
	// Closed popovers stay mounted, so scope the assertion to the open list.
	const roomItems = page.locator("[data-slot=popover-content][data-state=open] [role=option]");
	await expect(roomItems).toHaveCount(1);
	await expect(roomItems.first()).toContainText(room);
	await expect(roomItems.first()).not.toContainText(otherRoom);
});
