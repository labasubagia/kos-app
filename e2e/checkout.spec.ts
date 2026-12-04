import { expect, test } from "./support/fixtures";
import { dialog, fillByLabel, uniqueName } from "./support/harness";
import { gotoApp, seedFixtures, setPageSize } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// The check-out dialog closes the contract, returns the room and records the
// deposit refund. Fixtures are inserted through PostgREST (the check-in journey
// is covered separately), so the test spends its budget on the dialog itself.
test("owner checks a renter out; the room returns to available", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Checkout room");
	const renter = uniqueName("Checkout renter");
	const deposit = 500_000;
	let contractId = "";

	await test.step("seed an active contract, its deposit and this period's bill", async () => {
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
		contractId = seeded.contractId;
		// `seedFixtures` inserts the contract directly, so it does not occupy the
		// room the way check-in does. Occupy it here or "returns to available" cannot
		// fail when the check-out action stops updating the room.
		const { error: occupyErr } = await c.from("rooms").update({ status: "occupied" }).eq("id", seeded.roomId);
		expect(occupyErr).toBeNull();
		const { error: depositErr } = await c.from("contracts").update({ deposit }).eq("id", contractId);
		expect(depositErr).toBeNull();
		const { error: billErr } = await c.rpc("generate_bills_for_tenant", { p_period: businessMonth });
		expect(billErr).toBeNull();
	});

	await test.step("check out from the row dialog", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Check out" }).click();
		await fillByLabel(page, "Deductions (IDR)", "0");

		const closed = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Check out" }).click();

		// The unpaid bill eats the deposit, so the receipt toast the page shows is
		// Rp 0. Assert it before awaiting the response: the toast auto-dismisses.
		await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Checked out" })).toContainText(
			"deposit refund Rp 0",
		);
		expect((await closed).ok()).toBe(true);
		await expect(row.getByText("Closed")).toBeVisible();
	});

	await test.step("assert the contract, bill and room consequences", async () => {
		const { data: contract } = await c.from("contracts").select("active").eq("id", contractId).single();
		expect(contract?.active).toBe(false);
		const { data: bills } = await c.from("bills").select("status").eq("contract_id", contractId);
		expect(bills).toHaveLength(1);
		expect(bills?.[0]?.status).toBe("unpaid");
		const { data: freed } = await c.from("rooms").select("status").eq("name", room).single();
		expect(freed?.status).toBe("available");

		// The room list reads the same row the contract just freed.
		await gotoApp(page, "/rooms");
		await setPageSize(page);
		await expect(page.locator("tbody tr", { hasText: room })).toContainText("available");
	});
});
