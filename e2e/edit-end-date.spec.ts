import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, pickDate, seedFixtures, setPageSize } from "./support/helpers";
import { periodEnd, shiftPeriod } from "../tests/support/dates";

// The end date moves either way (#405). The fixture starts in the previous period and
// has no end date, so both cases open on an empty field and the new date is
// unambiguous on the row.
//
// What the RPC accepts and refuses (a day on or before the start, a bill with an open
// balance outside the shorter stay, another tenant's contract) is
// `tests/integration/set-contract-end-date.test.ts`; this spec owns the picker, the
// response and the row that survives a reload.
test("owner moves an end date forward and backward", async ({ page, own }) => {
	const c = own.client;
	let renter = "";
	let forward = new Date();
	let forwardIso = "";
	let backIso = "";

	await test.step("seed an open-ended stay that started in the previous period", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		renter = uniqueName("End date renter");
		await seedFixtures(c, {
			location: uniqueName("End date loc"),
			building: uniqueName("End date bld"),
			room: uniqueName("End date room"),
			renter,
			rent: "500000",
			startDate: `${shiftPeriod(businessMonth, -1)}-01`,
		});

		// Stay inside the month the picker opens on: the stored field is empty, so the
		// calendar opens on the business month, and `pickDate` clicks a cell there.
		forwardIso = periodEnd(businessMonth);
		const [year, month, day] = forwardIso.split("-").map(Number);
		forward = new Date(year, month - 1, day, 12);
	});

	await test.step("set an end date that is later than the start", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Edit end date", exact: true }).click();
		await pickDate(page, dialog(page).locator("[data-slot=date-picker-trigger]").first(), forward);

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/set_contract_end_date") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Edit end date", exact: true }).click();
		expect((await saved).ok()).toBe(true);
	});

	await test.step("the new end date survives a reload", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText(forwardIso);
	});

	await test.step("the same action moves it back to the first day of the previous period", async () => {
		// Forward-only would refuse this call, so the second round is the proof that the
		// dialog can shorten a stay.
		const [, , day] = forwardIso.split("-").map(Number);
		expect(day).toBeGreaterThan(1);
		backIso = `${forwardIso.slice(0, 8)}02`;
		const [year, month] = backIso.split("-").map(Number);

		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Edit end date", exact: true }).click();
		await pickDate(
			page,
			dialog(page).locator("[data-slot=date-picker-trigger]").first(),
			new Date(year, month - 1, 2, 12),
		);

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/set_contract_end_date") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Edit end date", exact: true }).click();
		expect((await saved).ok()).toBe(true);

		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText(backIso);
	});

	await test.step("Clear end date makes the stay indefinite again", async () => {
		// The clear is the one edit the date picker cannot express: an empty day means
		// "no plan", not "a missing value" (#409).
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Edit end date", exact: true }).click();
		await dialog(page).getByRole("button", { name: "Clear end date", exact: true }).click();

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/set_contract_end_date") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Edit end date", exact: true }).click();
		expect((await saved).ok()).toBe(true);

		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const after = await c
			.from("contracts")
			.select("end_date")
			.eq("renter_id", (await c.from("renters").select("id").eq("name", renter).single()).data!.id)
			.single();
		expect(after.data?.end_date, "the stay now runs without a plan").toBeNull();
		// The row reads its stored day, so a reload that drops it proves the round trip.
		await expect(page.locator("tbody tr", { hasText: renter })).not.toContainText(backIso);
	});
});
