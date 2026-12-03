import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_EMAIL, E2E_PASS, SUPABASE_URL, hasCreds } from "../../tests/support/db";

/** Saved session shared by the `setup` project and every spec project. */
export const storageStatePath = "e2e/.auth/user.json";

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
 * Full sign-in through the UI. Only used once per run by the `setup` project;
 * specs reuse the saved storage state through `login()`.
 */
export async function uiLogin(page: Page): Promise<void> {
	// Warm up the network path so the first Supabase call doesn't trip
	// Chromium's transient ERR_NETWORK_CHANGED.
	for (let attempt = 0; attempt < 5; attempt++) {
		await page.goto("/login");
		await waitForHydratedForm(page);
		try {
			// Same project the app is built against (local stack in CI, hosted locally).
			await page.evaluate((url) => fetch(`${url}/auth/v1/health`).catch(() => {}), SUPABASE_URL);
		} catch {
			/* ignore */
		}
		await typeInto(page.locator('input[type="email"]'), E2E_EMAIL);
		await typeInto(page.locator('input[type="password"]'), E2E_PASS);
		await page.getByRole("button", { name: "Sign in" }).click();
		try {
			await page.waitForURL(/dashboard|create-tenant/, { timeout: 20000 });
			return;
		} catch {
			/* transient network; retry */
		}
	}
	throw new Error("login: could not authenticate after 5 attempts");
}

/**
 * Reach an authenticated page. Reuses the session saved by the `setup` project
 * (a plain navigation instead of a full form sign-in) and only falls back to
 * the UI flow when no usable session was restored.
 */
export async function login(page: Page): Promise<void> {
	await page.goto("/dashboard");
	// Settle on whichever comes first: the shell (session restored) or the
	// sign-in form (unauthenticated redirect), so the common path is instant.
	await page
		.locator(`${APP_SHELL}, input#email`)
		.first()
		.waitFor({ state: "visible", timeout: 20_000 })
		.catch(() => {});
	if (!(await page.locator(APP_SHELL).isVisible())) await uiLogin(page);
	await expectAppShell(page);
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
