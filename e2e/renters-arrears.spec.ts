// Renters list arrears (issue #125): the Arrears column, its sort and filter, and
// the tabbed detail dialog all read the same aggregation from Postgres
// (`v_renters_list` / `renter_detail`), on data seeded straight into the tenant —
// two renters who owe different amounts and one who owes nothing.
//
// Two tests, not one: the list's wiring (badge, sort, filter) and the dialog's
// tabs are different surfaces, and one red test held both. What the `incoming`
// badge does is `bill_stage` in `tests/integration/due-date.test.ts`; this spec
// used to insert a bill mid-test to see it, which proved the stage a second time
// and left the spec reading a row it had just written.
import { test, expect, type OwnTenant } from "./support/fixtures";
import { gotoApp, seedFixtures } from "./support/helpers";
import { dialog, uniqueName } from "./support/harness";
import { isoPeriod, periodEnd, shiftPeriod } from "../tests/support/dates";

/** Three renters: one owes 800.000, one 500.000, one has no contract at all. */
async function seedArrears(own: OwnTenant) {
	const client = own.client;
	// A couple of months back, so the due date has passed.
	const period = shiftPeriod(isoPeriod(), -2);
	const base = uniqueName("Arr");
	const bigOwed = `${base} B`;
	const smallOwed = `${base} A`;
	const clean = `${base} C`;

	for (const [renter, rent] of [
		[bigOwed, "800000"],
		[smallOwed, "500000"],
	] as const) {
		const fixtures = await seedFixtures(client, {
			location: uniqueName("Loc"),
			building: uniqueName("Bld"),
			room: uniqueName("K"),
			renter,
			rent,
			startDate: `${period}-01`,
			// The stay window ends with the billed month: another spec generates the
			// current month's bills for every active contract, and an out-of-window
			// contract is skipped, so the arrears figures stay exact.
			endDate: periodEnd(period),
		});
		const { error } = await client.rpc("generate_bills_for_contract", {
			p_period: period,
			p_contract_id: fixtures.contractId,
		});
		expect(error).toBeNull();
	}

	// A renter with no contract owes nothing and must carry no badge.
	const { error: renterError } = await client
		.from("renters")
		.insert({ tenant_id: own.tenantId, name: clean, phone: "081200000002" });
	expect(renterError).toBeNull();

	return { period, base, bigOwed, smallOwed, clean };
}

test("the renters list badges, sorts and filters arrears", async ({ page, own }) => {
	const { base, bigOwed, smallOwed, clean } = await seedArrears(own);
	await gotoApp(page, "/renters");

	// Narrow to the three seeded renters (the search box debounces). Search sits in
	// the toolbar, outside the filter popover.
	await page.locator("#filter-name").fill(base);
	const rows = page.locator("tbody tr");
	await expect(rows).toHaveCount(3);

	const rowOf = (name: string) => page.locator("tbody tr", { hasText: name });
	await expect(rowOf(bigOwed).getByTestId("renter-arrears-badge")).toHaveText("1");
	await expect(rowOf(smallOwed).getByTestId("renter-arrears-badge")).toHaveText("1");
	await expect(rowOf(clean).getByTestId("renter-arrears-badge")).toHaveCount(0);

	// Sort by Arrears: the largest debt first, without a direction click.
	await page.getByRole("button", { name: "Sort" }).click();
	await page.locator("[data-slot=popover-content]").getByRole("button", { name: "Arrears", exact: true }).click();
	await page.keyboard.press("Escape");
	await expect(rows.first()).toContainText(bigOwed);
	await expect(rows.nth(1)).toContainText(smallOwed);

	// Filter: only renters who owe.
	await page.getByRole("button", { name: /^Filter/ }).click();
	await page.locator("[data-slot=popover-content]").getByText("All renters").click();
	await page.locator("[role=option]", { hasText: "Has arrears" }).click();
	await page.keyboard.press("Escape");
	await expect(rows).toHaveCount(2);
	await expect(rowOf(clean)).toHaveCount(0);

	// And the ones who do not.
	await page.getByRole("button", { name: /^Filter/ }).click();
	await page.locator("[data-slot=popover-content]").getByText("Has arrears").click();
	await page.locator("[role=option]", { hasText: "No arrears" }).click();
	await page.keyboard.press("Escape");
	await expect(rows).toHaveCount(1);
	await expect(rowOf(clean)).toHaveCount(1);
});

test("the detail dialog splits a renter's arrears from the current period", async ({ page, own }) => {
	const { period, base, bigOwed } = await seedArrears(own);
	await gotoApp(page, "/renters");
	await page.locator("#filter-name").fill(base);

	const row = page.locator("tbody tr", { hasText: bigOwed });
	await expect(row).toHaveCount(1);
	await row.getByRole("button", { name: "Details", exact: true }).click();

	const dlg = dialog(page);
	await expect(dlg.getByRole("heading", { name: bigOwed })).toBeVisible();
	// Summary: arrears are the overdue bill; nothing is billed for the current month.
	await expect(dlg.getByTestId("detail-arrears-total")).not.toHaveText(/^Rp\s*0$/);

	await dlg.getByRole("tab", { name: /Arrears/ }).click();
	const arrearsTable = dlg.getByTestId("detail-arrears-table");
	await expect(arrearsTable).toContainText(period);
	await expect(arrearsTable.locator("tbody tr")).toHaveCount(1);

	// Nothing is payable this month, so the Payment tab says so instead of drawing an
	// empty table.
	await dlg.getByRole("tab", { name: "Payment", exact: true }).click();
	await expect(dlg.getByTestId("detail-payment-empty")).toBeVisible();

	// The edit form stays reachable from the Info tab.
	await dlg.getByRole("tab", { name: "Info" }).click();
	await dlg.getByRole("button", { name: "Edit renter" }).click();
	await expect(page.locator("[data-slot=dialog-content]").getByRole("heading", { name: "Edit renter" })).toBeVisible();
});
