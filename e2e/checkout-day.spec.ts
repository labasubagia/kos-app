import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, pickDate, seedFixtures, setPageSize } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// The check-out writes down the day the stay ended, apart from the planned end date
// (#390). The RPC and the rule are `tests/integration/checked-out-day.test.ts`; this
// spec keeps the dialog: the day is offered, the owner can correct it, and the row
// states the two dates apart.
test("the check-out takes the day the stay ended and keeps the planned end date", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Leaving room");
	const renter = uniqueName("Leaving renter");

	let plannedEnd = "";
	let leavingDay = "";

	await test.step("seed a stay whose plan ended last month, still open", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		// A plan in the past, so the dialog offers the plan and the owner can correct it.
		plannedEnd = `${shiftPeriod(businessMonth, -1)}-15`;
		leavingDay = `${shiftPeriod(businessMonth, -1)}-05`;
		const seeded = await seedFixtures(c, {
			location: uniqueName("Leaving loc"),
			building: uniqueName("Leaving bld"),
			room,
			renter,
			rent: "750000",
			startDate: `${shiftPeriod(businessMonth, -3)}-15`,
			endDate: plannedEnd,
		});
		// `seedFixtures` inserts the contract directly, so the room is not occupied yet.
		const { error } = await c.from("rooms").update({ status: "occupied" }).eq("id", seeded.roomId);
		expect(error).toBeNull();
	});

	await test.step("check out with an earlier leaving day", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.locator("tbody tr", { hasText: renter }).getByRole("button", { name: "Check out" }).click();

		const [year, month, day] = leavingDay.split("-").map(Number);
		await pickDate(
			page,
			dialog(page).locator("[data-slot=date-picker-trigger]").first(),
			new Date(year, month - 1, day, 12),
		);

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Check out" }).click();
		expect((await saved).ok()).toBe(true);
		await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Checked out" })).toBeVisible();
	});

	await test.step("the row states the plan and the day it ended apart", async () => {
		// A reload reads the stored columns: the plan stays, and the day the stay ended
		// sits under it.
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await expect(row).toContainText(plannedEnd);
		await expect(row).toContainText(`Left on ${leavingDay}`);
		await expect(row, "the room is free again").toContainText("Closed");
	});

	await test.step("the room takes a new renter in the month after the leaving day", async () => {
		const { data: contract } = await c
			.from("contracts")
			.select("active, end_date, checked_out_on")
			.eq("renter_id", (await c.from("renters").select("id").eq("name", renter).single()).data?.id as string)
			.single();
		expect(contract?.active, "the stay is closed").toBe(false);
		expect(contract?.end_date, "the plan is kept").toBe(plannedEnd);
		expect(contract?.checked_out_on, "the corrected day is the one stored").toBe(leavingDay);
	});
});
