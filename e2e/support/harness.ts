import { expect, test, type Locator, type Page } from "@playwright/test";
import { SUPABASE_URL, hasCreds } from "../../tests/support/db";

/**
 * The login/signup form marks itself `data-hydrated="true"` from `onMount`.
 *
 * Before hydration the submit button is disabled *and* the handler is absent, so a
 * click is a native form GET to `/login?` — a reload that can never sign anyone in.
 * A click waits for the enabled button on its own, but a spec that fills fields
 * first still needs this, or it types into a page that is about to be replaced.
 */
export async function waitForHydratedForm(page: Page): Promise<void> {
	await page.locator('form[data-hydrated="true"]').first().waitFor({ state: "attached", timeout: 20_000 });
}

/** The authenticated app shell; only rendered once `requireAuth` resolved. */
export const APP_SHELL = '[data-testid="app-ready"]';

/** The single content slot every modal dialog renders into. */
export const dialog = (page: Page) => page.locator("[data-slot=dialog-content]");

/** The one open popover; closed portals stay mounted, so filter by state. */
export const openPopover = (page: Page) => page.locator("[data-slot=popover-content][data-state=open]");

/** Shown by the `(app)` layout while `requireAuth` is still in flight. */
export const LOADING_PLACEHOLDER = "Loading…";

/**
 * Skip locally when credentials are absent, but fail loudly in CI so a PR
 * never goes green on silently-skipped coverage.
 */
export function ensureCreds(): void {
	if (hasCreds()) return;
	if (process.env.CI) throw new Error("E2E credentials not set (E2E_EMAIL/E2E_PASS)");
	test.skip(true, "E2E credentials not set");
}

/**
 * Svelte $state bindings update on real keystrokes; locator.fill()/evaluate
 * setters do not reliably trigger them. Use native typing.
 */
async function typeInto(locator: Locator, value: string): Promise<void> {
	await locator.click();
	await locator.pressSequentially(value);
}

/**
 * Resolve the control for a form field: prefer the label's `for` id; when the
 * label has none, search the label's nearest container for the input, select
 * trigger or combobox trigger.
 */
async function fieldControl(page: Page, text: string): Promise<Locator> {
	const label = page.locator("[data-slot=dialog-content] label", { hasText: text }).first();
	const id = await label.getAttribute("for");
	if (id) return page.locator(`#${id}`);
	return label
		.locator("xpath=ancestor::div[1]")
		.locator('input, [data-slot="select-trigger"], [data-slot="combobox-trigger"]')
		.first();
}

/**
 * Assert `locator` keeps matching for `ms` — the negative-race helper.
 *
 * Playwright has no "stays true" assertion, and a bare `waitForTimeout` before
 * `toHaveCount(1)` only checks the state *after* the wait: a row that disappears
 * and comes back would pass. Polling the assertion every tick fails at the moment
 * the stale payload lands. `stale-response.spec.ts` is the only caller: a held
 * pre-insert snapshot must not overwrite the freshly created row.
 */
export async function expectStableFor(locator: Locator, ms: number): Promise<void> {
	const until = Date.now() + ms;
	while (Date.now() < until) {
		await expect(locator).toHaveCount(1, { timeout: 1_000 });
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/**
 * Assert the app is past the loading gate, so a test cannot act on (or assert
 * against) the layout's `Loading…` state after a full page load.
 */
export async function expectAppShell(page: Page): Promise<void> {
	await expect(page.locator(APP_SHELL)).toBeVisible({ timeout: 30_000 });
	await expect(page.getByText(LOADING_PLACEHOLDER)).toHaveCount(0);
}

/**
 * Warm the network path before the first Supabase call.
 *
 * A fresh container makes Chromium trip a transient `ERR_NETWORK_CHANGED` on the
 * first request of a session, which a sign-in would report as a credential error.
 * The probe is retried because it only asks the host a question; the form below is
 * not retried, because a click that has to be clicked twice is the flake this file
 * exists to keep out of the specs.
 */
async function warmAuthPath(page: Page): Promise<void> {
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const reachable = await page.evaluate(
			(url) =>
				fetch(`${url}/auth/v1/health`)
					.then((r) => r.ok)
					.catch(() => false),
			SUPABASE_URL,
		);
		if (reachable) return;
	}
	throw new Error("auth host never answered its health check");
}

/**
 * Full sign-in through the UI. Only the form specs use it: every other test gets
 * its page pre-authenticated by `e2e/support/fixtures.ts`, which injects the
 * session of the tenant it created.
 *
 * One attempt, one wait. Retrying the whole sign-in (five times, before this)
 * turned a genuine credential failure into a hang and hid a page that was not
 * ready to be typed into.
 */
export async function uiLogin(page: Page, email: string, password: string): Promise<void> {
	await page.goto("/login");
	await waitForHydratedForm(page);
	await warmAuthPath(page);

	await typeInto(page.locator('input[type="email"]'), email);
	await typeInto(page.locator('input[type="password"]'), password);
	await page.getByRole("button", { name: "Sign in" }).click();
	// Generous on purpose: a wrong password must still fail here rather than be
	// retried into a pass.
	await page.waitForURL(/dashboard|create-tenant/, { timeout: 45_000 });
}

export async function fillByLabel(page: Page, text: string, value: string): Promise<void> {
	await (await fieldControl(page, text)).fill(value);
}

export async function selectOption(page: Page, labelText: string, optionText: string): Promise<void> {
	const control = await fieldControl(page, labelText);
	await control.click();
	await page.locator("[role=option]", { hasText: optionText }).first().click();
}

export function uniqueName(prefix: string): string {
	return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
}
