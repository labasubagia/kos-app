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
	await recordPayment(page, renter, "400000");
	await expect(page.getByText("Payment recorded")).toBeVisible();

	const { data: bill, error } = await c
		.from("v_bills_list")
		.select("balance, due_date, due_stage")
		.eq("contract_id", contractId)
		.single();
	if (error || !bill) throw new Error(`card check: cannot read bill: ${error?.message ?? "none"}`);

	const balance = Number(bill.balance);
	const arrears = bill.due_stage === "arrears";

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Contract", renter);

	const card = page.locator("[data-slot=contract-info-card]");
	await expect(card).toBeVisible();
	// The balance line is labelled by the stage: arrears only once the due date
	// has passed, otherwise it is this period's bill.
	await expect(card.getByText(arrears ? "Arrears" : "Current period", { exact: true })).toBeVisible();
	await expect(card.getByText(balance.toLocaleString("id-ID"))).toBeVisible();
	if (!arrears) await expect(card.getByText("Arrears", { exact: true })).toHaveCount(0);
});
