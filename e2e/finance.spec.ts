import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { ensureCreds, login, uniqueName } from "./support/harness";
import { isoDate } from "../tests/support/dates";
import { gotoApp, seedFixtures } from "./support/helpers";

ensureCreds();

/** "Rp 1.234.567" / "-Rp 100" → number. */
function amountOf(text: string | null): number {
	return Number((text ?? "").replace(/[^\d-]/g, "") || "0");
}

// The page needs at least one payment and one expense to leave its empty state,
// so the test seeds both for the shared tenant: a contract, its bill, a payment
// against it and an expense, all dated today.
async function seedMoney(): Promise<void> {
	const c = await dbClient();
	const { data: member, error: me } = await c.from("memberships").select("tenant_id").limit(1).single();
	if (me || !member) throw new Error(`finance seed: ${me?.message ?? "no membership"}`);
	const tenantId = member.tenant_id as string;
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
		.insert({ tenant_id: tenantId, bill_id: bill.id, date: today, amount: 400_000, method: "cash" });
	if (paymentError) throw new Error(`finance seed: payment: ${paymentError.message}`);

	const { error: expenseError } = await c
		.from("expenses")
		.insert({ tenant_id: tenantId, amount: 123_000, date: today, notes: "finance e2e expense" });
	if (expenseError) throw new Error(`finance seed: expense: ${expenseError.message}`);
}

