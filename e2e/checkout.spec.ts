import { expect, test } from "./support/fixtures";
import { dialog, fillByLabel, uniqueName } from "./support/harness";
import { gotoApp, seedFixtures, setPageSize } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// An unpaid bill equal to the deposit, so `greatest(0, deposit − arrears −
// deductions)` clamps to zero. `journey.spec.ts` checks out with no arrears and
// owns every other consequence of the dialog (contract closed, room freed, row
// showing `Closed`); this spec keeps only the clamp and the rooms list.
test("an unpaid bill eats the deposit, so the receipt refunds nothing", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Checkout room");
	const renter = uniqueName("Checkout renter");
	const deposit = 500_000;

	await test.step("seed an active contract whose arrears equal the deposit", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		const seeded = await seedFixtures(c, {
			location: uniqueName("Checkout loc"),
			building: uniqueName("Checkout bld"),
			room,
			renter,
			rent: String(deposit),
			startDate: `${shiftPeriod(businessMonth, -1)}-01`,
		});
		// `seedFixtures` inserts the contract directly, so it does not occupy the room
		// the way check-in does. Occupy it here or the last assertion cannot fail.
		const { error: occupyErr } = await c.from("rooms").update({ status: "occupied" }).eq("id", seeded.roomId);
		expect(occupyErr).toBeNull();
		const { error: depositErr } = await c.from("contracts").update({ deposit }).eq("id", seeded.contractId);
		expect(depositErr).toBeNull();
		const { error: billErr } = await c.rpc("generate_bills_for_tenant", {
			p_period: businessMonth,
		});
		expect(billErr).toBeNull();
	});

	await test.step("check out and read the receipt", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.locator("tbody tr", { hasText: renter }).getByRole("button", { name: "Check out" }).click();
		await fillByLabel(page, "Deductions (IDR)", "0");
		await dialog(page).getByRole("button", { name: "Check out" }).click();

		// The receipt is the oracle for the whole setup: a bill that had not been
		// generated would leave no arrears, and this would read Rp 500.000.
		await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Checked out" })).toContainText(
			"deposit refund Rp 0",
		);

		// The room list reads the row the check-out just freed — the one assertion
		// here that the journey, which reads the room through PostgREST, does not make.
		await gotoApp(page, "/rooms");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: room })).toContainText("available");
	});
});
