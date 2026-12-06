// Paging against the real list endpoint: the footer's summary and page label, a
// range that actually moves the window, and a reset when the query changes.
//
// The rules behind those numbers live in `tests/unit/list-page.test.ts` (newest
// response wins, the page steps back when rows disappear, `resetPage` for a
// filter change) and `tests/unit/list-query.test.ts` (`pageRange`, `totalPages`,
// `clampPage`). What is left here is what only a browser and a real PostgREST can
// show: the Range the client sends returns the slice the footer claims, and the
// page hands the newest request its own page and size.
import { test, expect } from "./support/fixtures";
import { gotoApp } from "./support/helpers";
import { ensureCreds, uniqueName } from "./support/harness";

ensureCreds();

const RENTERS = 12;

test("a paged list moves its window, follows the page size and resets on a filter change", async ({ page, own }) => {
	// Sorts after the names other specs create, so seeding cannot push their rows
	// onto page 2 while this test runs.
	const prefix = uniqueName("Zpage");
	const names = Array.from({ length: RENTERS }, (_, i) => `${prefix} ${String(i + 1).padStart(2, "0")}`);
	const { error } = await own.client.from("renters").insert(
		names.map((name, i) => ({
			tenant_id: own.tenantId,
			name,
			phone: `0812${String(10_000_000 + i)}`,
		})),
	);
	expect(error).toBeNull();

	await gotoApp(page, "/renters");
	// Narrow to the seeded rows so the total is exact. Search debounces, but every
	// assertion below polls, so the first one waiting is enough.
	await page.locator("#filter-name").pressSequentially(prefix);

	const summary = page.getByTestId("pagination-summary");
	const pageLabel = page.getByTestId("pagination-page");
	const rows = page.locator("tbody tr");

	await test.step("the first page is one range of the filtered total", async () => {
		await expect(summary).toHaveText(`1–10 of ${RENTERS}`);
		await expect(pageLabel).toHaveText("Page 1 of 2");
		await expect(rows).toHaveCount(10);
	});

	await test.step("next page returns the rows the first one did not", async () => {
		await page.getByRole("button", { name: "Next page" }).click();
		await expect(summary).toHaveText(`11–${RENTERS} of ${RENTERS}`);
		await expect(pageLabel).toHaveText("Page 2 of 2");
		// Counting alone would pass a response that ignored the offset and returned
		// the same first rows again.
		await expect(rows).toHaveCount(RENTERS - 10);
		await expect(rows.first()).toContainText(new RegExp(names[10]));
		await expect(rows.first()).not.toContainText(new RegExp(names[0]));
	});

	await test.step("a larger page size shows everything and returns to page 1", async () => {
		// Changed while on page 2 on purpose: a page index kept from the previous size
		// would land on an empty page 3.
		await page.getByLabel("Rows per page").click();
		await page.getByRole("option", { name: "50 per page" }).click();
		await expect(summary).toHaveText(`1–${RENTERS} of ${RENTERS}`);
		await expect(pageLabel).toHaveText("Page 1 of 1");
		await expect(rows).toHaveCount(RENTERS);
	});

	await test.step("a narrower filter starts again from page 1", async () => {
		// Back to ten rows so the list has a page 2 to be on before narrowing.
		await page.getByLabel("Rows per page").click();
		await page.getByRole("option", { name: "10 per page" }).click();
		await page.getByRole("button", { name: "Next page" }).click();
		await expect(pageLabel).toHaveText("Page 2 of 2");

		// `fill` sets the whole term, so the caret cannot land mid-string.
		await page.locator("#filter-name").fill(`${prefix} 1`);
		const narrower = names.filter((name) => name.includes(" 1")).length;
		await expect(summary).toHaveText(`1–${narrower} of ${narrower}`);
		await expect(pageLabel).toHaveText("Page 1 of 1");
	});
});
