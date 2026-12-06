import { test, expect } from "./support/fixtures";
import { uniqueName, selectOption } from "./support/harness";
import { businessPeriods, gotoApp, recordPayment, seedFixtures } from "./support/helpers";
import { periodEnd, shiftPeriod } from "../tests/support/dates";

/**
 * The card splits a contract's open bills into arrears and the current period,
 * and its total counts only what is payable.
 *
 * The expected figures below follow from the facts this test controls — the rent,
 * the payment, and due dates placed far from both stage boundaries — never from
 * `due_stage`, which is the column the card itself reads. Reading the stage back
 * would make the test pass whenever the split was wrong: that was #279.
 */
const idr = (amount: number): string => amount.toLocaleString("id-ID");

test("payment picker splits arrears from the current period and totals only what is payable", async ({
	page,
	own,
}) => {
	const c = own.client;
	const renter = uniqueName("Rnt");
	const rent = 850_000;
	const paid = 400_000;
	const { thisPeriod, prevPeriod, nextPeriod } = await businessPeriods(c);

	// The window is pinned so "not due yet" cannot depend on a tenant default: with
	// seven days, a bill dated at the end of next month is upcoming, not incoming.
	const { error: windowErr } = await c
		.from("tenants")
		.update({ invoice_incoming_days: 7 })
		.eq("id", own.tenantId);
	expect(windowErr).toBeNull();

	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent: String(rent),
		startDate: `${prevPeriod}-01`,
	});

	// One bill already past its due date (the previous period ended before today),
	// and one for the current period due at the end of the next month: unambiguously
	// arrears and not-yet-due, whatever day of the month the suite runs on.
	const bill = (period: string, dueDate: string) =>
		c.from("bills").insert({
			tenant_id: own.tenantId,
			contract_id: contractId,
			period,
			amount: rent,
			due_date: dueDate,
		});
	expect((await bill(prevPeriod, periodEnd(prevPeriod))).error).toBeNull();
	expect((await bill(thisPeriod, periodEnd(nextPeriod))).error).toBeNull();

	// FIFO puts the payment on the older bill, so the remainder is arithmetic this
	// test knows: rent minus what it just paid.
	await recordPayment(page, renter, String(paid));
	const arrears = rent - paid;

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Renter", renter);

	const card = page.locator("[data-slot=contract-info-card]");
	await expect(card).toBeVisible();

	await test.step("the arrears line carries the remainder, not the amount", async () => {
		const line = card.locator("[data-slot=outstanding-arrears]");
		await expect(line).toContainText("Arrears");
		await expect(line).toContainText(idr(arrears));
		await expect(line).not.toContainText(idr(rent));
	});

	await test.step("the current period is its own line, at its full amount", async () => {
		const line = card.locator("[data-slot=outstanding-current]");
		await expect(line).toContainText("Current period");
		await expect(line).toContainText(idr(rent));
	});

	await test.step("the total adds the two payable lines", async () => {
		const total = card.locator("[data-slot=contract-outstanding-total]");
		await expect(total).toContainText("Total");
		await expect(total).toContainText(idr(arrears + rent));
	});

	// A bill dated further out is not payable yet (Bills → Add bill allows a future
	// period): the total must not move, and the contract must stay in the picker so
	// the payable part can still be collected.
	await test.step("a bill that is not due yet stays out of the total", async () => {
		const future = shiftPeriod(nextPeriod, 1);
		const { error } = await bill(future, periodEnd(future));
		expect(error).toBeNull();

		await gotoApp(page, "/payments");
		await page.getByRole("button", { name: "Record payment" }).click();
		// Being offered at all is the assertion: the contract still has payable bills.
		await selectOption(page, "Renter", renter);

		const total = card.locator("[data-slot=contract-outstanding-total]");
		await expect(total).toContainText(idr(arrears + rent));
		// The third bill would add `rent` to the total if it leaked in.
		await expect(total).not.toContainText(idr(arrears + rent + rent));
	});
});
