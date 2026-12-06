import { expect, type Locator, type Page } from "@playwright/test";
import { dialog, expectAppShell, fillByLabel, openPopover, selectOption } from "./harness";
import { type SupabaseClient } from "@supabase/supabase-js";
import { OWN_TENANT_PASSWORD, insertOne } from "../../tests/support/own-tenant";
import { hasServiceCreds, serviceClient } from "../../tests/support/service";
import { resolveTenant } from "../../tests/support/tenant-reset";
import { isoDate, shiftPeriod } from "../../tests/support/dates";

/** Navigate and wait for the authenticated shell before touching the page. */
export async function gotoApp(page: Page, path: string) {
	await page.goto(path);
	await expectAppShell(page);
}

export const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

/**
 * The page size a footer trigger shows. The trigger carries the bare number
 * ("100"); the "N per page" wording lives on the options ("" once it is gone).
 */
async function sizeText(select: Locator): Promise<string> {
	try {
		return ((await select.textContent()) ?? "").trim();
	} catch {
		return "";
	}
}

/** True when every visible footer already shows `size`. */
async function allSizes(page: Page, size: number): Promise<boolean> {
	const selects = page.getByLabel("Rows per page");
	const count = await selects.count();
	for (let i = 0; i < count; i++) {
		const select = selects.nth(i);
		if (!(await select.isVisible().catch(() => false))) continue;
		if ((await sizeText(select)) !== String(size)) return false;
	}
	return true;
}

/**
 * Widen every paged table on the page to `size` rows, so a row a test just created
 * is on the visible page even while other specs add their own rows to the same
 * tenant in parallel. The default is 10 rows per page, and the bills page holds
 * two paged tables (arrears and the month list).
 */
export async function setPageSize(page: Page, size = 100) {
	// An empty list has no footer to widen; the first created row is then on page 1.
	const first = page.getByLabel("Rows per page").first();
	// A fresh per-test tenant starts empty, so there is usually no footer at all.
	// 2 s is enough for a populated list to paint one, and it is what keeps the
	// empty case out of the 20 s wait that used to eat the test's budget (#211).
	const appeared = await first
		.waitFor({ state: "visible", timeout: 2_000 })
		.then(() => true)
		.catch(() => false);
	if (!appeared) return;

	const optionLabel = `${size} per page`;

	// A second footer can appear while the first table's rows land, so re-check.
	for (let pass = 0; pass < 3; pass++) {
		const selects = page.getByLabel("Rows per page");
		const count = await selects.count();
		let changed = false;
		for (let i = 0; i < count; i++) {
			const select = selects.nth(i);
			if (!(await select.isVisible().catch(() => false))) continue;
			if ((await sizeText(select)) === String(size)) continue;
			changed = true;
			// A list reload can close the dropdown mid-click on a busy tenant, so the
			// open-and-choose step is retried instead of hanging on a stale option.
			for (let attempt = 0; attempt < 3; attempt++) {
				if ((await sizeText(select)) === String(size)) break;
				await select.click();
				try {
					await page.getByRole("option", { name: optionLabel }).click({ timeout: 2_500 });
				} catch {
					await page.keyboard.press("Escape");
				}
			}
		}
		if (!changed) return;
		// `expect.poll` replaces a fixed 300 ms settle: it re-reads the footer until
		// every visible table reports the new size, so a slow rerender cannot spend the
		// wait and then fail on a stale label.
		await expect.poll(() => allSizes(page, size), { timeout: 10_000 }).toBe(true);
	}
}

