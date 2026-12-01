// Renters list arrears (issue #125): the Arrears column, its sort and filter, and
// the tabbed detail dialog all read the same aggregation from Postgres
// (v_renters_list / renter_detail), so they are exercised together on data
// seeded straight into the tenant: two renters who owe different amounts and one
// who owes nothing.
import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { gotoApp, seedFixtures } from "./support/helpers";
import { ensureCreds, login, uniqueName } from "./support/harness";

ensureCreds();

/** Last calendar day of a YYYY-MM period. */
function monthEnd(period: string): string {
	const [y, m] = period.split("-").map(Number);
	const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return `${period}-${String(lastDay).padStart(2, "0")}`;
}

/** A YYYY-MM period a couple of months back, so its due date has passed. */
function monthsAgo(n: number): string {
	const d = new Date();
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() - n);
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

test("the renters list shows, sorts and filters arrears; the dialog splits them", async ({ page }) => {
	const client = await dbClient();
	const period = monthsAgo(2);
	const base = uniqueName("Arr");
	const bigOwed = `${base} B`;
	const smallOwed = `${base} A`;
	const clean = `${base} C`;

	// Two renters with one overdue bill each (Rp 800.000 and Rp 500.000).
	let bigContractId = "";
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
			endDate: monthEnd(period),
		});
		if (renter === bigOwed) bigContractId = fixtures.contractId;
		const { error } = await client.rpc("generate_bills_for_contract", {
			p_period: period,
			p_contract_id: fixtures.contractId,
		});
		expect(error).toBeNull();
	}

	// A renter with no contract owes nothing and must carry no badge.
	const { data: member } = await client.from("memberships").select("tenant_id").limit(1).single();
	const { error: renterError } = await client
		.from("renters")
		.insert({ tenant_id: member!.tenant_id, name: clean, phone: "081200000002" });
	expect(renterError).toBeNull();

	await login(page);
	await gotoApp(page, "/renters");

	// Narrow to the three seeded renters (the search box debounces).
	await page.getByRole("button", { name: /^Filter/ }).click();
	await page.locator("#filter-name").fill(base);
	await page.keyboard.press("Escape");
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

	// Back to everyone who owes, then open the detail dialog.
	await page.getByRole("button", { name: /^Filter/ }).click();
	await page.locator("[data-slot=popover-content]").getByText("No arrears").click();
	await page.locator("[role=option]", { hasText: "Has arrears" }).click();
	await page.keyboard.press("Escape");
	await expect(rows).toHaveCount(2);

	await rowOf(bigOwed).getByTitle("Details").click();
	const dialog = page.locator("[data-slot=dialog-content]");
	await expect(dialog.getByRole("heading", { name: bigOwed })).toBeVisible();
	// Summary: arrears are the overdue bill; nothing is billed for the current month.
	await expect(dialog.getByTestId("detail-arrears-total")).not.toHaveText(/^Rp\s*0$/);

	await dialog.getByRole("tab", { name: /Arrears/ }).click();
	const arrearsTable = dialog.getByTestId("detail-arrears-table");
	await expect(arrearsTable).toContainText(period);
	await expect(arrearsTable.locator("tbody tr")).toHaveCount(1);

	await dialog.getByRole("tab", { name: "Payment", exact: true }).click();
	await expect(dialog.getByTestId("detail-payment-empty")).toBeVisible();

	// Bill the current month inside the incoming window (due in two business
	// days): the Payment tab then shows the bill with its `incoming` badge.
	await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
	const { data: today } = await client.rpc("business_today");
	const dueDate = new Date(`${today}T00:00:00Z`);
	dueDate.setUTCDate(dueDate.getUTCDate() + 2);
	const { error: billError } = await client.from("bills").insert({
		tenant_id: member!.tenant_id,
		contract_id: bigContractId,
		period: String(today).slice(0, 7),
		amount: 800_000,
		due_date: dueDate.toISOString().slice(0, 10),
	});
	expect(billError).toBeNull();

	await rowOf(bigOwed).getByTitle("Details").click();
	await dialog.getByRole("tab", { name: "Payment", exact: true }).click();
	const paymentTable = dialog.getByTestId("detail-payment-table");
	await expect(paymentTable).toContainText("incoming");

	// The edit form stays reachable from the Info tab.
	await dialog.getByRole("tab", { name: "Info" }).click();
	await dialog.getByRole("button", { name: "Edit renter" }).click();
	await expect(page.locator("[data-slot=dialog-content]").getByRole("heading", { name: "Edit renter" })).toBeVisible();
});
