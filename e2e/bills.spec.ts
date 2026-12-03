import { test, expect } from "@playwright/test";
import { ensureCreds, login, selectOption, uniqueName } from "./support/harness";
import { dbClient } from "../tests/support/db";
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

ensureCreds();

/** Rows of the selected month's table; the page now also shows an arrears table. */
const monthRows = (page: import("@playwright/test").Page) => page.getByTestId("bills-table").locator("tbody tr");

test("bills table exposes amount/paid/balance; new bill is unpaid with zero paid", async ({ page }) => {
	test.setTimeout(120_000);
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const rent = "800000";

	await login(page);
	await seedFixtures(await dbClient(), {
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

test("unpaid bills sort above paid; list defaults to current month", async ({ page }) => {
	test.setTimeout(120_000);
	const roomA = uniqueName("RmA");
	const roomB = uniqueName("RmB");
	const renterA = uniqueName("RntA");
	const renterB = uniqueName("RntB");
	const rent = "800000";

	const c = await dbClient();
	await login(page);
	await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: roomA,
		renter: renterA,
		rent,
	});
	await seedFixtures(c, {
		location: uniqueName("Loc2"),
		building: uniqueName("Bld2"),
		room: roomB,
		renter: renterB,
		rent,
	});
	await generateBillsApi(c);

	// list defaults to the current month
	await gotoApp(page, "/bills");
	await setPageSize(page);
	const now = new Date();
	await expect(page.locator("[data-testid=month-filter]").first()).toHaveText(
		`${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
	);
	// The month table says which period it shows and that the month filter applies.
	await expect(page.getByTestId("list-note")).toContainText(`${MONTHS[now.getMonth()]} ${now.getFullYear()}`);
	await expect(page.getByTestId("list-note")).toContainText("follows the month filter");

	// pay renterA fully → becomes paid; renterB stays unpaid
	await recordPayment(page, renterA, rent);
	await expect(page.getByText("Payment recorded")).toBeVisible();

	// unpaid (renterB) must render above paid (renterA)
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
	expect(await rowIndex(rowB)).toBeLessThan(await rowIndex(rowA));
});

test("backdated and upfront bill generation for selected period", async ({ page }) => {
	test.setTimeout(180_000);
	const now = new Date();
	const past = new Date(now.getFullYear(), now.getMonth() - 3, 1);
	const future = new Date(now.getFullYear(), now.getMonth() + 1, 1);

	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const rent = "800000";
	const c = await dbClient();
	await login(page);
	await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
		startDate: past.toISOString().slice(0, 10),
	});

	const pastPeriod = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, "0")}`;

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

test("add-bill dialog creates a single bill for the picked renter", async ({ page }) => {
	test.setTimeout(120_000);
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");

	await login(page);
	await seedFixtures(await dbClient(), {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent: "750000",
	});

	// A period no other spec generates for, so "already billed" cannot block
	// this dialog while the suite runs in parallel.
	const ahead = new Date();
	ahead.setDate(1);
	ahead.setMonth(ahead.getMonth() + 3);
	const period = `${ahead.getFullYear()}-${String(ahead.getMonth() + 1).padStart(2, "0")}`;

	await gotoApp(page, "/bills");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add bill" }).click();
	const dialog = page.locator("[data-slot=dialog-content]");
	await selectOption(page, "Contract", renter);
	// The info card confirms the contract behind the renter-only label.
	await expect(dialog.locator("[data-slot=contract-info-card]")).toContainText(room);
	await pickPeriod(page, ahead.getFullYear(), ahead.getMonth() + 1, dialog);
	await dialog.getByRole("button", { name: "Add bill" }).click();
	await expect(page.getByText(`Added bill for ${period}`)).toBeVisible();

	await pickPeriod(page, ahead.getFullYear(), ahead.getMonth() + 1);
	const row = monthRows(page).filter({ hasText: renter });
	await expect(row.getByText("unpaid")).toBeVisible();
	await expect(row.getByText("750.000")).toHaveCount(2); // amount + balance
});

test("arrears table lists past-due bills across every period", async ({ page }) => {
	test.setTimeout(180_000);
	const now = new Date();
	const past = new Date(now.getFullYear(), now.getMonth() - 3, 1);
	const future = new Date(now.getFullYear(), now.getMonth() + 1, 1);

	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");

	await login(page);
	await seedFixtures(await dbClient(), {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent: "900000",
		// Checked in three months ago, so the generated bill is already due.
		startDate: past.toISOString().slice(0, 10),
	});
	const pastPeriod = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, "0")}`;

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
