import { test, expect, type OwnTenant, type Page } from "./support/fixtures";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uniqueName } from "./support/harness";
import { isoDate } from "../tests/support/dates";
import { gotoApp, seedFixtures } from "./support/helpers";

/** The one payment and one expense this file seeds: the tiles' expected values. */
const SEED_INCOME = 400_000;
const SEED_EXPENSE = 123_000;

/** A finance tile's number. */
const tile = async (page: Page, id: string): Promise<number> => amountOf(await page.getByTestId(id).textContent());

/** "Rp 1.234.567" / "-Rp 100" → number. */
function amountOf(text: string | null): number {
	return Number((text ?? "").replace(/[^\d-]/g, "") || "0");
}

// The page needs at least one payment and one expense to leave its empty state,
// so the test seeds both for its own tenant: a contract, its bill, a payment
// against it and an expense, all dated today.
async function seedMoney(c: SupabaseClient, tenantId: string): Promise<void> {
	const today = isoDate();
	const month = today.slice(0, 7);

	const { contractId } = await seedFixtures(c, {
		location: uniqueName("LocFin"),
		building: uniqueName("BldFin"),
		room: uniqueName("RmFin"),
		renter: uniqueName("RntFin"),
		rent: "400000",
	});

	const { data: bill, error: billError } = await c
		.from("bills")
		.insert({ tenant_id: tenantId, contract_id: contractId, period: month, amount: 400_000, due_date: `${month}-10` })
		.select("id")
		.single();
	if (billError) throw new Error(`finance seed: bill: ${billError.message}`);

	const { error: paymentError } = await c
		.from("payments")
		.insert({ tenant_id: tenantId, bill_id: bill.id, date: today, amount: SEED_INCOME, method: "cash" });
	if (paymentError) throw new Error(`finance seed: payment: ${paymentError.message}`);

	const { error: expenseError } = await c
		.from("expenses")
		.insert({ tenant_id: tenantId, amount: SEED_EXPENSE, date: today, notes: "finance e2e expense" });
	if (expenseError) throw new Error(`finance seed: expense: ${expenseError.message}`);
}

// Seed one payment and one expense, then open the page through the sidebar.
async function openFinance(page: Page, own: OwnTenant): Promise<void> {
	await seedMoney(own.client, own.tenantId);
	const nav = page.getByRole("link", { name: "Finance" });
	await expect(nav).toBeVisible();
	await nav.click();
	await expect(page).toHaveURL(/\/finance$/);
	await expect(page.getByRole("heading", { name: "Finance" })).toBeVisible();
}

// The Finance page is the only place that shows lifetime totals and the balance
// trend at once. Other e2e suites post payments and expenses in parallel, so these
// tests assert what the seed implies instead of fixed all-time figures.
//
// Two tests: the page's data (tiles, chart, history) and its shell (the range menu
// and the range calendar). One red test held both, and the shell steps re-rendered
// a page they did not need.
test("the finance page shows the seeded totals, the chart and the history", async ({ page, own }) => {
	await openFinance(page, own);

	const chart = page.getByTestId("line-chart");

	await test.step("each tile shows the figure the seed implies", async () => {
		// The expected numbers come from the rows seeded above, not from the other
		// tiles: `financeTotals` (income - expenses, and the month count) has its own
		// unit test in `src/lib/logic/__tests__/finance.test.ts`, so recomputing it
		// here would only assert that the page agrees with itself.
		expect(await tile(page, "finance-income")).toBe(SEED_INCOME);
		expect(await tile(page, "finance-expenses")).toBe(SEED_EXPENSE);
		expect(await tile(page, "finance-net")).toBe(SEED_INCOME - SEED_EXPENSE);
		// "Months with payment": one payment, dated today.
		expect(await tile(page, "finance-months")).toBe(1);
	});

	await test.step("the chart draws", async () => {
		// The plot draws a line and the filled area under it. The sign-colour runs and
		// the x-axis layout (label format, spacing, diagonal rotation) are pure
		// functions in `src/lib/logic/finance.ts`, pinned by
		// tests/unit/chart-axis.test.ts — the browser only has to show the result.
		await expect(chart).toBeVisible();
		// Counted, not `toBeVisible`: the sign-coloured series is one path per colour
		// run, and a run that sits on the zero baseline is a zero-height path, which
		// Playwright reports as hidden even though it is drawn.
		expect(await chart.getByTestId("chart-line").count()).toBeGreaterThan(0);
		expect(await chart.getByTestId("chart-area").count()).toBeGreaterThan(0);
	});

	await test.step("the legend carries the balance alone", async () => {
		const legend = page.getByTestId("line-chart-legend");
		await expect(legend).toContainText("Balance");
		await expect(legend).not.toContainText("Income");
		await expect(legend).not.toContainText("Expenses");
	});

	await test.step("hovering the plot shows the day's balance", async () => {
		const box = await chart.boundingBox();
		expect(box).not.toBeNull();
		await page.mouse.move(box!.x + box!.width * 0.7, box!.y + box!.height * 0.5);
		const tooltip = page.getByTestId("line-chart-tooltip");
		await expect(tooltip).toBeVisible();
		await expect(tooltip).toContainText("Balance");
		await expect(tooltip).toContainText("Rp");
	});

	await test.step("the history lists the rows behind the same range", async () => {
		const history = page.getByTestId("finance-history");
		await expect(history).toBeVisible();
		await expect(history.locator("tbody tr").first()).toBeVisible();
		await expect(history).toContainText(/income/i);
		await expect(history).toContainText(/expense/i);
		await expect(page.getByTestId("finance-history-range")).toContainText("–");
	});

	await test.step("reduced motion replaces the draw animation", async () => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await gotoApp(page, "/finance");
		await expect(page.getByTestId("finance-income")).toBeVisible();
		const animation = await chart
			.getByTestId("chart-line")
			.first()
			.evaluate((el) => getComputedStyle(el).animationName);
		expect(animation).toBe("none");
	});
});

