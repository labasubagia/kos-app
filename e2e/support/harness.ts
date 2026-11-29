import { expect, test, type Locator, type Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { E2E_EMAIL, E2E_PASS, hasCreds } from "../../tests/support/db";

/** Saved session shared by the `setup` project and every spec project. */
export const storageStatePath = "e2e/.auth/user.json";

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
 * label has none (e.g. check-in dialog), search the label's nearest container
 * for the input or select trigger.
 */
async function fieldControl(page: Page, text: string): Promise<Locator> {
	const label = page.locator("[data-slot=dialog-content] label", { hasText: text }).first();
	const id = await label.getAttribute("for");
	if (id) return page.locator(`#${id}`);
	return label.locator("xpath=ancestor::div[1]").locator('input, [data-slot="select-trigger"]').first();
}

/**
 * The app shell only renders once `requireAuth` resolved, so a visible sidebar
 * is the reliable "we are authenticated" signal (the URL alone updates before
 * the client-side redirect to /login finishes).
 */
async function waitForAppShell(page: Page, timeout: number): Promise<boolean> {
	try {
		await page.locator("#app-sidebar").waitFor({ state: "visible", timeout });
		return true;
	} catch {
		return false;
	}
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
		try {
			await page.evaluate(() => fetch("https://kezznnslybhygpwqxlhg.supabase.co/auth/v1/health").catch(() => {}));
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
 * Navigate and wait for the authenticated shell. A full page load re-runs
 * `requireAuth`, so without this a test can act on (or assert against) the
 * layout's "Loading…" state.
 */
export async function gotoApp(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expect(page.locator("#app-sidebar")).toBeVisible({ timeout: 30_000 });
	await expect(page.getByText("Loading…")).toHaveCount(0);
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
		.locator("#app-sidebar, input#email")
		.first()
		.waitFor({ state: "visible", timeout: 20_000 })
		.catch(() => {});
	if (await page.locator("#app-sidebar").isVisible()) return;
	await uiLogin(page);
	if (!(await waitForAppShell(page, 20_000))) {
		throw new Error("login: app shell never rendered after signing in");
	}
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

/**
 * Best-effort cleanup of artifacts created during the full loop.
 * Order matters: payments -> bills -> contracts -> rooms -> renters.
 */
export async function cleanupArtifacts(c: SupabaseClient, renterName: string, roomName: string): Promise<void> {
	const { data: renters } = await c.from("renters").select("id").eq("name", renterName);
	if (!renters?.length) return;
	const renterIds = renters.map((r) => r.id);

	const { data: contracts } = await c.from("contracts").select("id").in("renter_id", renterIds);
	const contractIds = (contracts ?? []).map((x) => x.id);

	if (contractIds.length) {
		const { data: bills } = await c.from("bills").select("id").in("contract_id", contractIds);
		const billIds = (bills ?? []).map((x) => x.id);
		if (billIds.length) await c.from("payments").delete().in("bill_id", billIds);
		await c.from("bills").delete().in("contract_id", contractIds);
		await c.from("contracts").delete().in("id", contractIds);
	}

	const { data: rooms } = await c.from("rooms").select("id").eq("name", roomName);
	if (rooms?.length)
		await c
			.from("rooms")
			.delete()
			.in(
				"id",
				rooms.map((x) => x.id),
			);

	await c.from("renters").delete().in("id", renterIds);
}
