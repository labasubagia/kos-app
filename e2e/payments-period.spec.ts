import { test, expect } from "./support/fixtures";
import { dialog, fillByLabel, uniqueName, selectOption } from "./support/harness";
import { businessPeriods, gotoApp, pinPeriod, recordPayment, seedFixtures } from "./support/helpers";

test("a payment pinned to a chosen period leaves the older unpaid bill alone", async ({ page, own }) => {
	const c = own.client;
	const { thisPeriod, prevPeriod } = await businessPeriods(c);

	const renter = uniqueName("Rnt");
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent: "900000",
		// Two months of stay, so both periods can be billed.
		startDate: `${prevPeriod}-01`,
	});
	for (const period of [prevPeriod, thisPeriod]) {
		const { error } = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
		if (error) throw new Error(`seed: cannot bill ${period}: ${error.message}`);
	}

	const { data: bills, error: billError } = await c
		.from("bills")
		.select("id, period, amount, status")
		.eq("contract_id", contractId)
		.order("period");
	if (billError || !bills) throw new Error(`seed: cannot read bills: ${billError?.message ?? "none"}`);
	const prevBill = bills.find((b) => b.period === prevPeriod)!;
	const thisBill = bills.find((b) => b.period === thisPeriod)!;

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Renter", renter);
	// Oldest-first is the default and lives inside the closed allocation disclosure;
	// choosing the newer period is the point of this spec.
	const toggle = page.getByTestId("allocation-toggle");
	await expect(toggle).toContainText("oldest bills first");
	await pinPeriod(page, thisPeriod);
	await expect(toggle).toContainText(`${thisPeriod} only`);

	// The card drops the arrears/current split for the chosen period's balance.
	const card = page.locator("[data-slot=contract-info-card]");
	await expect(card.locator("[data-slot=contract-selected-period]")).toContainText(thisPeriod);
	await expect(card.locator("[data-slot=contract-outstanding-total]")).toHaveCount(0);

	// More than the chosen bill's balance is blocked before the RPC is called.
	await fillByLabel(page, "Amount (IDR)", String(Number(thisBill.amount) + 1000));
	const blocked = page.locator("[data-slot=payment-blocked]");
	await expect(blocked).toContainText(thisPeriod);
	await expect(dialog(page).getByRole("button", { name: "Record payment" })).toBeDisabled();

	// A partial amount lands on this period only.
	await fillByLabel(page, "Amount (IDR)", "100000");
	await expect(blocked).toHaveCount(0);
	await dialog(page).getByRole("button", { name: "Record payment" }).click();

	// A pinned run books exactly one row, so the receipt is exact and the result line
	// offers it directly. This is the only coverage of that path: without it, the
	// affordance could silently degrade to "View payments" - which is what happens
	// when `record_payment` returns no ids.
	const result = page.getByTestId("payment-result");
	await expect(result).toContainText(`Payment recorded for ${renter}`);
	await expect(result).not.toContainText("Receipts are per bill");
	await result.getByRole("button", { name: "Print receipt" }).click();
	// Two dialog contents can be mounted at once (the payment dialog is still
	// unmounting), and every dialog carries its own "Close" X - so the receipt is
	// addressed by its own content, never by "the dialog on the page".
	const receipt = page.locator("[data-slot=dialog-content]").filter({ hasText: "Payment receipt" });
	await expect(receipt).toBeVisible();
	await expect(receipt).toContainText(thisPeriod);
	await expect(receipt).toContainText(renter);

	const { data: after } = await c
		.from("bills")
		.select("id, period, status")
		.eq("contract_id", contractId)
		.order("period");
	expect(after?.find((b) => b.id === thisBill.id)?.status).toBe("partial");
	expect(after?.find((b) => b.id === prevBill.id)?.status).toBe("unpaid");

	const { data: paid } = await c.from("payments").select("bill_id, amount").in("bill_id", [prevBill.id, thisBill.id]);
	const sumOn = (id: string) =>
		(paid ?? []).filter((p) => p.bill_id === id).reduce((total, p) => total + Number(p.amount), 0);
	expect(sumOn(thisBill.id)).toBe(100000);
	expect(sumOn(prevBill.id)).toBe(0);
});

