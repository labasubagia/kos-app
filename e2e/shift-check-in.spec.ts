import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, pickDate, seedFixtures, setPageSize } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// Moving the check-in day corrects a wrong day after the owner has entered the stay.
// The fixture starts on the first day of the previous period and has no end date, so
// the new day is unambiguous on the row.
//
// What the RPC accepts and refuses (a day past a bill that holds a payment, a day on or
// after the end date, another tenant's contract) is
// `tests/integration/shift-contract.test.ts`; this spec owns the picker, the response
// and the row that survives a reload.
test("owner moves the check-in day and the new day is shown", async ({ page, own }) => {
	const c = own.client;
	let renter = "";
	let target = new Date();
	let targetIso = "";

	await test.step("seed an active contract that started in the previous period", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		renter = uniqueName("Shift renter");
		await seedFixtures(c, {
			location: uniqueName("Shift loc"),
			building: uniqueName("Shift bld"),
			room: uniqueName("Shift room"),
			renter,
			rent: "500000",
			startDate: `${shiftPeriod(businessMonth, -1)}-01`,
		});

		// The picker opens on the month of the stored day, which is the previous
		// period: `pickDate` clicks a cell, it does not page the calendar.
		targetIso = `${shiftPeriod(businessMonth, -1)}-15`;
		const [year, month, day] = targetIso.split("-").map(Number);
		target = new Date(year, month - 1, day, 12);
	});

	await test.step("pick the new day in the dialog", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Move check-in day", exact: true }).click();
		await pickDate(page, dialog(page).locator("[data-slot=date-picker-trigger]").first(), target);

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/shift_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Move check-in day", exact: true }).click();
		expect((await saved).ok()).toBe(true);
	});

	await test.step("the new day survives a reload", async () => {
		// The row is the assertion: the page reads the stored `start_date`, so a reload
		// that shows the new day is the whole round trip. The bills that follow the day
		// are `tests/integration/shift-contract.test.ts`.
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText(targetIso);
	});
});
