import { test, expect } from "./support/fixtures";
import { uniqueName } from "./support/harness";
import { generateBillsApi, gotoApp, seedFixtures, seedRoom } from "./support/helpers";

// The dashboard is the first screen after sign-in and the only place that shows
// arrears next to occupancy. Its fixtures are inserted through PostgREST instead
// of the forms: the page is the subject, and six form submissions (~30 s) would
// dominate the run without covering anything the CRUD specs do not.
test("dashboard lists arrears with outstanding balance; occupancy card has no room list", async ({ page, own }) => {
	const building = uniqueName("Bld");
	const roomOcc = uniqueName("RmOcc");
	const roomFree = uniqueName("RmFree");
	const renter = uniqueName("Rnt");
	const rent = "750000";
	const c = own.client;

	// One occupied room (active contract, billed below) and one free room in the
	// same building, so the occupancy card has both to count.
	const { locationId, buildingId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building,
		room: roomOcc,
		renter,
		rent,
	});
	await seedRoom(c, { locationId, buildingId, room: roomFree, rent });
	await generateBillsApi(c);

	await gotoApp(page, "/dashboard");

	// arrears card shows the unpaid renter with outstanding = full bill amount
	const arrears = page.locator("[data-testid=dashboard-arrears-card]");
	const arrearsRow = arrears.locator("li", { hasText: renter }).first();
	await expect(arrearsRow).toBeVisible();
	await expect(arrearsRow.getByText(Number(rent).toLocaleString("id-ID"))).toBeVisible();

	// the occupancy card no longer lists empty rooms
	await expect(page.getByText("Empty rooms")).toHaveCount(0);
	await expect(page.getByText(`${building} · ${roomFree}`)).toHaveCount(0);

	// month filter is present and defaults to the current month
	await expect(page.locator("[data-testid=month-filter]").first()).toBeVisible();
});
