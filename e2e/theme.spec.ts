import { expect, test, type Page } from "./support/fixtures";
import { gotoApp } from "./support/helpers";

/** The sidebar footer's kebab opens the account menu; the theme lives in a submenu. */
const accountTrigger = (page: Page) => page.getByRole("button", { name: "Account menu" });
const themeTrigger = (page: Page) => page.getByRole("menuitem", { name: /^Theme/ });

/**
 * Open the root menu if it is not open, then the theme submenu. Selecting a
 * theme closes the whole menu, so every choice starts from scratch — and after
 * a reload the click must wait for the app to hydrate before it does anything.
 */
async function chooseTheme(page: Page, name: string) {
	if ((await accountTrigger(page).getAttribute("aria-expanded")) !== "true") {
		await accountTrigger(page).click();
	}
	await expect(themeTrigger(page)).toBeVisible();
	await themeTrigger(page).click();
	await page.getByRole("menuitemradio", { name, exact: true }).click();
	await expect(accountTrigger(page)).toHaveAttribute("aria-expanded", "false");
}

test("the account menu switches to dark and keeps it across a reload", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	await accountTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme System");

	// The explicit three-way choice lives in the theme submenu. An explicit light
	// stops following the OS (so the dark assertion holds no matter what theme the
	// runner's OS reports).
	await chooseTheme(page, "Light");
	await expect(page.locator("html")).not.toHaveClass(/dark/);

	await chooseTheme(page, "Dark");
	await expect(page.locator("html")).toHaveClass(/dark/);

	// The preference lives in localStorage and the pre-paint script applies it, so a
	// reload starts dark instead of flashing the light theme first.
	await page.reload();
	await expect(page.locator("[data-testid='app-ready']")).toBeVisible();
	await accountTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme Dark");
	await expect(page.locator("html")).toHaveClass(/dark/);

	// System remains a choice; the resolved theme then depends on the OS, so only
	// the trigger name is asserted here. Reopen first: a selection closes the
	// whole menu, so the trigger name is only readable with the menu open.
	await chooseTheme(page, "System");
	await accountTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme System");
});

test("the Settings card and the account menu show one choice", async ({ page }) => {
	await gotoApp(page, "/settings");
	await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute("aria-pressed", "true");

	await page.getByRole("button", { name: "Dark", exact: true }).click();
	await expect(page.locator("html")).toHaveClass(/dark/);

	await accountTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme Dark");
	await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");

	await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute("aria-pressed", "false");
});