export async function pickDate(page: Page, trigger: Locator, date: Date) {
	await trigger.click();
	const cal = openPopover(page);
	await expect(cal).toBeVisible();
	// Date pickers take civil dates, and the suite runs at TZ=UTC
	// (playwright.config.ts): the local getters name the cell the app draws, so no
	// business-zone conversion is needed here any more (#224).
	const { month, day, year } = { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
	const label = `${MONTHS[month - 1]} ${day}, ${year}`;
	await cal.getByRole("button", { name: new RegExp(label) }).click();
	await page.keyboard.press("Escape");
	await expect(cal).toBeHidden();
}
export async function createLocation(page: Page, name: string) {
	await gotoApp(page, "/locations");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add location" }).click();
	await dialog(page).locator("input[placeholder]").fill(name);
	await dialog(page).getByRole("button", { name: "Create" }).click();
	await expect(page.locator("tbody tr", { hasText: name })).toHaveCount(1);
}

export async function createBuilding(page: Page, locationName: string, name: string) {
	await gotoApp(page, "/buildings");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add building" }).click();
	await selectOption(page, "Location", locationName);
	await fillByLabel(page, "Name", name);
	await dialog(page).getByRole("button", { name: "Create" }).click();
	await expect(page.locator("tbody tr", { hasText: name })).toHaveCount(1);
}

export async function createRoom(page: Page, opts: { building: string; name: string; rent: string }) {
	await gotoApp(page, "/rooms");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add room" }).click();
	await selectOption(page, "Building *", opts.building);
	await fillByLabel(page, "Name", opts.name);
	await fillByLabel(page, "Capacity", "1");
	await fillByLabel(page, "Monthly rent", opts.rent);
	await dialog(page).getByRole("button", { name: "Create room" }).click();
	await expect(page.locator("tbody tr", { hasText: opts.name })).toHaveCount(1);
}

export async function createRenter(page: Page, name: string) {
	await gotoApp(page, "/renters");
	await setPageSize(page);
	await page.getByRole("button", { name: "Add renter" }).click();
	await fillByLabel(page, "Name", name);
	await fillByLabel(page, "Phone", "081200000001");
	await dialog(page)
		.getByRole("button", { name: /Create renter/ })
		.click();
	await expect(page.locator("tbody tr", { hasText: name })).toHaveCount(1);
}

/**
 * Press the toolbar Generate button and confirm the preview dialog.
 *
 * The toolbar label names the month in prose (`Generate December 2026 bills`), so
 * it is matched by shape; the dialog's confirm is the plain `Generate bills`.
 * The call returns once the RPC has answered, so callers can assert the rows it
 * created without racing the request — and a click that fired nothing fails here,
 * with the dialog still open, instead of at the assertion three steps later.
 */
export async function clickGenerate(page: Page) {
	const answered = page.waitForResponse(
		(r) => r.url().includes("/rpc/generate_bills") && r.request().method() === "POST",
		{ timeout: 30_000 },
	);
	await page.getByRole("button", { name: /^Generate .+ bills$/ }).click();
	await dialog(page).getByRole("button", { name: "Generate bills" }).click();
	await answered;
}

export async function generateBills(page: Page) {
	await gotoApp(page, "/bills");
	await setPageSize(page);
	// One click. It waits for the RPC response, so the pre-hydration retry this used
	// to carry is gone: `gotoApp` and `setPageSize` have already proved the page is
	// interactive, and a retry here could only hide a click that did nothing.
	await clickGenerate(page);
}

/**
 * Record a payment for a renter. The dialog leads with the renter (#180); the
 * contract picker only appears when that renter holds more than one open-bill
 * contract. `amount` is filled explicitly so the prefill never decides what the
 * test asserts.
 */
export async function recordPayment(page: Page, renter: string, amount: string) {
	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();
	await selectOption(page, "Renter", renter);
	await fillByLabel(page, "Amount (IDR)", amount);
	// Wait for the RPC, not the sonner toast: the toast auto-dismisses in ~4 s and a
	// slow runner can miss it, while the response is what makes the payment durable.
	// A rejected payment (overpayment) also answers, so the negative case is covered.
	const response = page.waitForResponse(
		(r) => r.url().includes("/rpc/record_payment") && r.request().method() === "POST",
		{ timeout: 20_000 },
	);
	await dialog(page).getByRole("button", { name: "Record payment" }).click();
	await response;
}

/**
 * Pin the payment to one period instead of the oldest-first default. The period
 * picker lives behind the allocation disclosure, so that has to be opened first.
 */
export async function pinPeriod(page: Page, period: string) {
	const toggle = dialog(page).getByTestId("allocation-toggle");
	if ((await toggle.getAttribute("open")) === null) await toggle.click();
	await selectOption(page, "Apply to", period);
}

/**
 * Open the month picker (shared MonthFilter) and select the given year+month.
 * Pass `scope` to drive a picker inside a dialog instead of the page toolbar.
 */
export async function pickPeriod(page: Page, y: number, m: number, scope?: Locator) {
	const period = `${y}-${String(m).padStart(2, "0")}`;
	const root = scope ?? page;
	await root.locator("[data-testid=month-filter]").first().click();
	const content = openPopover(page);
	await expect(content).toBeVisible();
	for (let i = 0; i < 15; i++) {
		const shown = Number(await content.locator("span.text-sm.font-medium").textContent());
		if (shown === y) break;
		await content.getByRole("button", { name: shown < y ? "Next year" : "Previous year" }).click();
	}
	await content.getByRole("button", { name: MONTHS[m - 1].slice(0, 3), exact: true }).click();
	await expect(root.locator("[data-testid=month-filter]").first()).toHaveText(`${MONTHS[m - 1]} ${y}`);
	return period;
}

export async function expectBillStatus(page: Page, renter: string, status: string) {
	await gotoApp(page, "/bills");
	await setPageSize(page);
	// The page shows an arrears table above the month table; the status under test
	// belongs to the selected month's rows.
	const row = page.getByTestId("bills-table").locator("tbody tr", { hasText: renter });
	await expect(row.getByText(status)).toBeVisible();
}

/** The tenant this account owns, for fixtures inserted directly through PostgREST. */
export async function ownedTenantId(c: SupabaseClient): Promise<string> {
	return (await resolveTenant(c)).id;
}

/** Billing periods around the owner's business month (`business_today`). */
export async function businessPeriods(c: SupabaseClient): Promise<{
	thisPeriod: string;
	prevPeriod: string;
	nextPeriod: string;
}> {
	const { data, error } = await c.rpc("business_today");
	if (error || !data) throw new Error(`business_today: ${error?.message ?? "no date"}`);
	const thisPeriod = String(data).slice(0, 7);
	return {
		thisPeriod,
		prevPeriod: shiftPeriod(thisPeriod, -1),
		nextPeriod: shiftPeriod(thisPeriod, 1),
	};
}

export interface SeedRoomOptions {
	/** Name of a new location; omit when `locationId` reuses one. */
	location?: string;
	/** Name of a new building; omit when `buildingId` reuses one. */
	building?: string;
	room: string;
	rent: string;
	/** Reuse an existing location, so two buildings can share it. */
	locationId?: string;
	/** Reuse an existing building, so two rooms can share it. */
	buildingId?: string;
	status?: "available" | "occupied";
}

/** Insert a location → building → room chain directly, without the forms. */
export async function seedRoom(
	c: SupabaseClient,
	opts: SeedRoomOptions,
): Promise<{ locationId: string; buildingId: string; roomId: string }> {
	const tenantId = await ownedTenantId(c);
	if (!opts.locationId && !opts.location) throw new Error("seedRoom: location or locationId is required");
	if (!opts.buildingId && !opts.building) throw new Error("seedRoom: building or buildingId is required");

	const locationId = opts.locationId ?? (await insertOne(c, "locations", { tenant_id: tenantId, name: opts.location }));
	const buildingId =
		opts.buildingId ??
		(await insertOne(c, "buildings", { tenant_id: tenantId, location_id: locationId, name: opts.building }));
	const roomId = await insertOne(c, "rooms", {
		tenant_id: tenantId,
		building_id: buildingId,
		name: opts.room,
		monthly_rent: Number(opts.rent),
		status: opts.status ?? "available",
	});
	return { locationId, buildingId, roomId };
}

/** Insert a renter directly, without the form. */
export async function seedRenter(c: SupabaseClient, opts: { name: string; phone?: string }): Promise<string> {
	const tenantId = await ownedTenantId(c);
	return insertOne(c, "renters", {
		tenant_id: tenantId,
		name: opts.name,
		phone: opts.phone ?? "081200000001",
	});
}

/** Create location→building→room→renter→active contract directly via API. */
export async function seedFixtures(
	c: SupabaseClient,
	opts: {
		location: string;
		building: string;
		room: string;
		renter: string;
		rent: string;
		startDate?: string;
		/** End of the stay window; a bounded fixture is skipped by generate_bills. */
		endDate?: string | null;
		phone?: string;
	},
): Promise<{
	locationId: string;
	buildingId: string;
	roomId: string;
	renterId: string;
	contractId: string;
}> {
	const tenantId = await ownedTenantId(c);
	const { locationId, buildingId, roomId } = await seedRoom(c, opts);
	const renterId = await insertOne(c, "renters", {
		tenant_id: tenantId,
		name: opts.renter,
		phone: opts.phone ?? "081200000001",
	});
	const contractId = await insertOne(c, "contracts", {
		tenant_id: tenantId,
		renter_id: renterId,
		room_id: roomId,
		start_date: opts.startDate ?? isoDate(),
		end_date: opts.endDate ?? null,
		monthly_rent: Number(opts.rent),
	});
	return { locationId, buildingId, roomId, renterId, contractId };
}

/**
 * Create an auth account with no tenant, for `invite_member`.
 *
 * The rule is one membership per user, so an account made by `ownTenantClient`
 * already owns a workspace and `invite_member` refuses it. An invitee has to be
 * a bare account - it can sign in, but has never created a tenant.
 */
export async function seedAccount(label: string): Promise<{ email: string; dispose: () => Promise<void> }> {
	if (!hasServiceCreds()) throw new Error("seedAccount: a service role key is required");
	const admin = serviceClient();
	const email = `${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@test.dev`;
	const { data, error } = await admin.auth.admin.createUser({
		email,
		password: OWN_TENANT_PASSWORD,
		email_confirm: true,
	});
	if (error || !data.user) throw new Error(`seedAccount ${email}: ${error?.message ?? "no user"}`);
	const id = data.user.id;
	return {
		email,
		dispose: async () => {
			const { error: deleteErr } = await admin.auth.admin.deleteUser(id);
			if (deleteErr) throw new Error(`seedAccount cleanup (${email}): ${deleteErr.message}`);
		},
	};
}

export { generateBillsApi } from "../../tests/support/db";