// The Finance page is the only place that shows lifetime totals and the balance
// trend at once. Other e2e suites post payments and expenses in parallel, so the
// test asserts internal consistency (net = income - expenses of one snapshot)
// instead of fixed all-time figures, and focuses on what the page must render:
// four tiles, the daily balance chart, the quick ranges, the range calendar and
// the cash flow history behind the same range.
test("finance page shows lifetime tiles, the balance chart and the history", async ({ page }) => {
	test.setTimeout(180_000);
	await seedMoney();
	await login(page);

	const nav = page.getByRole("link", { name: "Finance" });
	await expect(nav).toBeVisible();
	await nav.click();
	await expect(page).toHaveURL(/\/finance$/);
	await expect(page.getByRole("heading", { name: "Finance" })).toBeVisible();

	// Tiles are computed from one snapshot, so their arithmetic must agree.
	const income = amountOf(await page.getByTestId("finance-income").textContent());
	const expenses = amountOf(await page.getByTestId("finance-expenses").textContent());
	const net = amountOf(await page.getByTestId("finance-net").textContent());
	const months = amountOf(await page.getByTestId("finance-months").textContent());
	expect(income).toBeGreaterThanOrEqual(0);
	expect(expenses).toBeGreaterThanOrEqual(0);
	expect(net).toBe(income - expenses);
	expect(months).toBeGreaterThan(0);

	// Default window is the last 3 months and the chart draws day labels.
	const rangeSelect = page.getByLabel("Chart range");
	await expect(rangeSelect).toHaveText("3 months");
	// The range menu and the range calendar share the row, so they must match.
	const menuBox = await rangeSelect.boundingBox();
	const dateBox = await page.getByTestId("date-range-trigger").boundingBox();
	expect(menuBox).not.toBeNull();
	expect(dateBox).not.toBeNull();
	expect(Math.abs((menuBox?.height ?? 0) - (dateBox?.height ?? 0))).toBeLessThanOrEqual(1);
	const chart = page.getByTestId("line-chart");
	await expect(chart).toBeVisible();
	expect(await chart.locator("text").count()).toBeGreaterThan(0);

	// The line is coloured by the sign of the balance: one plain stroke per colour
	// run (green above zero, grey at zero, red below), never a gradient.
	const strokes = await chart
		.locator("path.chart-line")
		.evaluateAll((els) => els.map((el) => getComputedStyle(el).stroke));
	expect(strokes.length).toBeGreaterThan(0);
	expect(strokes.every((stroke) => !stroke.includes("url("))).toBe(true);

	// The area under the line is filled in the same tone at 8% opacity.
	const areaFills = await chart
		.locator("path[opacity='0.08']")
		.evaluateAll((els) => els.map((el) => el.getAttribute("style") ?? ""));
	expect(areaFills.length).toBeGreaterThan(0);
	expect(areaFills.every((style) => /chart-2|chart-4/.test(style))).toBe(true);

	// The chart carries the balance alone: no income/expenses/net lines any more.
	const legend = page.getByTestId("line-chart-legend");
	await expect(legend).toContainText("Balance");
	await expect(legend).not.toContainText("Income");
	await expect(legend).not.toContainText("Expenses");

	// Hovering the plot shows the exact day's balance.
	const box = await chart.boundingBox();
	expect(box).not.toBeNull();
	await page.mouse.move(box!.x + box!.width * 0.7, box!.y + box!.height * 0.5);
	const tooltip = page.getByTestId("line-chart-tooltip");
	await expect(tooltip).toBeVisible();
	await expect(tooltip).toContainText("Balance");
	await expect(tooltip).toContainText("Rp");

	// A longer quick range redraws without a reload and moves the calendar with it.
	const rangeTrigger = page.getByTestId("date-range-trigger");
	const before = await rangeTrigger.textContent();
	await rangeSelect.click();
	await page.getByRole("option", { name: "24 months" }).click();
	await expect(rangeSelect).toHaveText("24 months");
	await expect(chart).toBeVisible();
	await expect(rangeTrigger).not.toHaveText(before ?? "");

	// The axis labels are laid out, not just thinned: a 24-month window carries the
	// year on each label (two `01 Jan` would be ambiguous), the labels are spread
	// over distinct days, and on a desktop width a window this long is drawn
	// diagonally instead of overlapping its neighbours.
	const xLabels = chart.locator("text:not([dominant-baseline])");
	expect(await xLabels.count()).toBeGreaterThan(1);
	const lastLabel = (await xLabels.last().textContent())?.trim() ?? "";
	expect(lastLabel).toMatch(/^\d{2} [A-Z][a-z]{2,4} \d{2}$/);
	const anchors = await xLabels.evaluateAll((els) => els.map((el) => Number(el.getAttribute("x"))));
	for (let i = 1; i < anchors.length; i++) expect(anchors[i]).toBeGreaterThan(anchors[i - 1]);
	const rotated = await xLabels.evaluateAll((els) => els.filter((el) => el.getAttribute("transform")).length);
	expect(rotated).toBeGreaterThan(0);

	// The quick ranges live in a compact menu (3 / 6 / 12 / 24 months + custom).
	await rangeSelect.click();
	for (const label of ["3 months", "6 months", "12 months", "24 months", "Custom range"]) {
		await expect(page.getByRole("option", { name: label })).toBeVisible();
	}
	// Choosing the custom entry opens the calendar instead of changing the dates.
	await page.getByRole("option", { name: "Custom range" }).click();
	await expect(page.locator("[data-slot=popover-content]").locator(".group\\/calendar")).toBeVisible();
	await page.keyboard.press("Escape");

	// The range filter is a range calendar, not a from/to month pair.
	await rangeTrigger.click();
	const calendar = page.locator("[data-slot=popover-content]").locator(".group\\/calendar");
	await expect(calendar).toBeVisible();
	expect(await calendar.getByRole("button").count()).toBeGreaterThan(20);
	await page.keyboard.press("Escape");
	await expect(calendar).toHaveCount(0);

	// The history lists the income and expense rows behind the same range.
	const history = page.getByTestId("finance-history");
	await expect(history).toBeVisible();
	await expect(history.locator("tbody tr").first()).toBeVisible();
	await expect(history).toContainText(/income/i);
	await expect(history).toContainText(/expense/i);
	await expect(page.getByTestId("finance-history-range")).toContainText("–");

	// Reduced motion replaces the draw animation with the finished line.
	await page.emulateMedia({ reducedMotion: "reduce" });
	await gotoApp(page, "/finance");
	await expect(page.getByTestId("finance-income")).toBeVisible();
	const animation = await chart
		.locator("path.chart-line")
		.first()
		.evaluate((el) => getComputedStyle(el).animationName);
	expect(animation).toBe("none");
});

// With no payment and no expense the page must show the empty state and a way
// out, not an all-zero chart. The all-time result is stubbed here because the
// shared e2e tenant always carries seeded money rows.
test("finance page shows the empty state when there is no cash flow yet", async ({ page }) => {
	test.setTimeout(120_000);
	await login(page);
	await page.route("**/rest/v1/rpc/monthly_cashflow*", (route) =>
		route.fulfill({ status: 200, contentType: "application/json", body: "[]" }),
	);

	await gotoApp(page, "/finance");
	await expect(page.getByText("No cash flow yet")).toBeVisible();
	await expect(page.getByTestId("finance-income")).toHaveCount(0);
	await expect(page.getByTestId("line-chart")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Go to Payments" })).toHaveAttribute("href", /\/payments$/);
	await expect(page.getByRole("link", { name: "Go to Expenses" })).toHaveAttribute("href", /\/expenses$/);
});
