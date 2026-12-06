import { test, expect, type Page } from "@playwright/test";

import { OWN_TENANT_PASSWORD, ownTenantClient } from "../tests/support/own-tenant";
import { waitForHydratedForm } from "./support/harness";

/**
 * Fill a page-level field.
 *
 * The harness's `fillByLabel` is scoped to `[data-slot=dialog-content] label`, and
 * these screens are not dialogs. Per-keystroke typing also loses characters here -
 * it dropped one from a 13-character password, and `/auth/v1/token` answered
 * `invalid_credentials` - so the field is addressed by id and set in one go, which
 * the debug runs confirmed reaches the `$state` binding.
 */
async function fillField(page: Page, selector: string, value: string) {
	await page.locator(selector).fill(value);
}

// The signed-out landing is the merged signup screen (#181). Every other spec gets a
// page pre-authenticated as its own tenant; this file brings no session on purpose.
test("a signed-out visitor lands on one screen that creates the account", async ({ page }) => {
	await page.goto("/");
	await expect(page).toHaveURL(/signup/);
	// `Card.Title` renders a div, so a role=heading assertion could never match.
	await expect(page.getByText("Create your account", { exact: true })).toBeVisible();
	// Account and boarding house are asked for together, not on two screens.
	await expect(page.getByLabel("Email")).toBeVisible();
	await expect(page.getByLabel("Password")).toBeVisible();
	await expect(page.getByLabel("Boarding house name")).toBeVisible();
	// A returning user still has a way in from here, carrying the redirect.
	await expect(page.getByRole("link", { name: /Already have an account/ })).toBeVisible();
});

test("one submit creates the account and the boarding house", async ({ page }) => {
	// The one real form signup in the suite: every other case reaches its screen
	// through the `own` fixture, so this is the only coverage the form itself gets.
	const stamp = Date.now();
	const email = `signup-${stamp}@test.dev`;
	const house = `Pondok ${stamp}`;

	await page.goto("/signup");
	await waitForHydratedForm(page);
	await fillField(page, "#boarding-house", house);
	await fillField(page, "#email", email);
	await fillField(page, "#password", "test-pass-123");
	await page.getByRole("button", { name: "Create account" }).click();

	// Straight to the dashboard, already owning the boarding house it just named: no
	// "create your workspace" detour in between.
	//
	// No rate-limit escape hatch: the suite runs against the local stack (GoTrue on a
	// mail catcher), and an auth email budget is a property of a hosted project, not of
	// this flow. A refusal here is a failure, which is the point of the suite.
	await expect(page).toHaveURL(/dashboard/, { timeout: 60_000 });
	await expect(page.getByText(house).first()).toBeVisible();
});

test("the empty dashboard offers one next action", async ({ page }) => {
	// A tenant with no rooms, made through the normal app path but without a signup:
	// this case is about the empty state, not about creating the account.
	const own = await ownTenantClient("signup-empty");

	await page.goto("/login");
	await waitForHydratedForm(page);
	await fillField(page, "#email", own.email);
	await fillField(page, "#password", OWN_TENANT_PASSWORD);
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page).toHaveURL(/dashboard/, { timeout: 60_000 });

	const empty = page.getByTestId("dashboard-empty");
	await expect(empty).toBeVisible();
	await expect(empty.getByRole("link", { name: /Add your first location/ })).toBeVisible();
	// The action leads where it says, not to a dead end.
	await empty.getByRole("link", { name: /Add your first location/ }).click();
	await expect(page).toHaveURL(/locations/);

	await own.dispose();
});
