import { test, expect } from "./support/fixtures";
import { isoDate, isoPeriod, monthDate } from "../tests/support/dates";
import { uniqueName } from "./support/harness";
import { MONTHS, gotoApp, pickPeriod, seedFixtures } from "./support/helpers";

// The dashboard evaluates occupancy, arrears and contracts "as of" the selected
// month. The aggregation itself is proved without a browser —
// tests/integration/occupancy-views.test.ts and renters-arrears.test.ts — so this
// spec only has to show the page asks for the month it displays and renders the
// answer: one month with a stay in it, one month before it, and the all-months
// fallback.
test("dashboard evaluates occupancy, arrears and contracts as of the selected month", async ({ page, own }) => {
	const c = own.client;
	const loc = uniqueName("LocP");
	const bld = uniqueName("BldP");
	const room = uniqueName("RmP");
	const renter = uniqueName("RntP");
	const start = monthDate(-2, 5);
	// Ended inside the following month, i.e. within 30 days of the end of `start`'s
	// month: the contracts card flags it as "30d" rather than "60d" or "ended".
	const end = monthDate(-1, 20);
	const billPeriod = isoPeriod(start);
	const rent = 500000;

	const { contractId } = await seedFixtures(c, {
		location: loc,
		building: bld,
		room,
		renter,
		rent: String(rent),
		startDate: isoDate(start),
		endDate: isoDate(end),
	});
	// A stay that ended is not active. `seedFixtures` inserts an open-ended contract,
	// so the end date is set above and the flag cleared here.
	const { error: endErr } = await c.from("contracts").update({ active: false }).eq("id", contractId);
	expect(endErr).toBeNull();
	const { error: billErr } = await c.from("bills").insert({
		tenant_id: own.tenantId,
		contract_id: contractId,
		period: billPeriod,
		amount: rent,
		due_date: `${billPeriod}-10`,
		status: "unpaid",
	});
	expect(billErr).toBeNull();

	const pickMonth = (target: Date) => pickPeriod(page, target.getFullYear(), target.getMonth() + 1);

	await gotoApp(page, "/dashboard");
	// Wait for the first load to finish instead of sleeping: the skeletons are
	// rendered only while `loading` is true.
	await expect(page.locator("[data-slot=skeleton]")).toHaveCount(0);

	// The filter opens on the business month, not on the browser's clock — the label
	// is the only place that says which month the cards below are reporting.
	const { data: today } = await c.rpc("business_today");
	const [businessYear, businessMonth] = (today as string).split("-").map(Number);
	await expect(page.locator("[data-testid=month-filter]").first()).toHaveText(
		new RegExp(`${MONTHS[businessMonth - 1]} ${businessYear}`),
	);

	const occ = page.locator("[data-slot=card]", { hasText: "Occupancy" });
	const arrears = page.getByTestId("dashboard-arrears-card");

	await test.step("the month with the stay counts it, quotes its arrears and flags the contract", async () => {
		await pickMonth(start);
		await expect(occ.locator("li", { hasText: loc })).toContainText("1/1");
		await expect(
			occ.getByText(`Rooms with a contract in ${MONTHS[start.getMonth()]} ${start.getFullYear()}`),
		).toBeVisible();
		// The card lists only bills whose due date has passed, and says so in its own
		// label as well as on the row.
		await expect(arrears.locator("li", { hasText: renter })).toContainText(`due ${billPeriod}-10`);
		await expect(
			arrears.getByText(`Bills past due on or before ${MONTHS[start.getMonth()]} ${start.getFullYear()}`),
		).toBeVisible();

		const contractCard = page.getByTestId("dashboard-contracts-card");
		await expect(contractCard.locator("li", { hasText: renter })).toHaveCount(1);
		// A closed stay carries no badge, because nothing is left to do (#391). The row is
		// here because it covers this month, and that is what this step reads.
		await expect(contractCard.locator("li", { hasText: renter })).not.toContainText("30d");
	});

	await test.step("the month before it counts nothing and owes nothing", async () => {
		await pickMonth(monthDate(-3));
		await expect(occ.locator("li", { hasText: loc })).toContainText("0/1");
		await expect(arrears.locator("li", { hasText: renter })).toHaveCount(0);
	});

	await test.step("all months falls back to the live room status", async () => {
		await page.locator("[data-testid=month-filter]").first().click();
		await page.getByRole("button", { name: "All months" }).click();
		await expect(occ.locator("li", { hasText: loc })).toContainText("0/1");
		await expect(occ.getByText("Current room status")).toBeVisible();
	});
});