test("the chart range menu offers the presets and a custom range calendar", async ({ page, own }) => {
	await openFinance(page, own);

	const chart = page.getByTestId("line-chart");
	const rangeSelect = page.getByLabel("Chart range");
	const rangeTrigger = page.getByTestId("date-range-trigger");

	await test.step("the window opens at three months", async () => {
		await expect(rangeSelect).toHaveText("3 months");
	});

	await test.step("a longer quick range redraws and moves the calendar", async () => {
		const before = await rangeTrigger.textContent();
		await rangeSelect.click();
		await page.getByRole("option", { name: "24 months" }).click();
		await expect(rangeSelect).toHaveText("24 months");
		await expect(chart).toBeVisible();
		await expect(rangeTrigger).not.toHaveText(before ?? "");

		// A longer window still renders its axis: the labels are drawn, not thinned away.
		const xLabels = chart.locator("text:not([dominant-baseline])");
		expect(await xLabels.count()).toBeGreaterThan(1);
	});

	await test.step("the menu offers every preset and the custom entry", async () => {
		// The quick ranges live in a compact menu (3 / 6 / 12 / 24 months + custom).
		await rangeSelect.click();
		for (const label of ["3 months", "6 months", "12 months", "24 months", "Custom range"]) {
			await expect(page.getByRole("option", { name: label })).toBeVisible();
		}
		// Choosing the custom entry opens the calendar instead of changing the dates.
		await page.getByRole("option", { name: "Custom range" }).click();
		await expect(page.locator("[data-slot=popover-content] [data-slot=range-calendar]")).toBeVisible();
		await page.keyboard.press("Escape");
	});

	await test.step("the range trigger opens a range calendar, not a month pair", async () => {
		await rangeTrigger.click();
		const calendar = page.locator("[data-slot=popover-content] [data-slot=range-calendar]");
		await expect(calendar).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(calendar).toHaveCount(0);
	});
});

// The page must read the business day from the server, not from the browser clock.
// A browser in 2025 would otherwise ask for a window before the seeded rows and
// render the empty state while the payment exists (#224). The rows are dated the
// real business day (`isoDate()`), so only a server-derived month can see them.
test("finance page uses the business date, not the browser clock", async ({ page, own }) => {
	await seedMoney(own.client, own.tenantId);
	// Freeze only the page clock; the server's `business_today()` still says today.
	await page.clock.install({ time: new Date("2025-01-01T00:00:00Z") });
	await gotoApp(page, "/finance");

	await expect(page.getByTestId("finance-income")).toBeVisible();
	expect(amountOf(await page.getByTestId("finance-income").textContent())).toBeGreaterThan(0);
	await expect(page.getByTestId("finance-history").locator("tbody tr").first()).toBeVisible();
});

