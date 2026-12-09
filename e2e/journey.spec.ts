import { test, expect } from "./support/fixtures";
import { dialog, fillByLabel, selectOption, uniqueName } from "./support/harness";
import { clickGenerate, gotoApp, pickDate, recordPayment, seedRenter, seedRoom, setPageSize } from "./support/helpers";
import { isoDate, isoPeriod } from "../tests/support/dates";

/**
 * One tenant, one stay, the whole chain: check-in → bill → two payments →
 * check-out.
 *
 * Every other spec seeds the state its subject needs, so each link is proved
 * alone. Nothing proved the *chain*: a check-in that writes a due date, a bill
 * generated from it, a payment that settles it, and a refund computed from what
 * is left. That is where a regression survives four green specs.
 *
 * So this spec keeps the links and nothing else. What each link *means* is
 * `tests/integration/billing-flow.test.ts` — the room it occupies, the balance a
 * payment leaves, the contract and bill a check-out closes. Re-reading those here
 * added no coverage and put a PostgREST read after every click, which is the
 * shape that produced #269 and #295. The receipt at the end is the oracle: a
 * payment that did not land would leave arrears and shrink the refund.
 */
const RENT = 800_000;
const DEPOSIT = 500_000;

test("a stay walks check-in → bill → payments → check-out and leaves nothing behind", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Journey room");
	const renter = uniqueName("Journey renter");
	const renterId = await seedRenter(c, { name: renter });
	await seedRoom(c, {
		location: uniqueName("Journey loc"),
		building: uniqueName("Journey bld"),
		room,
		rent: String(RENT),
	});

	let contractId = "";

	await test.step("check in through the dialog, with a deposit", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.getByRole("button", { name: "Check-in", exact: true }).click();
		const dlg = dialog(page);
		await selectOption(page, "Renter", renter);
		await selectOption(page, "Room", room);
		// The rent comes from the room; the deposit is this contract's own.
		await dlg.getByRole("button", { name: "Change rent/deposit" }).click();
		await expect(dlg.locator("#ci-rent")).toHaveValue(String(RENT));
		await dlg.locator("#ci-deposit").fill(String(DEPOSIT));

		const today = isoDate();
		const [y, m, d] = today.split("-").map(Number);
		await pickDate(page, dlg.locator("[data-slot=date-picker-trigger]").first(), new Date(y, m - 1, d, 12));
		await dlg.getByRole("button", { name: "Check in" }).click();
		await expect(page.locator("tbody tr", { hasText: renter })).toContainText("Active");

		// The dialog wrote what the rest of the chain needs: an active contract, and
		// its id for the steps below. What check-in does to the room is
		// `billing-flow.test.ts`.
		const { data: contract, error } = await c
			.from("contracts")
			.select("id, deposit, active, start_date")
			.eq("renter_id", renterId)
			.single();
		expect(error, `read contract: ${error?.message}`).toBeNull();
		contractId = contract!.id;
		expect(Number(contract!.deposit)).toBe(DEPOSIT);
		expect(contract!.active).toBe(true);
		expect(contract!.start_date).toBe(today);
	});

	await test.step("checking out on the check-in day is refused with a reason", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.locator("tbody tr", { hasText: renter }).getByRole("button", { name: "Check out" }).click();
		await dialog(page).getByRole("button", { name: "Check out" }).click();
		// The sentence comes from the RPC (`check_out_contract`), and the dialog shows
		// it as-is — that is the point of #301: a rule stated in words instead of a
		// constraint name behind a generic failure.
		await expect(page.getByText(/cannot end on the day it starts/)).toBeVisible();
		await expect(dialog(page)).toBeVisible();
		await dialog(page).getByRole("button", { name: "Cancel" }).click();
		await expect(dialog(page)).toBeHidden();
	});

	// The stay is backdated by a month before it is billed: a stay cannot end on the
	// day it starts, and a browser test cannot advance the business day. The start
	// date is the only field the rest of the chain does not depend on — the bill, the
	// payments and the refund are unchanged.
	const startDate = new Date(`${isoDate()}T00:00:00Z`);
	startDate.setUTCDate(startDate.getUTCDate() - 30);
	const { error: backdateErr } = await c
		.from("contracts")
		.update({ start_date: startDate.toISOString().slice(0, 10) })
		.eq("id", contractId);
	expect(backdateErr).toBeNull();

	await test.step("the generated bill is this period's rent, unpaid", async () => {
		await gotoApp(page, "/bills");
		await setPageSize(page);
		await clickGenerate(page);

		const { data: bill, error } = await c
			.from("bills")
			.select("id, period, amount, status")
			.eq("contract_id", contractId)
			.single();
		expect(error, `read bill: ${error?.message}`).toBeNull();
		expect(bill!.period, "billed for the month of the check-in").toBe(isoPeriod());
		expect(Number(bill!.amount)).toBe(RENT);
		expect(bill!.status).toBe("unpaid");
	});

	await test.step("two payments settle the bill", async () => {
		// Partial first, then the remainder: the chain is the pair, and the split is
		// what makes the second one a settle rather than a single full payment. Each
		// payment answers on screen before the next starts, so a refusal names the
		// payment that was refused instead of surfacing only in the refund below.
		// What each one leaves on the bill is `billing-flow.test.ts`.
		const result = page.getByTestId("payment-result");

		await recordPayment(page, renter, "300000");
		await expect(result).toContainText(`Payment recorded for ${renter}`);

		await recordPayment(page, renter, String(RENT - 300_000));
		await expect(result).toContainText(`Payment recorded for ${renter}`);
	});

	await test.step("check out refunds the deposit whole, because nothing is owed", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tbody tr", { hasText: renter });
		await row.getByRole("button", { name: "Check out" }).click();
		await fillByLabel(page, "Deductions (IDR)", "0");

		const closed = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Check out" }).click();
		// The refund is `deposit - arrears - deductions`, computed at check-out: this
		// is the number that composes the whole chain, so it is read from the receipt.
		await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Checked out" })).toContainText(
			"deposit refund Rp 500.000",
		);
		expect((await closed).ok()).toBe(true);
		await expect(row.getByText("Closed")).toBeVisible();
		// The closed contract, the paid bill and the freed room are asserted in
		// `billing-flow.test.ts`; this spec stops at the receipt and the row.
	});
});
