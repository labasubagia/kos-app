import { test, expect } from "./support/fixtures";
import { uniqueName } from "./support/harness";
import { gotoApp, ownedTenantId, seedFixtures, seedRoom } from "./support/helpers";
import { isoDate, isoPeriod, monthDate, shiftPeriod } from "../tests/support/dates";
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

	const {
		locationId,
		buildingId,
		contractId: activeContractId,
	} = await seedFixtures(own.client, {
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

	// An unpaid bill from last month: the active bar's hover card must show it
	// as arrears, next to the running month's bill (not yet issued).
	await insertOne(own.client, "bills", {
		tenant_id: tenantId,
		contract_id: activeContractId,
		period: shiftPeriod(isoPeriod(), -1),
		amount: 750000,
		due_date: isoDate(monthDate(-1, 10)),
		status: "unpaid",
	});

	await gotoApp(page, "/timeline");

	// The hierarchy renders even for rooms with nothing to show.
	await expect(page.getByText(vacant)).toBeVisible();
	await expect(page.getByText(endedRoom)).toBeVisible();

	// Rooms carry a status strip that mirrors today: the occupied room is
	// active; a checked-out stay leaves the room vacant, like the never-
	// occupied one.
	const roomRow = (name: string) => page.locator('[data-testid="room-row"]', { hasText: name });
	await expect(roomRow(occupied)).toHaveAttribute("data-room-status", "active");
	await expect(roomRow(endedRoom)).toHaveAttribute("data-room-status", "vacant");
	await expect(roomRow(vacant)).toHaveAttribute("data-room-status", "vacant");

	// Bars carry the renter name and state as data attributes; the hover card
	// (tooltip) names the stay and the billing state.
	const activeBar = page.locator(`[data-renter="${renter}"]`);
	await expect(activeBar).toBeVisible();
	await expect(activeBar).toContainText(renter);
	await expect(activeBar).toHaveAttribute("data-bar-state", "active");
	// Bars are colored by payment state: this tenant has an unpaid bill and no
	// paid ones, so the fill is the unpaid red.
	await expect(activeBar).toHaveAttribute("data-billing", "unpaid");
	// The ended bar carries the checkout marker at its right edge.
	const endedBar = page.locator(`[data-renter="${past}"]`);
	await expect(endedBar).toBeVisible();
	await expect(endedBar).toHaveAttribute("data-bar-state", "ended");
	await expect(endedBar.locator("span").first()).toBeVisible();

	// Hovering the renter label opens the contract card: stay, rent, the
	// unpaid bill from last month as arrears, and no bill issued for this
	// month yet. (The bar's segments each carry their own billing card.)
	await activeBar.getByText(renter).hover();
	const card = page.locator("[data-slot=tooltip-content]");
	await expect(card).toBeVisible();
	await expect(card).toContainText("Arrears");
	await expect(card).toContainText("750.000");
	await expect(card).toContainText("Nothing paid yet");
	await expect(card).toContainText("Not issued yet");

	// Hovering a segment opens that cycle's billing card with the dates the
	// bill covers: last month's unpaid bill runs from its due date to this
	// month's (the next billing date).
	const segment = activeBar.locator('[data-testid="bar-segment"][data-kind="overdue"]');
	await expect(segment).toBeVisible();
	await segment.hover();
	await expect(card).toContainText("750.000");
	await expect(card).toContainText("Due");

	// The current-date line is drawn at today's position: with the default
	// window ending at the current month, it must fall inside the last month
	// column — a fixed-px offset used to place it on a different date.
	const marker = page.getByTestId("today-marker");
	await expect(marker).toBeVisible();
	const markerX = (await marker.boundingBox())?.x;
	const monthCells = page.locator("div.border-l");
	const lastMonth = monthCells.last();
	const lastBox = await lastMonth.boundingBox();
	const firstBox = await monthCells.first().boundingBox();
	expect(markerX).toBeDefined();
	expect(lastBox).toBeDefined();
	expect(firstBox).toBeDefined();
	expect(markerX!).toBeGreaterThanOrEqual(lastBox!.x);
	expect(markerX!).toBeLessThanOrEqual(lastBox!.x + lastBox!.width);
	// And the columns must span the same width as the lanes (no dead strip).
	expect(firstBox!.x).toBeCloseTo((await page.locator("[role=img]").first().boundingBox())!.x, 0);

	// Moving the window shifts the month header without a reload.
	const firstMonth = page.locator("div.border-l").first();
	const before = await firstMonth.textContent();
	await page.getByRole("button", { name: "Next month" }).click();
	await expect(firstMonth).not.toHaveText(before ?? "");

	// Navigating past today must not blank the indefinite contract out: an
	// active stay with no end date projects across a fully-future window
	// instead of leaving the room looking vacant.
	for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Next month" }).click();
	await expect(activeBar).toBeVisible();
	await expect(activeBar).toHaveAttribute("data-bar-state", "active");
	await expect(roomRow(occupied)).toHaveAttribute("data-room-status", "active");
	// The today line only exists while the window contains today.
	await expect(page.getByTestId("today-marker")).toHaveCount(0);

	await page.getByRole("button", { name: "Today" }).click();
	await expect(firstMonth).toHaveText(before ?? "");
});
