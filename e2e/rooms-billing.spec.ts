import { test, expect } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { businessPeriods, gotoApp, seedFixtures, setPageSize } from "./support/helpers";
import { isoDate } from "../tests/support/dates";

// Billing and payment from the Rooms page (#433).
//
// The payer names the room number, not the renter name. These specs prove the two
// row actions: the bill action appears only for an occupied room without a bill
// for the business month, and the payment dialog is preset to the contract of the
// room and hides the renter picker.
test("an occupied room without a current bill can issue the bill from its row", async ({ page, own }) => {
	const c = own.client;
	const { thisPeriod, prevPeriod } = await businessPeriods(c);
	const room = uniqueName("RmBill");
	const renter = uniqueName("RntBill");
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent: "750000",
		startDate: `${prevPeriod}-01`,
	});

	await gotoApp(page, "/rooms");
	await setPageSize(page);
	const row = page.locator("tbody tr", { hasText: room });
	const issueButton = row.getByRole("button", { name: `Issue this month's bill for room ${room}` });
	await expect(issueButton).toBeVisible();

	await issueButton.click();
	const dlg = dialog(page);
	await expect(dlg).toBeVisible();
	await expect(dlg.locator("[data-slot=contract-info-card]")).toContainText(renter);
	// The room fixes the contract, so the contract picker is not shown.
	await expect(dlg.getByLabel("Contract")).toHaveCount(0);

	const answered = page.waitForResponse(
		(r) => r.url().includes("/rpc/generate_bills_for_contract") && r.request().method() === "POST",
	);
	await dlg.getByRole("button", { name: "Add bill" }).click();
	await answered;

	await expect(page.getByRole("heading", { name: "Add bill" })).toHaveCount(0);
	await expect(issueButton).toHaveCount(0);

	const { data: bill, error } = await c
		.from("bills")
		.select("period, status")
		.eq("contract_id", contractId)
		.eq("period", thisPeriod)
		.maybeSingle();
	expect(error).toBeNull();
	expect(bill?.period).toBe(thisPeriod);
	expect(bill?.status).toBe("unpaid");
});

test("a room with an open bill records the payment with the contract preset", async ({ page, own }) => {
	const c = own.client;
	const { thisPeriod, prevPeriod } = await businessPeriods(c);
	const room = uniqueName("RmPay");
	const renter = uniqueName("RntPay");
	const rent = "900000";
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
		startDate: `${prevPeriod}-01`,
	});
	const { error: billError } = await c.rpc("generate_bills_for_contract", {
		p_period: thisPeriod,
		p_contract_id: contractId,
	});
	expect(billError).toBeNull();

	await gotoApp(page, "/rooms");
	await setPageSize(page);
	const row = page.locator("tbody tr", { hasText: room });
	const payButton = row.getByRole("button", { name: `Record payment for room ${room}` });
	await expect(payButton).toBeVisible();

	await payButton.click();
	const dlg = dialog(page);
	await expect(dlg).toBeVisible();
	// The room fixes the renter, so the renter picker is absent and the amount is
	// prefilled with the payable total.
	await expect(dlg.getByLabel("Renter")).toHaveCount(0);
	await expect(dlg.locator("[data-slot=contract-info-card]")).toContainText(renter);
	await expect(dlg.getByLabel("Amount (IDR)")).toHaveValue(rent);

	const answered = page.waitForResponse(
		(r) => r.url().includes("/rpc/record_payment") && r.request().method() === "POST",
	);
	await dlg.getByRole("button", { name: "Record payment" }).click();
	await answered;

	await expect(page.getByTestId("payment-result")).toContainText(`Payment recorded for ${renter}`);
	await expect
		.poll(async () => {
			const { data } = await c
				.from("bills")
				.select("status")
				.eq("contract_id", contractId)
				.eq("period", thisPeriod)
				.single();
			return data?.status;
		})
		.toBe("paid");
	await expect(payButton).toHaveCount(0);
});

test("a closed contract that still owes money stays payable from its room", async ({ page, own }) => {
	const c = own.client;
	const { prevPeriod } = await businessPeriods(c);
	const room = uniqueName("RmClosedDebt");
	const renter = uniqueName("RntClosedDebt");
	const rent = "600000";
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
		startDate: `${prevPeriod}-01`,
	});
	const { error: billError } = await c.rpc("generate_bills_for_contract", {
		p_period: prevPeriod,
		p_contract_id: contractId,
	});
	expect(billError).toBeNull();
	const { error: closeError } = await c
		.from("contracts")
		.update({ active: false, checked_out_on: isoDate() })
		.eq("id", contractId);
	expect(closeError).toBeNull();

	await gotoApp(page, "/rooms");
	await setPageSize(page);
	const row = page.locator("tbody tr", { hasText: room });
	const payButton = row.getByRole("button", { name: `Record payment for room ${room}` });
	await expect(payButton).toBeVisible();

	await payButton.click();
	const dlg = dialog(page);
	await expect(dlg).toBeVisible();
	await expect(dlg.locator("[data-slot=contract-info-card]")).toContainText(renter);
	await expect(dlg.getByLabel("Amount (IDR)")).toHaveValue(rent);

	const answered = page.waitForResponse(
		(r) => r.url().includes("/rpc/record_payment") && r.request().method() === "POST",
	);
	await dlg.getByRole("button", { name: "Record payment" }).click();
	await answered;

	await expect
		.poll(async () => {
			const { data } = await c
				.from("bills")
				.select("status")
				.eq("contract_id", contractId)
				.eq("period", prevPeriod)
				.single();
			return data?.status;
		})
		.toBe("paid");
	await expect(payButton).toHaveCount(0);
});
