import { test, expect } from "./support/fixtures";
import { dialog, selectOption, uniqueName } from "./support/harness";
import { businessFields, isoDate, isoPeriod, monthDate } from "../tests/support/dates";
import {
	MONTHS,
	clickGenerate,
	generateBills,
	generateBillsApi,
	gotoApp,
	pickPeriod,
	setPageSize,
	recordPayment,
	seedFixtures,
} from "./support/helpers";

/** Rows of the selected month's table; the page now also shows an arrears table. */
const monthRows = (page: import("@playwright/test").Page) => page.getByTestId("bills-table").locator("tbody tr");

test("bills table exposes amount/paid/balance; new bill is unpaid with zero paid", async ({ page, own }) => {
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const rent = "800000";

	await seedFixtures(own.client, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
	});
	await generateBills(page);

	const heads = page.getByTestId("bills-table").locator("thead th");
	await expect(heads).toContainText(["Paid", "Balance"]);

	const billRow = monthRows(page).filter({ hasText: renter });
	await expect(billRow.getByText("unpaid")).toBeVisible();
	const zero = (0).toLocaleString("id-ID", {
		style: "currency",
		currency: "IDR",
		maximumFractionDigits: 0,
	});
	await expect(billRow.getByText(zero)).toBeVisible();
	await expect(billRow.getByText(Number(rent).toLocaleString("id-ID"))).toHaveCount(2); // Amount + Balance
});

test("bills default order: due date then location; list defaults to current month", async ({ page, own }) => {
	const roomA = uniqueName("RmA");
	const roomB = uniqueName("RmB");
	const renterA = uniqueName("RntA");
	const renterB = uniqueName("RntB");
	const rent = "800000";

	const c = own.client;
	// The location prefixes fix the alphabetical order, so the tiebreak below is
	// deterministic no matter what suffix uniqueName appends.
	await seedFixtures(c, {
		location: uniqueName("A-Loc"),
		building: uniqueName("Bld"),
		room: roomA,
		renter: renterA,
		rent,
	});
	await seedFixtures(c, {
		location: uniqueName("B-Loc"),
		building: uniqueName("Bld2"),
		room: roomB,
		renter: renterB,
		rent,
	});
	await generateBillsApi(c);

	// list defaults to the current month
	await gotoApp(page, "/bills");
	await setPageSize(page);
	const today = businessFields();
	const currentMonth = `${MONTHS[today.month - 1]} ${today.year}`;
	await expect(page.locator("[data-testid=month-filter]").first()).toHaveText(currentMonth);
	// The month table says which period it shows and that the month filter applies.
	await expect(page.getByTestId("list-note")).toContainText(currentMonth);
	await expect(page.getByTestId("list-note")).toContainText("follows the month filter");

	// pay renterA fully → becomes paid; renterB stays unpaid
	// No toast assertion: `recordPayment` already waits for the RPC response, and the
	// paid badge below is the durable state the toast only announces.
	await recordPayment(page, renterA, rent);

	// Both bills share a due date, so the default tiebreak is location asc: the
	// paid renterA (A-Loc) must render above unpaid renterB (B-Loc).
	await gotoApp(page, "/bills");
	await setPageSize(page);
	const rowA = monthRows(page).filter({ hasText: renterA });
	const rowB = monthRows(page).filter({ hasText: renterB });
	await expect(rowB.getByText("unpaid")).toBeVisible();
	await expect(rowA.getByText("paid")).toBeVisible();
	// `locator.evaluate` hands back an Element, which has no rowIndex. These are
	// table rows (tbody tr), so the cast states what the selector already knows -
	// and lets `tsc` check the rest of the spec instead of skipping it.
	const rowIndex = (locator: typeof rowA) => locator.evaluate((el) => (el as HTMLTableRowElement).rowIndex);
	expect(await rowIndex(rowA)).toBeLessThan(await rowIndex(rowB));
});