test("changing the renter re-prefills the amount, changing the period keeps it", async ({ page, own }) => {
	const c = own.client;
	const { thisPeriod } = await businessPeriods(c);

	const renters = [uniqueName("Rnt"), uniqueName("Rnt")];
	const contractIds: string[] = [];
	for (const renter of renters) {
		const { contractId } = await seedFixtures(c, {
			location: uniqueName("Loc"),
			building: uniqueName("Bld"),
			room: uniqueName("Rm"),
			renter,
			rent: "900000",
			startDate: `${thisPeriod}-01`,
		});
		contractIds.push(contractId);
		const { error } = await c.rpc("generate_bills_for_contract", { p_period: thisPeriod, p_contract_id: contractId });
		if (error) throw new Error(`seed: cannot bill ${thisPeriod}: ${error.message}`);
	}

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	const periodTrigger = page.locator("#pay-allocation");
	// The amount field carries an id since #194, so address it directly.
	const amount = page.locator("#pay-amount");

	await selectOption(page, "Renter", renters[0]);
	await pinPeriod(page, thisPeriod);
	// Both seeded renters owe one 900.000 bill, so the prefill is the same figure
	// either way - what matters is that a typed amount does not survive the swap.
	await expect(amount).toHaveValue("900000");
	await fillByLabel(page, "Amount (IDR)", "100000");
	await expect(periodTrigger).toContainText(thisPeriod);

	// Another renter is a different debt: the period resets and the amount goes
	// back to that renter's payable, never the figure typed for the previous one.
	await selectOption(page, "Renter", renters[1]);
	await expect(page.getByTestId("allocation-toggle")).toContainText("oldest bills first");
	await expect(amount).toHaveValue("900000");

	// Changing the period keeps what was typed.
	await fillByLabel(page, "Amount (IDR)", "100000");
	await pinPeriod(page, thisPeriod);
	await expect(periodTrigger).toContainText(thisPeriod);
	await expect(amount).toHaveValue("100000");

	// Cancel leaves no payment behind (only these two contracts are checked: the
	// other spec in this file pays on the same tenant in parallel).
	await dialog(page).getByRole("button", { name: "Cancel" }).click();
	const { data: seededBills } = await c.from("bills").select("id").in("contract_id", contractIds);
	expect(seededBills?.length).toBe(2);
	const { data: payments } = await c
		.from("payments")
		.select("id")
		.in(
			"bill_id",
			(seededBills ?? []).map((b) => b.id),
		);
	expect(payments ?? []).toHaveLength(0);
});

test("an oldest-first run offers a receipt for each bill it paid", async ({ page, own }) => {
	const c = own.client;
	const { thisPeriod, prevPeriod } = await businessPeriods(c);

	const renter = uniqueName("RntFifo");
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent: "300000",
		startDate: `${prevPeriod}-01`,
	});
	for (const period of [prevPeriod, thisPeriod]) {
		const { error } = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
		if (error) throw new Error(`seed: cannot bill ${period}: ${error.message}`);
	}

	const { data: bills, error: billError } = await c
		.from("bills")
		.select("id, period, amount")
		.eq("contract_id", contractId)
		.order("period");
	if (billError || !bills) throw new Error(`seed: cannot read bills: ${billError?.message ?? "none"}`);
	expect(bills).toHaveLength(2);
	const total = bills.reduce((sum, b) => sum + Number(b.amount), 0);

	// The FIFO default spreads the money across both bills, so the result can name
	// both rows. Each receipt is addressed by its own period: one per bill, in the
	// order `record_payment` allocated them (#191).
	await recordPayment(page, renter, String(total));
	const result = page.getByTestId("payment-result");
	await expect(result).toContainText(`Payment recorded for ${renter}`);
	await expect(result).toContainText("across 2 bills");
	await expect(result.getByRole("button", { name: new RegExp(`Print receipt\\s*·\\s*${prevPeriod}`) })).toBeVisible();
	await expect(result.getByRole("button", { name: new RegExp(`Print receipt\\s*·\\s*${thisPeriod}`) })).toBeVisible();

	await result.getByRole("button", { name: new RegExp(`Print receipt\\s*·\\s*${prevPeriod}`) }).click();
	const receipt = page.locator("[data-slot=dialog-content]").filter({ hasText: "Payment receipt" });
	await expect(receipt).toBeVisible();
	await expect(receipt).toContainText(prevPeriod);
	await expect(receipt).toContainText(renter);

	const { data: after } = await c.from("bills").select("status").eq("contract_id", contractId);
	expect((after ?? []).every((b) => b.status === "paid")).toBe(true);
});
