import { test, expect } from "@playwright/test";
import { ensureCreds, fillByLabel, login, uniqueName, selectOption } from "./support/harness";
import { dbClient } from "../tests/support/db";
import { gotoApp, seedFixtures } from "./support/helpers";

ensureCreds();

const dialog = (page: import("@playwright/test").Page) => page.locator("[data-slot=dialog-content]");

/** Shift a YYYY-MM period by `months` (negative goes back). */
function monthOffset(period: string, months: number): string {
	const [y, m] = period.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7);
}

test("a payment pinned to a chosen period leaves the older unpaid bill alone", async ({ page }) => {
	test.setTimeout(120_000);
	const c = await dbClient();
	const rent = "900000";

	// The business month, so the periods match what generate_bills bills for.
	const { data: businessToday } = await c.rpc("business_today");
	const thisPeriod = String(businessToday).slice(0, 7);
	const prevPeriod = monthOffset(thisPeriod, -1);

	await login(page);
	const renter = uniqueName("Rnt");
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent,
		// Two months of stay, so both periods can be billed.
		startDate: `${prevPeriod}-01`,
	});
	for (const period of [prevPeriod, thisPeriod]) {
		const { error } = await c.rpc("generate_bills", { p_period: period, p_contract_id: contractId });
		if (error) throw new Error(`seed: cannot bill ${period}: ${error.message}`);
	}

	const { data: bills, error: billError } = await c
		.from("bills")
		.select("id, period, amount")
		.eq("contract_id", contractId)
		.order("period");
	if (billError || !bills) throw new Error(`seed: cannot read bills: ${billError?.message ?? "none"}`);
	const prevBill = bills.find((b) => b.period === prevPeriod)!;
	const thisBill = bills.find((b) => b.period === thisPeriod)!;

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Contract", renter);
	// Oldest first (FIFO) is the default; choosing the newer period is the point.
	await selectOption(page, "Period", thisPeriod);

	// The card drops the split for the chosen period and shows that balance.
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
	await expect(page.getByText("Payment recorded")).toBeVisible();

	const { data: after } = await c
		.from("bills")
		.select("id, period, status")
		.eq("contract_id", contractId)
		.order("period");
	expect(after?.find((b) => b.id === thisBill.id)?.status).toBe("partial");
	expect(after?.find((b) => b.id === prevBill.id)?.status).toBe("unpaid");

	const { data: paid } = await c
		.from("payments")
		.select("bill_id, amount")
		.eq("tenant_id", await tenantId(c));
	const onThis = (paid ?? []).filter((p) => p.bill_id === thisBill.id).reduce((s, p) => s + Number(p.amount), 0);
	const onPrev = (paid ?? []).filter((p) => p.bill_id === prevBill.id).reduce((s, p) => s + Number(p.amount), 0);
	expect(onThis).toBe(100000);
	expect(onPrev).toBe(0);
});

async function tenantId(c: Awaited<ReturnType<typeof dbClient>>): Promise<string> {
	const { data } = await c.from("memberships").select("tenant_id").limit(1).single();
	if (!data) throw new Error("no membership for the test account");
	return data.tenant_id as string;
}
