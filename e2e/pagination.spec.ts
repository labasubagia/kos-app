// Paged lists: one page of rows per request, with the footer total covering the
// whole filtered set. Seeded straight into the tenant so the filter can narrow
// the list to a known size and the assertions stay deterministic while other
// specs add their own renters in parallel.
import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { resolveTenant } from "../tests/support/tenant-reset";
import { gotoApp } from "./support/helpers";
import { ensureCreds, login, uniqueName } from "./support/harness";

ensureCreds();

const RENTERS = 30;

test("a paged list spans pages and a filter change returns to page 1", async ({ page }) => {
	const client = await dbClient();
	const tenant = await resolveTenant(client);
	// Sorts after the names other specs create, so seeding 30 rows cannot push
	// their rows onto page 2 while this test runs.
	const prefix = uniqueName("Zpage");
	const rows = Array.from({ length: RENTERS }, (_, i) => ({
		tenant_id: tenant.id,
		name: `${prefix} ${String(i + 1).padStart(2, "0")}`,
		phone: `0812${String(10_000_000 + i)}`,
	}));
	const { error } = await client.from("renters").insert(rows);
	expect(error).toBeNull();

	await login(page);
	await gotoApp(page, "/renters");

	// Narrow to the seeded rows so the total is exact. Search sits in the toolbar,
	// outside the filter popover, so it is reachable without opening anything.
	await page.locator("#filter-name").pressSequentially(prefix);

	const summary = page.getByTestId("pagination-summary");
	const pageLabel = page.getByTestId("pagination-page");
	// The search box debounces by 300 ms; let it land before paging so the reset
	// to page 1 cannot race the click.
	await page.waitForTimeout(600);
	await expect(summary).toHaveText(`1–10 of ${RENTERS}`);
	await expect(pageLabel).toHaveText("Page 1 of 3");
	await expect(page.locator("tbody tr")).toHaveCount(10);

	// A larger page size fits the whole set, and switching back resets to page 1.
	await page.getByLabel("Rows per page").click();
	await page.getByRole("option", { name: "50 per page" }).click();
	await expect(summary).toHaveText(`1–${RENTERS} of ${RENTERS}`);
	await expect(page.locator("tbody tr")).toHaveCount(RENTERS);

	await page.getByLabel("Rows per page").click();
	await page.getByRole("option", { name: "10 per page" }).click();
	await expect(summary).toHaveText(`1–10 of ${RENTERS}`);
	await expect(pageLabel).toHaveText("Page 1 of 3");

	await page.getByRole("button", { name: "Next page" }).click();
	await expect(summary).toHaveText(`11–20 of ${RENTERS}`);
	await expect(pageLabel).toHaveText("Page 2 of 3");
	await expect(page.locator("tbody tr")).toHaveCount(10);

	// A narrower filter must drop back to page 1 rather than show an empty page 2.
	// `fill` sets the whole term: the search box now lives outside the popover, so
	// appending keystrokes would land wherever the caret happens to be.
	await page.locator("#filter-name").fill(`${prefix} 0`);
	await page.waitForTimeout(600);

	const narrower = rows.filter((r) => r.name.includes(" 0")).length;
	await expect(summary).toHaveText(`1–${narrower} of ${narrower}`);
	await expect(pageLabel).toHaveText("Page 1 of 1");

	// Leave the tenant as it was: 30 extra renters would shift every other list.
	const { error: deleteError } = await client.from("renters").delete().like("name", `${prefix}%`);
	expect(deleteError).toBeNull();
});
