import { test, expect } from "./support/fixtures";
import { uniqueName } from "./support/harness";
import { gotoApp, ownedTenantId, seedFixtures, seedRoom } from "./support/helpers";
import { isoDate, monthDate } from "../tests/support/dates";
import { insertOne } from "../tests/support/own-tenant";

// The timeline is a read-only render of contract data, so its rows are seeded
// through PostgREST (~0.4 s) and the spec spends its budget on what the page
// draws: the hierarchy, the bars, the states and the current-date line.

test("timeline renders the hierarchy, bars and the current-date line", async ({ page, own }) => {
	const location = uniqueName("Loc");
	const building = uniqueName("Bld");
	const occupied = uniqueName("Rm");
	const vacant = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const past = uniqueName("Rnt");

	const { locationId, buildingId } = await seedFixtures(own.client, {
		location,
		building,
		room: occupied,
		renter,
		rent: "750000",
		startDate: isoDate(),
		endDate: null,
	});

	// Same tenant, same location/building: reuse their ids (names are unique).
	await seedRoom(own.client, { locationId, buildingId, room: vacant, rent: "500000" });

	// A stay that ended last month: still on the timeline, as an ended bar.
	const endedRoom = uniqueName("Rm");
	const tenantId = await ownedTenantId(own.client);
	const { roomId } = await seedRoom(own.client, { locationId, buildingId, room: endedRoom, rent: "500000" });
	const renterId = await insertOne(own.client, "renters", {
		tenant_id: tenantId,
		name: past,
		phone: "081200000002",
	});
	await insertOne(own.client, "contracts", {
		tenant_id: tenantId,
		renter_id: renterId,
		room_id: roomId,
		start_date: isoDate(monthDate(-2)),
		end_date: isoDate(monthDate(-1, 28)),
		active: false,
		monthly_rent: 500000,
	});

	await gotoApp(page, "/timeline");

	// The hierarchy renders even for rooms with nothing to show.
	await expect(page.getByText(vacant)).toBeVisible();
	await expect(page.getByText(endedRoom)).toBeVisible();

	// Bars carry the renter name; the tooltip names renter, period and rent.
	const activeBar = page.locator(`[title^="${renter}"]`);
	await expect(activeBar).toBeVisible();
	await expect(activeBar).toContainText(renter);
	// The ended bar carries the checkout marker at its right edge.
	const endedBar = page.locator(`[title^="${past}"]`);
	await expect(endedBar).toBeVisible();
	await expect(endedBar.locator("span")).toBeVisible();

	// The current-date line is drawn inside the window.
	await expect(page.getByTestId("today-marker")).toBeVisible();

	// Moving the window shifts the month header without a reload.
	const firstMonth = page.locator("div.border-l").first();
	const before = await firstMonth.textContent();
	await page.getByRole("button", { name: "Next month" }).click();
	await expect(firstMonth).not.toHaveText(before ?? "");
	await page.getByRole("button", { name: "Today" }).click();
	await expect(firstMonth).toHaveText(before ?? "");
});
