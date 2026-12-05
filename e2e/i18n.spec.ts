import { expect, test } from "./support/fixtures";
import { gotoApp } from "./support/helpers";

// The rest of the suite asserts English strings, so `playwright.config.ts` pins
// `kos.locale` to "en" for every context. This spec is the one that leaves that
// pin alone and exercises the other catalog: the switch in Settings, the sidebar
// that follows it, the page content, and the choice surviving a reload.

test("switching the language translates the app and is remembered", async ({ page }) => {
	await gotoApp(page, "/settings");

	// English first: the pinned default.
	await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("lang", "en");

	await page.getByRole("button", { name: "Bahasa Indonesia" }).click();

	// The same page, in Indonesian: heading, card title and the document language.
	await expect(page.getByRole("heading", { name: "Pengaturan", level: 1 })).toBeVisible();
	await expect(page.getByText("Kelola pengaturan kos Anda")).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("lang", "id");

	// The sidebar is translated too, not just the page that was open.
	await expect(page.getByRole("link", { name: "Dasbor" })).toBeVisible();

	// A reload keeps the choice: it is stored per browser, like the theme.
	await gotoApp(page, "/rooms");
	await expect(page.getByRole("heading", { name: "Kamar", level: 1 })).toBeVisible();
	await expect(page.getByRole("link", { name: "Dasbor" })).toBeVisible();

	// And switching back restores English.
	await gotoApp(page, "/settings");
	await page.getByRole("button", { name: "English" }).click();
	await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
