import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { isoDate, isoPeriod, monthDate, periodEnd } from "../tests/support/dates";
import { ensureCreds, login, uniqueName } from "./support/harness";
import { MONTHS, gotoApp, pickPeriod, seedFixtures } from "./support/helpers";

ensureCreds();

// The cash-flow card carries the running position into a selected month: an
// expense booked before the month must land in `Previous Balance`, and the
// month's own income must move `Balance` without touching the carried-in figure.
test("cash flow carries the previous balance into the selected month", async ({ page }) => {
	test.setTimeout(180_000);
	const c = await dbClient();
	const { data: member } = await c.from("memberships").select("tenant_id").limit(1).single();
	const tenantId = member!.tenant_id as string;

	const start = monthDate(-2);
	const month = isoPeriod(start);
	const monthBefore = monthDate(-3, 15);
	const expenseBefore = 300_000;
	const income = 200_000;

	// A contract in the selected month, so its bill can carry a payment dated in
	// that same month: income of the month, not of the months before it.
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("LocC"),
		building: uniqueName("BldC"),
		room: uniqueName("RmC"),
		renter: uniqueName("RntC"),
		rent: "500000",
		startDate: isoDate(start),
		endDate: periodEnd(isoPeriod(start)),
	});

	const expense = await c
		.from("expenses")
		.insert({ tenant_id: tenantId, amount: expenseBefore, date: isoDate(monthBefore), notes: "cashflow e2e" })
		.select("id")
		.single();
	expect(expense.error).toBeNull();

	const bill = await c
		.from("bills")
		.insert({
			tenant_id: tenantId,
			contract_id: contractId,
			period: month,
			amount: 500_000,
			due_date: `${month}-10`,
			status: "partial",
		})
		.select("id")
		.single();
	expect(bill.error).toBeNull();
	const payment = await c
		.from("payments")
		.insert({ tenant_id: tenantId, bill_id: bill.data!.id, amount: income, date: `${month}-05`, method: "cash" })
		.select("id")
		.single();
	expect(payment.error).toBeNull();

	await login(page);
	await gotoApp(page, "/dashboard");
	await expect(page.locator("[data-slot=skeleton]")).toHaveCount(0);

	await pickPeriod(page, start.getFullYear(), start.getMonth() + 1);
	const cashflow = page.locator("[data-slot=card]", { hasText: "Cash Flow" });
	await expect(cashflow.getByText(`Cash Flow · ${MONTHS[start.getMonth()]} ${start.getFullYear()}`)).toBeVisible();

	const balances = page.getByTestId("cashflow-balances");
	await expect(balances).toBeVisible();
	// Previous balance = the expense booked before the month (no earlier income).
	await expect(page.getByTestId("cashflow-previous")).toHaveText("-Rp 300.000");
	// Balance = previous balance + the month's income (no expenses in it).
	await expect(page.getByTestId("cashflow-balance")).toHaveText("-Rp 100.000");
	await expect(page.getByTestId("cashflow-net")).toHaveText("Rp 200.000");

	// `All months` has nothing before it: the carried-in pair is hidden there.
	await page.locator("[data-testid=month-filter]").first().click();
	await page.getByRole("button", { name: "All months" }).click();
	await expect(cashflow.getByText("Cash Flow · All months")).toBeVisible();
	await expect(balances).toHaveCount(0);
});
