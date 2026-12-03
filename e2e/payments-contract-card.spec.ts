import { test, expect } from "@playwright/test";
import { ensureCreds, login, uniqueName, selectOption } from "./support/harness";
import { dbClient } from "../tests/support/db";
import { generateBillsApi, gotoApp, recordPayment, seedFixtures } from "./support/helpers";

ensureCreds();

test("payment picker splits arrears from current billing and shows the remaining balance", async ({ page }) => {
	test.setTimeout(120_000);
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const c = await dbClient();
	const rent = "850000";

	await login(page);
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
	});
	await generateBillsApi(c);

	// A 90 %-ish partial payment: the card must show the remainder, not the amount.
	// `recordPayment` waits for the RPC response; the assertions below read the row
	// state it leaves behind instead of the sonner toast, which auto-dismisses.
	await recordPayment(page, renter, "400000");

	const { data: bill, error } = await c
		.from("v_bills_list")
		.select("balance, due_stage")
		.eq("contract_id", contractId)
		.single();
	if (error || !bill) throw new Error(`card check: cannot read bill: ${error?.message ?? "none"}`);

	const balance = Number(bill.balance);
	const arrears = bill.due_stage === "arrears";

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Renter", renter);

	const card = page.locator("[data-slot=contract-info-card]");
	await expect(card).toBeVisible();
	// The balance line is labelled by the stage: arrears only once the due date
	// has passed, otherwise it is this period's bill.
	const line = card.locator(`[data-slot=outstanding-${arrears ? "arrears" : "current"}]`);
	await expect(line.getByText(arrears ? "Arrears" : "Current period")).toBeVisible();
	await expect(line.getByText(balance.toLocaleString("id-ID"))).toBeVisible();
	if (!arrears) await expect(card.locator("[data-slot=outstanding-arrears]")).toHaveCount(0);
	// The total line follows the split and still carries the whole unpaid amount.
	const total = card.locator("[data-slot=contract-outstanding-total]");
	await expect(total.getByText("Total", { exact: true })).toBeVisible();
	await expect(total.getByText(balance.toLocaleString("id-ID"))).toBeVisible();

	// A bill added ahead of time (Bills → Add bill allows a future period) is not
	// due yet: the card must not show it, the total must keep adding up only what
	// is payable, and the contract must stay in the picker so it can still be paid.
	const { error: genError } = await c.rpc("generate_bills_for_contract", {
		p_period: nextMonthPeriod(),
		p_contract_id: contractId,
	});
	if (genError) throw new Error(`card check: cannot bill next period: ${genError.message}`);

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	// Selecting it at all proves the contract with only-ahead billing is offered.
	await selectOption(page, "Renter", renter);
	await expect(card.getByText("Upcoming", { exact: true })).toHaveCount(0);
	await expect(card.locator("[data-slot=outstanding-upcoming]")).toHaveCount(0);
	await expect(total.getByText(balance.toLocaleString("id-ID"))).toBeVisible();
});

/** Next month as YYYY-MM, without relying on Date rollover at year end. */
function nextMonthPeriod(): string {
	const now = new Date();
	const year = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
	const month = String(((now.getMonth() + 1) % 12) + 1).padStart(2, "0");
	return `${year}-${month}`;
}