// With no payment and no expense the page must show the empty state and a way
// out, not an all-zero chart. The tenant is the fixture's, so it really is empty:
// nothing is stubbed here — the page's own result decides.
test("finance page shows the empty state when there is no cash flow yet", async ({ page }) => {
	// The page renders the empty state from an empty result, and an errored load
	// leaves the same empty result behind — so wait for the answer the page got,
	// or a broken RPC would satisfy this test through its toast.
	const answer = page.waitForResponse(
		(r) => r.url().includes("/rpc/monthly_cashflow") && r.request().method() === "POST",
		// Bounded like every other RPC wait in the suite: an unbounded one would
		// spend the whole test timeout before saying nothing happened.
		{ timeout: 30_000 },
	);
	await gotoApp(page, "/finance");
	expect((await answer).ok(), "the empty state is the server's answer, not a failed load").toBe(true);

	await expect(page.getByText("No cash flow yet")).toBeVisible();
	await expect(page.getByTestId("finance-income")).toHaveCount(0);
	await expect(page.getByTestId("line-chart")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Go to Payments" })).toHaveAttribute("href", /\/payments$/);
	await expect(page.getByRole("link", { name: "Go to Expenses" })).toHaveAttribute("href", /\/expenses$/);
});

// A manual balance is the opening cash of a workspace that moved from a manual
// ledger. The owner adds, edits and deletes it on the Finance page, and every
// change leaves a line in the money log (#439).
test("owner adds, edits and removes a balance adjustment", async ({ page }) => {
	const answer = page.waitForResponse(
		(r) => r.url().includes("/rpc/monthly_cashflow") && r.request().method() === "POST",
		{ timeout: 30_000 },
	);
	await gotoApp(page, "/finance");
	expect((await answer).ok(), "the empty state is the server's answer").toBe(true);

	const dialog = page.getByRole("dialog");

	await test.step("create an opening balance", async () => {
		const created = page.waitForResponse(
			(r) => r.url().includes("/rpc/create_balance_adjustment") && r.request().method() === "POST",
			{ timeout: 30_000 },
		);
		await page.getByRole("button", { name: "Add balance" }).click();
		await expect(dialog).toBeVisible();
		await dialog.getByLabel("Amount").fill("750000");
		await dialog.getByLabel("Reason").fill("Opening balance");
		await dialog.getByRole("button", { name: "Add balance" }).click();
		expect((await created).ok(), "create_balance_adjustment succeeds").toBe(true);
		await expect(dialog).toHaveCount(0);

		// The balance enters the cash balance tile, the ledger and the money log.
		await expect(page.getByTestId("finance-balance")).toContainText("750.000");
		await expect(page.getByTestId("finance-income")).toContainText("Rp 0");
		await expect(page.getByTestId("finance-history")).toContainText("Adjustment");
		await expect(page.getByTestId("finance-history")).toContainText("Opening balance");
		await expect(page.getByTestId("finance-money-log")).toContainText("Balance added");
	});

	await test.step("edit the amount and record the change", async () => {
		const updated = page.waitForResponse(
			(r) => r.url().includes("/rpc/update_balance_adjustment") && r.request().method() === "POST",
			{ timeout: 30_000 },
		);
		const row = page.getByTestId("finance-history").locator("tbody tr", { hasText: "Opening balance" });
		await row.getByRole("button", { name: "Edit" }).click();
		await expect(dialog).toBeVisible();
		await dialog.getByLabel("Amount").fill("800000");
		await dialog.getByLabel("Reason").fill("Opening balance corrected");
		await dialog.getByRole("button", { name: "Save changes" }).click();
		expect((await updated).ok(), "update_balance_adjustment succeeds").toBe(true);
		await expect(dialog).toHaveCount(0);

		await expect(page.getByTestId("finance-balance")).toContainText("800.000");
		await expect(page.getByTestId("finance-history")).toContainText("Opening balance corrected");
		await expect(page.getByTestId("finance-money-log")).toContainText("Balance changed");
	});

	await test.step("remove the adjustment and keep the log line", async () => {
		const removed = page.waitForResponse(
			(r) => r.url().includes("/rpc/delete_balance_adjustment") && r.request().method() === "POST",
			{ timeout: 30_000 },
		);
		const row = page.getByTestId("finance-history").locator("tbody tr", { hasText: "Opening balance corrected" });
		await row.getByRole("button", { name: "Delete" }).click();
		expect((await removed).ok(), "delete_balance_adjustment succeeds").toBe(true);

		await expect(page.getByText("No cash flow yet")).toBeVisible();
		await expect(page.getByTestId("finance-money-log")).toContainText("Balance removed");
	});
});
