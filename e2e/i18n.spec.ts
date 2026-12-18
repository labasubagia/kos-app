import { expect, test, type Page } from "./support/fixtures";
import { gotoApp } from "./support/helpers";

// The rest of the suite asserts English strings, so `playwright.config.ts` pins
// `kos.locale` to "en" for every context. This spec is the one that leaves that
// pin alone and exercises the other catalog: the switch in Settings, the sidebar
// that follows it, the page content, and the choice surviving a reload.

const nav = (page: Page) => page.locator("#app-sidebar nav");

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

	// The sidebar is translated too, not just the page that was open: the open
	// group's link and a closed group's heading, which the menu always shows (#441).
	await expect(nav(page).getByRole("link", { name: "Pengaturan" })).toBeVisible();
	await expect(nav(page).getByRole("button", { name: "Ringkasan" })).toBeVisible();

	// A reload keeps the choice: it is stored per browser, like the theme.
	await gotoApp(page, "/rooms");
	await expect(page.getByRole("heading", { name: "Kamar", level: 1 })).toBeVisible();
	await expect(nav(page).getByRole("link", { name: "Kamar" })).toBeVisible();

	// And switching back restores English.
	await gotoApp(page, "/settings");
	await page.getByRole("button", { name: "English" }).click();
	await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

// A reader who has never touched the switch gets their device's language, and
// English when the device speaks neither. `playwright.config.ts` stores a choice
// for every context, so these tests clear it on each navigation to look like a
// first visit; `locale` overrides what `navigator.languages` reports.
const clearStoredChoice = () => localStorage.removeItem("kos.locale");

test.describe("a first visit with no stored choice", () => {
	test.use({ locale: "id-ID" });

	test("opens in Indonesian on an Indonesian device", async ({ page }) => {
		await page.addInitScript(clearStoredChoice);
		await gotoApp(page, "/rooms");

		await expect(page.getByRole("heading", { name: "Kamar", level: 1 })).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("lang", "id");
	});
});

test.describe("a first visit from a device speaking neither language", () => {
	test.use({ locale: "de-DE" });

	test("falls back to English", async ({ page }) => {
		await page.addInitScript(clearStoredChoice);
		await gotoApp(page, "/rooms");

		await expect(page.getByRole("heading", { name: "Rooms", level: 1 })).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
	});
});
