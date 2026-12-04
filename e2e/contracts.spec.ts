import { test, expect, type OwnTenant } from "./support/fixtures";
import { dialog, selectOption, uniqueName } from "./support/harness";
import { isoDate } from "../tests/support/dates";
import { gotoApp, pickDate, seedRenter, seedRoom } from "./support/helpers";

// The check-in dialog is the only path from a free room to an active contract, and
// its pickers are where the regression in #178 lived: the comboboxes rendered the
// room/renter uuid instead of the name. Fixtures are inserted through PostgREST
// (a `seedRoom` call is ~0.1 s, the same rows through four forms are ~18 s), so
// each case spends its budget on the dialog, not on re-testing CRUD.

/** A free room and a renter with no contract, ready for the check-in dialog. */
async function seedFreeRoomAndRenter(own: OwnTenant) {
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	await seedRoom(own.client, { location: uniqueName("Loc"), building: uniqueName("Bld"), room, rent: "500000" });
	await seedRenter(own.client, { name: renter });
	return { room, renter };
}

test("check-in dialog shows names, prefills the rent and books a calendar start date", async ({ page, own }) => {
	const { room, renter } = await seedFreeRoomAndRenter(own);

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dlg = dialog(page);
	const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/;

	await test.step("comboboxes render names, not uuids", async () => {
		await selectOption(page, "Renter", renter);
		const renterTrigger = dlg.locator("[data-slot=combobox-trigger]", { hasText: renter }).first();
		await expect(renterTrigger).toHaveText(renter);
		await expect(renterTrigger).not.toHaveText(uuid);

		await selectOption(page, "Room", room);
		const roomTrigger = dlg.locator("[data-slot=combobox-trigger]", { hasText: room }).first();
		await expect(roomTrigger).toContainText(room);
		await expect(roomTrigger).not.toHaveText(uuid);
	});

	await test.step("picking a room fills the monthly rent", async () => {
		await expect(dlg.locator("#ci-rent")).toHaveValue("500000");
	});

	await test.step("the start date comes from the calendar and the row lands active", async () => {
		const startTrigger = dlg.locator("[data-slot=date-picker-trigger]").first();
		await expect(startTrigger).toContainText("Select start date");
		// The business day as a local civil date: the picker labels its cells with the
		// local calendar, and the assertion names the same YYYY-MM-DD string, so the
		// test does not depend on the runner's zone (#224).
		const startIso = isoDate();
		const [y, m, d] = startIso.split("-").map(Number);
		const start = new Date(y, m - 1, d, 12);
		await pickDate(page, startTrigger, start);
		await expect(startTrigger).not.toContainText("Select start date");

		await dlg.getByRole("button", { name: "Check in" }).click();
		const row = page.locator("tbody tr", { hasText: renter });
		await expect(row.getByText("Active")).toBeVisible();
		await expect(row).toContainText(startIso);
	});
});

test("check-in narrows the room list by the chosen building", async ({ page, own }) => {
	const location = uniqueName("Loc");
	const building = uniqueName("Bld");
	const room = uniqueName("Rm");
	const otherBuilding = uniqueName("Bld2");
	const otherRoom = uniqueName("Rm2");
	const renter = uniqueName("Rnt");

	// A second building in the same location keeps the assertion about the
	// building picker alone (not about the location picker).
	const c = own.client;
	const { locationId } = await seedRoom(c, { location, building, room, rent: "500000" });
	await seedRoom(c, { location, building: otherBuilding, room: otherRoom, rent: "600000", locationId });
	await seedRenter(c, { name: renter });

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in" }).click();
	const dlg = dialog(page);

	await selectOption(page, "Building", building);
	await expect(dlg.locator("#ci-building")).toContainText(building);

	await dlg.locator("#ci-room").click();
	// Closed popovers stay mounted, so scope the assertion to the open list.
	const roomItems = page.locator("[data-slot=popover-content][data-state=open] [role=option]");
	await expect(roomItems).toHaveCount(1);
	await expect(roomItems.first()).toContainText(room);
	await expect(roomItems.first()).not.toContainText(otherRoom);
});
