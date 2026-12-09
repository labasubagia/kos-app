import { test, expect, type OwnTenant } from "./support/fixtures";
import { dialog, fillByLabel, selectOption, uniqueName } from "./support/harness";
import { isoDate } from "../tests/support/dates";
import { gotoApp, pickDate, seedRenter, seedRoom, setPageSize } from "./support/helpers";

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
	await page.getByRole("button", { name: "Check-in", exact: true }).click();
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
		await dlg.getByRole("button", { name: "Change rent/deposit" }).click();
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
		await expect(dlg).toContainText(`First bill due ${startIso} · due day ${d}`);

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
	await page.getByRole("button", { name: "Check-in", exact: true }).click();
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

test("first-time renter can be created inside the check-in dialog", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("New room");
	const cancelledName = uniqueName("Cancelled renter");
	const renter = uniqueName("New renter");
	const phone = "081200000777";
	const email = `${renter.replace(/[^a-z0-9]/gi, "").toLowerCase()}@test.dev`;
	const nik = "3201010101010001";
	await seedRoom(c, { location: uniqueName("New loc"), building: uniqueName("New bld"), room, rent: "700000" });

	await test.step("Cancel after typing a new renter leaves no row", async () => {
		await gotoApp(page, "/contracts");
		await page.getByRole("button", { name: "Check-in", exact: true }).click();
		const dlg = dialog(page);
		await selectOption(page, "Renter", "Add new renter…");
		await fillByLabel(page, "New renter name", cancelledName);
		await fillByLabel(page, "New renter phone", phone);
		await dlg.getByRole("button", { name: "Cancel" }).click();

		await gotoApp(page, "/renters");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: cancelledName })).toHaveCount(0);
	});

	await test.step("the renter and contract are created together on submit", async () => {
		await gotoApp(page, "/contracts");
		await page.getByRole("button", { name: "Check-in", exact: true }).click();
		const dlg = dialog(page);
		await selectOption(page, "Renter", "Add new renter…");
		await fillByLabel(page, "New renter name", renter);
		await fillByLabel(page, "New renter phone", phone);
		await fillByLabel(page, "Email (optional)", email);
		await fillByLabel(page, "National ID (optional)", nik);
		await selectOption(page, "Room", room);
		const startTrigger = dlg.locator("[data-slot=date-picker-trigger]").first();
		const today = isoDate();
		const [y, m, d] = today.split("-").map(Number);
		await pickDate(page, startTrigger, new Date(y, m - 1, d, 12));

		await dlg.getByRole("button", { name: "Check in" }).click();
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText("Active");
	});

	await test.step("the new renter appears on the Renters page with the entered fields", async () => {
		await gotoApp(page, "/renters");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await expect(row).toContainText(phone);
		await expect(row).toContainText(email);
		await expect(row).toContainText(nik);
	});
});

test("check-in prefills workspace policy and keeps a per-contract override", async ({ page, own }) => {
	const c = own.client;
	const { room, renter } = await seedFreeRoomAndRenter(own);
	const { error } = await c
		.from("tenants")
		.update({ grace_days: 3, late_fee_per_period: 15000 })
		.eq("id", own.tenantId);
	expect(error).toBeNull();

	await gotoApp(page, "/contracts");
	await page.getByRole("button", { name: "Check-in", exact: true }).click();
	const dlg = dialog(page);
	await selectOption(page, "Renter", renter);
	await selectOption(page, "Room", room);
	await expect(dlg).toContainText("Grace 3 days · Late fee Rp 15.000");

	await dlg.getByRole("button", { name: "Change", exact: true }).click();
	await dlg.locator("#ci-grace").fill("2");
	await dlg.locator("#ci-late-fee").fill("10000");
	const startTrigger = dlg.locator("[data-slot=date-picker-trigger]").first();
	const today = isoDate();
	const [y, m, d] = today.split("-").map(Number);
	await pickDate(page, startTrigger, new Date(y, m - 1, d, 12));

	// Wait for the write before reading it back. #269 flaked here because the read
	// ran before the RPC had answered; a 10 s poll absorbed that symptom for every
	// later reader. The response is the readiness signal, so one read is enough.
	const checkedIn = page.waitForResponse(
		(r) => r.url().includes("/rpc/check_in_contract") && r.request().method() === "POST",
	);
	await dlg.getByRole("button", { name: "Check in" }).click();
	expect((await checkedIn).ok(), "check-in must answer").toBe(true);

	const { data: renterRow, error: renterErr } = await c.from("renters").select("id").eq("name", renter).single();
	expect(renterErr).toBeNull();
	const { data: contract, error: contractErr } = await c
		.from("contracts")
		.select("grace_days, late_fee_per_period")
		.eq("renter_id", renterRow!.id)
		.single();
	expect(contractErr, `read contract: ${contractErr?.message}`).toBeNull();
	expect([contract!.grace_days, Number(contract!.late_fee_per_period)]).toEqual([2, 10000]);
});
