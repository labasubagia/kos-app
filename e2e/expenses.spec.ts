import { expect, test } from "./support/fixtures";
import { dialog, fillByLabel, uniqueName } from "./support/harness";
import { gotoApp, setPageSize } from "./support/helpers";

// Expenses are the operating-cost ledger: add, edit and delete all go through
// the one dialog. The notes column is the stable row identity across the steps.
test("owner adds, edits and deletes an expense", async ({ page }) => {
	const notes = uniqueName("Expense note");
	const editedNotes = `${notes} edited`;

	await test.step("add an expense through the dialog", async () => {
		await gotoApp(page, "/expenses");
		await setPageSize(page);
		await page.getByRole("button", { name: "Add expense" }).click();
		await fillByLabel(page, "Amount (IDR)", "125000");
		await fillByLabel(page, "Notes", notes);
		await dialog(page).getByRole("button", { name: "Add" }).click();
		await expect(page.locator("tbody tr", { hasText: notes })).toContainText("Rp 125.000");
	});

	await test.step("edit the expense's notes", async () => {
		const row = page.locator("tbody tr", { hasText: notes });
		await row.getByRole("button", { name: "Edit", exact: true }).click();
		await fillByLabel(page, "Notes", editedNotes);
		await dialog(page).getByRole("button", { name: "Save" }).click();
		await expect(page.locator("tbody tr", { hasText: editedNotes })).toBeVisible();
	});

	await test.step("delete the expense", async () => {
		const edited = page.locator("tbody tr", { hasText: editedNotes });
		await edited.getByRole("button", { name: "Delete", exact: true }).click();
		await expect(edited).toHaveCount(0);
	});
});
