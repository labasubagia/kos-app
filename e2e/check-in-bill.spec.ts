import { expect, test } from "./support/fixtures";
import { dialog, selectOption, uniqueName } from "./support/harness";
import { gotoApp, seedRoom, setPageSize } from "./support/helpers";
import { pickDate } from "./support/helpers";
import { isoDate, isoPeriod } from "../tests/support/dates";

// A check-in writes the bill of its own month (#382).
//
// The sweep runs on the first day of a month, so a renter who moves in on any other day
// used to have no bill for that month until the owner pressed "Generate bills" by hand.
// This spec checks in through the dialog and then reads the Bills page, the surface the
// owner actually looks at.
test("a check-in leaves a bill for the month it starts in", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Check-in bill room");
	const renter = uniqueName("Check-in bill renter");

	await test.step("seed a room and a renter with no contract", async () => {
		await seedRoom(c, {
			location: uniqueName("Check-in bill loc"),
			building: uniqueName("Check-in bill bld"),
			room,
			rent: "750000",
		});
		const { error } = await c.from("renters").insert({ tenant_id: own.tenantId, name: renter, phone: "081200000031" });
		expect(error).toBeNull();
	});

	await test.step("check the renter in today", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.getByRole("button", { name: "Check-in", exact: true }).click();
		const dlg = dialog(page);
		await selectOption(page, "Renter", renter);
		await selectOption(page, "Room", room);
		const [y, m, d] = isoDate().split("-").map(Number);
		await pickDate(page, dlg.locator("[data-slot=date-picker-trigger]").first(), new Date(y, m - 1, d, 12));
		await dlg.getByRole("button", { name: "Check in" }).click();
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText("Active");
	});

	await test.step("the bill for the check-in month is already there", async () => {
		const { data: bill, error } = await c
			.from("v_bills_list")
			.select("period, amount, due_date, status")
			.eq("renter_name", renter)
			.eq("period", isoPeriod())
			.maybeSingle();
		expect(error).toBeNull();
		expect(bill?.period, "one bill, for the month of the check-in").toBe(isoPeriod());
		expect(Number(bill?.amount)).toBe(750_000);
		expect(bill?.due_date, "due on the day of the check-in").toBe(isoDate());
		expect(bill?.status).toBe("unpaid");

		await gotoApp(page, "/bills");
		await setPageSize(page);
		await page.waitForTimeout(2500);
		await expect(
			page.locator("tbody tr", { hasText: renter }).first(),
			"the Bills page shows the first month without a manual press",
		).toContainText("Unpaid");
	});
});
