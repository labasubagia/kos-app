import { test, expect } from "@playwright/test";
import { createRenter, gotoApp, setPageSize } from "./support/helpers";
import { ensureCreds, login, uniqueName } from "./support/harness";

// Coverage for the table view controls: the per-toolbar Columns menu (toggle,
// remember per table) and the per-row Details dialog.

ensureCreds();

/** Every list page that owns a Columns menu: an offered column and its fixed identifier. */
const PAGES = [
	{ path: "/locations", column: "Buildings", fixed: "Name" },
	{ path: "/buildings", column: "Location", fixed: "Name" },
	{ path: "/rooms", column: "Capacity", fixed: "Name" },
	{ path: "/renters", column: "Phone", fixed: "Name" },
	{ path: "/contracts", column: "Deposit", fixed: "Renter" },
	{ path: "/bills", column: "Balance", fixed: "Period" },
	{ path: "/payments", column: "Method", fixed: "Date" },
	{ path: "/expenses", column: "Notes", fixed: "Date" },
];

const columnsButton = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /Columns/ });
const header = (page: import("@playwright/test").Page, text: string) =>
	page.locator("thead th", { hasText: new RegExp(`^${text}$`) });

test("each list toolbar offers the Columns menu", async ({ page }) => {
	await login(page);
	for (const p of PAGES) {
		await gotoApp(page, p.path);
		await expect(columnsButton(page), p.path).toBeVisible();
		await columnsButton(page).click();
		await expect(page.getByText("Show columns", { exact: true }), p.path).toBeVisible();
		await expect(page.getByRole("checkbox", { name: p.column, exact: true }), p.path).toBeVisible();
		// Actions is never offered as a column: the row menu always stays usable.
		await expect(page.getByRole("checkbox", { name: /Actions/ }), p.path).toHaveCount(0);
		// The identifier column is fixed so a table can never be reduced to nothing.
		// The locked row is read as e.g. "Name fixed", hence the prefix match.
		const fixedRow = page.getByRole("checkbox", { name: new RegExp(`^${p.fixed}`) });
		await expect(fixedRow, p.path).toHaveAttribute("aria-checked", "true");
		await expect(fixedRow, p.path).toBeDisabled();
		await page.keyboard.press("Escape");
	}
});

test("columns toggle, persist per table and restore; details dialog shows the record", async ({ page }) => {
	await login(page);
	const renter = uniqueName("Views");
	await createRenter(page, renter);
	const row = page.locator("tbody tr", { hasText: renter });
	const phoneCell = row.locator("td", { hasText: "081200000001" });

	// Hide a column: header and cells go, and the choice is written to storage.
	await expect(header(page, "Phone")).toHaveCount(1);
	await expect(phoneCell).toHaveCount(1);
	await columnsButton(page).click();
	await page.getByRole("checkbox", { name: "Phone", exact: true }).click();
	await expect(header(page, "Phone")).toHaveCount(0);
	await expect(phoneCell).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect.poll(() => page.evaluate(() => localStorage.getItem("kos.columns.renters"))).toContain('"phone":false');

	// The preference survives a full reload.
	await page.reload();
	await setPageSize(page);
	await expect(header(page, "Phone")).toHaveCount(0);

	// Show all restores every column and clears the hidden count.
	await columnsButton(page).click();
	await page.getByRole("button", { name: "Show all columns" }).click();
	await expect(header(page, "Phone")).toHaveCount(1);
	await expect(phoneCell).toHaveCount(1);
	await page.keyboard.press("Escape");

	// Details action opens the tabbed dialog: the renter's name is the title and
	// the contact fields live in the Info tab.
	await row.locator('button[title="Details"]').click();
	const dialog = page.locator("[data-slot=dialog-content]");
	await expect(dialog.getByText("Renter details")).toBeVisible();
	await expect(dialog.getByRole("tab", { name: "Summary" })).toBeVisible();
	await dialog.getByRole("tab", { name: "Info" }).click();
	await expect(dialog.getByText(renter).first()).toBeVisible();
	await expect(dialog.getByText("081200000001")).toBeVisible();
	await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
	await expect(dialog).toHaveCount(0);

	// Leave the tenant as the other specs expect it.
	await row.locator('button[title="Delete"]').click();
	await page.locator("[data-slot=dialog-content] button", { hasText: /^Delete$/ }).click();
	await expect(row).toHaveCount(0);
});
