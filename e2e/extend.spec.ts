import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, pickDate, seedFixtures, setPageSize } from "./support/helpers";
import { periodEnd, shiftPeriod } from "../tests/support/dates";

// Extending moves a bounded stay's `end_date` forward. The fixture starts in the
// previous period and has no end date, so the new date is unambiguous on the row.
//
// What the RPC accepts and refuses (a closed contract, a date before the start,
// another tenant's contract) is `tests/integration/extend-contract.test.ts`; this
// spec owns the picker, the response and the row that survives a reload.
test("owner extends a contract and the new end date is shown", async ({ page, own }) => {
	const c = own.client;
	let renter = "";
	let targetIso = "";
	let target = new Date();

	await test.step("seed an active contract in the previous period", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		renter = uniqueName("Extend renter");
		await seedFixtures(c, {
			location: uniqueName("Extend loc"),
			building: uniqueName("Extend bld"),
			room: uniqueName("Extend room"),
			renter,
			rent: "500000",
			startDate: `${shiftPeriod(businessMonth, -1)}-01`,
		});

		// Stay inside the month the picker opens on: `pickDate` clicks a cell, it
		// does not page the calendar, and the last day is after a previous-month start.
		targetIso = periodEnd(businessMonth);
		const [year, month, day] = targetIso.split("-").map(Number);
		target = new Date(year, month - 1, day, 12);
	});

	await test.step("pick the new end date in the Extend dialog", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Extend", exact: true }).click();
		await pickDate(page, dialog(page).locator("[data-slot=date-picker-trigger]").first(), target);

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/extend_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Extend", exact: true }).click();
		expect((await saved).ok()).toBe(true);
	});

	await test.step("the new end date survives a reload", async () => {
		// The row is the assertion: the page reads the stored `end_date`, so a reload
		// showing the new date is the whole round trip. Reading the column back
		// through PostgREST here would only repeat `extend-contract.test.ts`.
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText(targetIso);
	});
});
