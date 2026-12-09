import { test, expect, type OwnTenant, type Page } from "./support/fixtures";
import { uniqueName } from "./support/harness";
import { gotoApp, ownedTenantId, seedFixtures, seedRoom } from "./support/helpers";
import { isoDate, isoPeriod, monthDate, shiftPeriod } from "../tests/support/dates";
import { insertOne } from "../tests/support/own-tenant";

// The timeline is a read-only render of contract data, so its rows are seeded
// through PostgREST (~0.4 s) and the spec spends its budget on what the page
// draws.
//
// Three tests rather than one: the page has three separate jobs — the hierarchy,
// the bars and their hover card, and the window with its date line — and a red run
// used to hold nine behaviours with no way to tell which had broken. Each test
// seeds its own tenant, because that is the suite's rule (one tenant per test); the
// split therefore costs two extra fixtures, which is the price of a failure that
// names the defect.

/** One occupied room, one never-occupied room and one stay that ended last month. */
async function seedTimeline(own: OwnTenant) {
	const name = {
		occupied: uniqueName("Rm"),
		vacant: uniqueName("Rm"),
		endedRoom: uniqueName("Rm"),
		renter: uniqueName("Rnt"),
		past: uniqueName("Rnt"),
	};

	const {
		locationId,
		buildingId,
		contractId: activeContractId,
	} = await seedFixtures(own.client, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: name.occupied,
		renter: name.renter,
		rent: "750000",
		// The first billing cycle runs from the check-in day to the same day of the next
		// month, and the one below holds the bill of the previous period. A check-in on
		// the business day therefore ends that cycle on the bar's left edge from the tenth
		// day of a month, and the bar keeps no slice for the bill (#407).
		startDate: isoDate(monthDate(-1, 10)),
		endDate: null,
	});

	// Same tenant, same location/building: reuse their ids (names are unique).
	await seedRoom(own.client, { locationId, buildingId, room: name.vacant, rent: "500000" });

	// A stay that ended last month: still on the timeline, as an ended bar.
	const tenantId = await ownedTenantId(own.client);
	const { roomId } = await seedRoom(own.client, { locationId, buildingId, room: name.endedRoom, rent: "500000" });
	const renterId = await insertOne(own.client, "renters", {
		tenant_id: tenantId,
		name: name.past,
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

	return name;
}

/** A room row by the room name, or a bar by the renter's name. */
const roomRow = (page: Page, name: string) => page.locator('[data-testid="room-row"]', { hasText: name });
const bar = (page: Page, renter: string) => page.locator(`[data-renter="${renter}"]`);

test("the timeline draws the hierarchy and a status strip for each room", async ({ page, own }) => {
	const { occupied, vacant, endedRoom } = await seedTimeline(own);
	await gotoApp(page, "/timeline");

	// The hierarchy renders even for rooms with nothing to show.
	await expect(page.getByText(vacant)).toBeVisible();
	await expect(page.getByText(endedRoom)).toBeVisible();

	// Rooms carry a status strip that mirrors today: the occupied room is active; a
	// checked-out stay leaves the room vacant, like the never-occupied one.
	await expect(roomRow(page, occupied)).toHaveAttribute("data-room-status", "active");
	await expect(roomRow(page, endedRoom)).toHaveAttribute("data-room-status", "vacant");
	await expect(roomRow(page, vacant)).toHaveAttribute("data-room-status", "vacant");
});

test("a bar carries its state and billing colour, and its hover card names the bill", async ({ page, own }) => {
	const { renter, past } = await seedTimeline(own);
	await gotoApp(page, "/timeline");

	// Bars carry the renter name and state as data attributes.
	const activeBar = bar(page, renter);
	await expect(activeBar).toBeVisible();
	await expect(activeBar).toContainText(renter);
	await expect(activeBar).toHaveAttribute("data-bar-state", "active");
	// Bars are coloured by payment state: this tenant has an unpaid bill and no paid
	// ones, so the fill is the unpaid red.
	await expect(activeBar).toHaveAttribute("data-billing", "unpaid");
	// The ended bar carries the checkout marker at its right edge.
	const endedBar = bar(page, past);
	await expect(endedBar).toBeVisible();
	await expect(endedBar).toHaveAttribute("data-bar-state", "ended");
	await expect(endedBar.locator("span").first()).toBeVisible();

	// Hovering a bar segment opens that cycle's billing card: the seeded bill
	// (750.000, unpaid, due last month) with the dates it covers.
	const segment = activeBar.locator('[data-testid="bar-segment"][data-kind="overdue"]');
	await expect(segment).toBeVisible();
	await segment.hover();
	const card = page.locator("[data-slot=tooltip-content]");
	await expect(card).toBeVisible();
	await expect(card).toContainText("750.000");
	await expect(card).toContainText("Due");
});

test("the window moves the month headers, the bars and the today line together", async ({ page, own }) => {
	const { renter, occupied } = await seedTimeline(own);
	await gotoApp(page, "/timeline");

	// The line is placed as a fraction of the lane's real width, not as a fixed
	// offset: a pixel offset once put it on the wrong date, because the month tracks
	// flex wider than months × monthPx (#224). Which fraction is `todayPct()`'s job
	// (tests/unit/timeline.test.ts); what is checked here is that the page applies a
	// percentage term at all. The browser serializes the authored `calc(...)` into an
	// equivalent form (`calc(72.28% + 62px)`), so the term is the assertion — reading
	// the number out would pin CSS serialization, not behaviour.
	const marker = page.getByTestId("today-marker");
	await expect(marker).toBeVisible();
	expect(await marker.getAttribute("style")).toContain("%");

	// Moving the window shifts the month header without a reload.
	const firstMonth = page.locator("[data-slot=month-track]").first();
	const before = await firstMonth.textContent();
	await page.getByRole("button", { name: "Next month" }).click();
	await expect(firstMonth).not.toHaveText(before ?? "");

	// Navigating past today must not blank the indefinite contract out: an active
	// stay with no end date projects across a fully-future window instead of leaving
	// the room looking vacant.
	for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Next month" }).click();
	await expect(bar(page, renter)).toBeVisible();
	await expect(bar(page, renter)).toHaveAttribute("data-bar-state", "active");
	await expect(roomRow(page, occupied)).toHaveAttribute("data-room-status", "active");
	// The today line only exists while the window contains today.
	await expect(page.getByTestId("today-marker")).toHaveCount(0);

	await page.getByRole("button", { name: "Today" }).click();
	await expect(firstMonth).toHaveText(before ?? "");
});
