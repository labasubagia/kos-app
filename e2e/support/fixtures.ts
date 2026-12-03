// Per-test tenants for the Playwright suite.
//
// The suite used to sign every spec in as one seeded account and wipe its tenant
// in `auth.setup.ts`. That made each test depend on what ran before it: a parallel
// writer moved another file's counts, `generateBills()` billed rows the test never
// seeded, and `--retries` re-ran a failed test against its own leftovers. With a
// local stack (compose.yaml, or CI's `supabase start`) a user is free, so every test
// gets its own account and tenant and disposes it after itself.
//
// The page is pre-authenticated by injecting the session `own.client` already has,
// which is why a spec no longer calls `login(page)`: the tenant is created once per
// test, in the fixture, and the browser never goes through the form. `signup.spec.ts`
// and `auth.spec.ts` deliberately do not use this file — they exercise the form,
// so they need a guest context.
import { test as base, expect, type Page } from "@playwright/test";
import { OWN_TENANT_PASSWORD, ownTenantClient, type OwnTenant } from "../../tests/support/own-tenant";
import { SUPABASE_URL } from "../../tests/support/db";
import { APP_SHELL } from "./harness";

export { expect, OWN_TENANT_PASSWORD };
export type { OwnTenant };
export type { Page } from "@playwright/test";

/**
 * Supabase stores the session under `sb-<project-ref>-auth-token`, where the ref is
 * the first label of the URL host (`127` for `http://127.0.0.1:54321`). Computed
 * from the same URL the app is built against instead of hard-coded, so a hosted
 * project ref would still work.
 */
export const sessionStorageKey = `sb-${new URL(SUPABASE_URL).hostname.split(".")[0]}-auth-token`;

/** Put `own`'s session in localStorage before the app's first script runs. */
export async function injectSession(page: Page, own: OwnTenant): Promise<void> {
	const { data } = await own.client.auth.getSession();
	if (!data.session) throw new Error("injectSession: own.client has no session");
	const value = JSON.stringify(data.session);
	await page.addInitScript(([key, session]) => localStorage.setItem(key, session), [sessionStorageKey, value]);
}

const label = (titlePath: string[]): string =>
	titlePath
		.join("-")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 40) || "test";

async function createOwn(titlePath: string[]): Promise<OwnTenant> {
	return ownTenantClient(label(titlePath));
}

/** A test with its own tenant and a page already signed in as its owner. */
export const test = base.extend<{ own: OwnTenant }>({
	own: async ({ context: _context }, use, testInfo) => {
		const own = await createOwn(testInfo.titlePath);
		await use(own);
		await own.dispose();
	},
	page: async ({ page, own }, use) => {
		await injectSession(page, own);
		// Land in the app, not on `about:blank`: a spec may assert the shell or the
		// navigation before its first explicit `gotoApp`, and the old `login(page)`
		// call it replaced used to do exactly this navigation.
		await page.goto("/");
		await expect(page.locator(APP_SHELL)).toBeVisible({ timeout: 30_000 });
		await use(page);
	},
});

/** A test with its own tenant but a signed-out page — for the form flows. */
export const testAsGuest = base.extend<{ own: OwnTenant }>({
	own: async ({ context: _context }, use, testInfo) => {
		const own = await createOwn(testInfo.titlePath);
		await use(own);
		await own.dispose();
	},
});
