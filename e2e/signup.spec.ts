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

// The signed-out landing is the merged signup screen (#181). Every other spec runs
// with the saved session from `auth.setup.ts`, so this file opts out of it.
test.use({ storageState: { cookies: [], origins: [] } });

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
	// One real signup in the whole suite, on purpose: every `auth.signUp` sends an
	// email, and Supabase rate-limits sends (429 `over_email_send_rate_limit` once a
	// few accounts exist). The other cases reach their screens without one.
	test.setTimeout(120_000);
	const stamp = Date.now();
	const email = `signup-${stamp}@test.dev`;
	const house = `Pondok ${stamp}`;

	await page.goto("/signup");
	await waitForHydratedForm(page);
	await fillField(page, "#boarding-house", house);
	await fillField(page, "#email", email);
	await fillField(page, "#password", "test-pass-123");
	await page.getByRole("button", { name: "Create account" }).click();

	// Two outcomes are legitimate here and they must not be confused. A rate-limited
	// project (a hosted one allows a couple of auth emails an hour) says so in a toast
	// and leaves the visitor on /signup - that is the environment's budget, not a
	// broken flow, so the case skips and names the reason. Anything else that keeps us
	// off the dashboard is a real failure.
	const dashboard = page.waitForURL(/dashboard/, { timeout: 60_000 });
	const refusal = page.locator("[data-sonner-toast]").filter({ hasText: /rate limit|429/i });
	const outcome = await Promise.race([
		dashboard.then(() => "dashboard" as const),
		refusal.waitFor({ timeout: 60_000 }).then(() => "rate-limited" as const),
	]).catch(() => "timeout" as const);
	if (outcome === "rate-limited") {
		test.skip(true, "project auth-email budget exhausted; run against local Supabase to exercise this");
	}
	if (outcome === "timeout")
		expect(outcome, "neither the dashboard nor a rate-limit refusal appeared").toBe("dashboard");

	// Straight to the dashboard, already owning the boarding house it just named: no
	// "create your workspace" detour in between.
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