test("backdated and upfront bill generation for selected period", async ({ page, own }) => {
	const past = monthDate(-3);
	const future = monthDate(1);

	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const rent = "800000";
	const c = own.client;
	await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
		startDate: isoDate(past),
	});

	const pastPeriod = isoPeriod(past);

	// backdated: generate a past month within the stay window
	await gotoApp(page, "/bills");
	await setPageSize(page);
	await pickPeriod(page, past.getFullYear(), past.getMonth() + 1);
	// #183: the label names the month in prose; the raw YYYY-MM period never shows.
	const generateButton = page.getByRole("button", { name: /^Generate .+ bills$/ });
	await expect(generateButton).toContainText(`${MONTHS[past.getMonth()]} ${past.getFullYear()}`);
	await expect(generateButton).not.toContainText(pastPeriod);
	await clickGenerate(page);
	const row = monthRows(page).filter({ hasText: renter });
	await expect(row).toBeVisible({ timeout: 30_000 });
	await expect(row.getByText("unpaid")).toBeVisible({ timeout: 30_000 });

	// idempotent regenerate: still exactly one bill
	await clickGenerate(page);
	await expect(monthRows(page).filter({ hasText: renter })).toHaveCount(1, { timeout: 30_000 });

	// upfront: generate a future month
	await pickPeriod(page, future.getFullYear(), future.getMonth() + 1);
	await clickGenerate(page);
	await expect(monthRows(page).filter({ hasText: renter })).toHaveCount(1, { timeout: 30_000 });
	await expect(row.getByText("unpaid")).toBeVisible({ timeout: 30_000 });
});

test("add-bill dialog creates a single bill for the picked renter", async ({ page, own }) => {
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");

	await seedFixtures(own.client, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent: "750000",
	});

	// A period no other spec generates for, so "already billed" cannot block
	// this dialog while the suite runs in parallel.
	const ahead = monthDate(3);
	const period = isoPeriod(ahead);

	await gotoApp(page, "/bills");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add bill" }).click();
	await selectOption(page, "Contract", renter);
	// The info card confirms the contract behind the renter-only label.
	await expect(dialog(page).locator("[data-slot=contract-info-card]")).toContainText(room);
	await pickPeriod(page, ahead.getFullYear(), ahead.getMonth() + 1, dialog(page));
	await dialog(page).getByRole("button", { name: "Add bill" }).click();
	await expect(page.getByText(`Added bill for ${period}`)).toBeVisible();

	await pickPeriod(page, ahead.getFullYear(), ahead.getMonth() + 1);
	const row = monthRows(page).filter({ hasText: renter });
	await expect(row.getByText("unpaid")).toBeVisible();
	await expect(row.getByText("750.000")).toHaveCount(2); // amount + balance
});

test("arrears table lists past-due bills across every period", async ({ page, own }) => {
	const past = monthDate(-3);
	const future = monthDate(1);

	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");

	await seedFixtures(own.client, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent: "900000",
		// Checked in three months ago, so the generated bill is already due.
		startDate: isoDate(past),
	});
	const pastPeriod = isoPeriod(past);

	await gotoApp(page, "/bills");
	await setPageSize(page);
	await pickPeriod(page, past.getFullYear(), past.getMonth() + 1);
	await clickGenerate(page);

	const arrearsRows = page.getByTestId("arrears-table").locator("tbody tr", { hasText: renter });
	await expect(arrearsRows).toHaveCount(1, { timeout: 30_000 });
	await expect(arrearsRows).toContainText(pastPeriod);

	// The header reports the whole arrears set (count + outstanding), and the table
	// pages like every other list instead of capping the rows.
	await expect(page.getByTestId("arrears-summary")).toContainText(/bills? · Rp/);
	await expect(page.getByTestId("arrears-card").getByTestId("pagination-summary")).toContainText(/of \d+/);

	// The month filter must not narrow the arrears table: a later month keeps it.
	await pickPeriod(page, future.getFullYear(), future.getMonth() + 1);
	await expect(page.getByTestId("arrears-table").locator("tbody tr", { hasText: renter })).toHaveCount(1, {
		timeout: 30_000,
	});
});

test("free-text search narrows bills to the matching renter", async ({ page, own }) => {
	const c = own.client;
	const renterA = uniqueName("SearchA");
	const renterB = uniqueName("SearchB");
	for (const renter of [renterA, renterB]) {
		await seedFixtures(c, {
			location: uniqueName("Search loc"),
			building: uniqueName("Search bld"),
			room: uniqueName("Search room"),
			renter,
			rent: "500000",
		});
	}
	await generateBillsApi(c);

	await test.step("typing a renter name filters the server-side list", async () => {
		await gotoApp(page, "/bills");
		await setPageSize(page);
		await page.locator("#filter-search").fill(renterA);
		await expect(monthRows(page)).toHaveCount(1);
		await expect(monthRows(page).first()).toContainText(renterA);
	});

	await test.step("clearing the search restores both bills", async () => {
		await page.locator("#filter-search").fill("");
		await expect(monthRows(page)).toHaveCount(2);
	});
});
