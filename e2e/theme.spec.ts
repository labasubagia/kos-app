import { expect, test } from "./support/fixtures";
import type { Page } from "@playwright/test";
import { gotoApp } from "./support/helpers";

/** The sidebar trigger names the current choice, so it is also the assertion. */
const themeTrigger = (page: Page) => page.getByRole("button", { name: /^Theme:/ });

test("the sidebar menu switches to dark and keeps it across a reload", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: System");

	await themeTrigger(page).click();
	await page.getByRole("menuitemradio", { name: "Dark" }).click();
	await expect(page.locator("html")).toHaveClass(/dark/);

	// The preference lives in localStorage and the pre-paint script applies it, so a
	// reload starts dark instead of flashing the light theme first.
	await page.reload();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: Dark");
	await expect(page.locator("html")).toHaveClass(/dark/);

	await themeTrigger(page).click();
	await page.getByRole("menuitemradio", { name: "Light" }).click();
	await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("the Settings card and the sidebar menu show one choice", async ({ page }) => {
	await gotoApp(page, "/settings");
	await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute("aria-pressed", "true");

	await page.getByRole("button", { name: "Dark", exact: true }).click();
	await expect(page.locator("html")).toHaveClass(/dark/);
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: Dark");
	await expect(page.getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");

	await expect(page.getByRole("button", { name: "System", exact: true })).toHaveAttribute("aria-pressed", "false");
});
