import { expect, test } from "./support/fixtures";
import type { Page } from "@playwright/test";
import { gotoApp } from "./support/helpers";

/** The sidebar trigger names the current choice, so it is also the assertion. */
const themeTrigger = (page: Page) => page.getByRole("button", { name: /^Theme:/ });

test("the sidebar toggle switches to dark and keeps it across a reload", async ({ page }) => {
	await gotoApp(page, "/dashboard");
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: System");

	// The sidebar trigger is a single icon toggle cycling system -> light -> dark;
	// the explicit three-way choice lives in the Settings card. Two clicks reach
	// dark, and an explicit light stops following the OS (so the dark assertion
	// holds no matter what theme the runner's OS reports).
	await themeTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: Light");
	await expect(page.locator("html")).not.toHaveClass(/dark/);

	await themeTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: Dark");
	await expect(page.locator("html")).toHaveClass(/dark/);

	// The preference lives in localStorage and the pre-paint script applies it, so a
	// reload starts dark instead of flashing the light theme first.
	await page.reload();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: Dark");
	await expect(page.locator("html")).toHaveClass(/dark/);

	// The cycle returns to System; the resolved theme then depends on the OS, so
	// only the accessible name is asserted here.
	await themeTrigger(page).click();
	await expect(themeTrigger(page)).toHaveAccessibleName("Theme: System");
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
