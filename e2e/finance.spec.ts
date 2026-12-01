import { test, expect } from "@playwright/test";
import { ensureCreds, login } from "./support/harness";
import { gotoApp } from "./support/helpers";

ensureCreds();

/** "Rp 1.234.567" / "-Rp 100" → number. */
function amountOf(text: string | null): number {
	return Number((text ?? "").replace(/[^\d-]/g, "") || "0");
}

// The Finance page is the only place that shows lifetime totals and the monthly
// trend at once. Other e2e suites post payments and expenses in parallel, so the
// test asserts internal consistency (net = income - expenses of one snapshot)
// instead of fixed all-time figures, and focuses on what the page must render:
// four tiles, a chart with month labels, the range switch and the hover tooltip.
test("finance page shows lifetime tiles and the monthly cash-flow chart", async ({ page }) => {
	test.setTimeout(120_000);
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

	// Default window is 12 months and the chart draws month labels.
	await expect(page.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
	const chart = page.getByTestId("line-chart");
	await expect(chart).toBeVisible();
	expect(await chart.locator("text").count()).toBeGreaterThan(0);

	// Hovering the plot shows the exact month values.
	const box = await chart.boundingBox();
	expect(box).not.toBeNull();
	await page.mouse.move(box!.x + box!.width * 0.7, box!.y + box!.height * 0.5);
	const tooltip = page.getByTestId("line-chart-tooltip");
	await expect(tooltip).toBeVisible();
	await expect(tooltip).toContainText("Income");
	await expect(tooltip).toContainText("Expenses");
	await expect(tooltip).toContainText("Net");
	await expect(tooltip).toContainText("Rp");

	// An explicit longer window redraws without a reload, and the custom range
	// exposes both month pickers.
	await page.getByRole("button", { name: "24 months" }).click();
	await expect(page.getByRole("button", { name: "24 months" })).toHaveAttribute("aria-pressed", "true");
	await expect(chart).toBeVisible();

	await page.getByRole("button", { name: "Custom" }).click();
	await expect(page.locator("#finance-from")).toBeVisible();
	await expect(page.locator("#finance-to")).toBeVisible();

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
