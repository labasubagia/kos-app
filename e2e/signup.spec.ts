import { test, expect } from "@playwright/test";

// The signed-out landing is the merged signup screen (#181). Every other spec runs
// with the saved session from `auth.setup.ts`, so this file opts out of it.
test.use({ storageState: { cookies: [], origins: [] } });

test("a signed-out visitor lands on one screen that creates the account", async ({ page }) => {
	await page.goto("/");
	await expect(page).toHaveURL(/signup/);
	await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
	// Account and boarding house are asked for together, not on two screens.
	await expect(page.getByLabel("Email")).toBeVisible();
	await expect(page.getByLabel("Password")).toBeVisible();
	await expect(page.getByLabel("Boarding house name")).toBeVisible();
	// A returning user still has a way in from here.
	await expect(page.getByRole("link", { name: /Already have an account/ })).toBeVisible();
});

test("one submit creates the account and the boarding house", async ({ page }) => {
	test.setTimeout(120_000);
	const stamp = Date.now();
	const email = `signup-${stamp}@test.dev`;
	const house = `Pondok ${stamp}`;

	await page.goto("/signup");
	await page.getByLabel("Boarding house name").fill(house);
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password").fill("test-pass-123");
	await page.getByRole("button", { name: "Create account" }).click();

	// Straight to the dashboard, already owning the boarding house it just named:
	// no "create your workspace" detour in between.
	await expect(page).toHaveURL(/dashboard/, { timeout: 60_000 });
	await expect(page.getByText(house).first()).toBeVisible();
});

test("the empty dashboard offers one next action", async ({ page }) => {
	test.setTimeout(120_000);
	const stamp = Date.now();

	await page.goto("/signup");
	await page.getByLabel("Boarding house name").fill(`Pondok empty ${stamp}`);
	await page.getByLabel("Email").fill(`signup-empty-${stamp}@test.dev`);
	await page.getByLabel("Password").fill("test-pass-123");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(/dashboard/, { timeout: 60_000 });

	const empty = page.getByTestId("dashboard-empty");
	await expect(empty).toBeVisible();
	await expect(empty.getByRole("link", { name: /Add your first location/ })).toBeVisible();
});
