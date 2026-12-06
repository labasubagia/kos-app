import { expect, type Locator, type Page } from "@playwright/test";
import { SUPABASE_URL } from "../../tests/support/db";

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
const LOADING_PLACEHOLDER = "Loading…";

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
	// Every dialog field in the app pairs its label with a `for=` id, so a missing one
	// is a broken field — the amount and notes fields of the expense dialog were
	// exactly that until their labels were associated with their inputs. The ancestor
	// query this used to fall back to made that defect invisible: it found *some*
	// control and asserted against it.
	if (!id) throw new Error(`dialog field "${text}" has a label without a for= id`);
	return page.locator(`#${id}`);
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
 * exists to keep out of the specs. The retries have to be spaced: the hand-rolled
 * loop this replaces fired five fetches in the same millisecond, so "retried" only
 * meant "asked five times before the network was up".
 */
async function warmAuthPath(page: Page): Promise<void> {
	await expect
		.poll(
			() =>
				page.evaluate(
					(url) =>
						fetch(`${url}/auth/v1/health`)
							.then((r) => r.ok)
							.catch(() => false),
					SUPABASE_URL,
				),
			{
				message: "auth host never answered /auth/v1/health",
				timeout: 15_000,
				intervals: [100, 250, 500, 1_000, 2_000],
			},
		)
		.toBe(true);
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

	// Labels, not `input[type=...]`: the control a person names is also the one the
	// screen reader announces, so a login form without its labels fails here.
	await typeInto(page.getByLabel("Email"), email);
	await typeInto(page.getByLabel("Password"), password);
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
