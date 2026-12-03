import { expect, type Locator, type Page } from "@playwright/test";
import { expectAppShell, fillByLabel, selectOption } from "./harness";
import { type SupabaseClient } from "@supabase/supabase-js";
import { businessDay, isoDate } from "../../tests/support/dates";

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

const dialog = (page: Page) => page.locator("[data-slot=dialog-content]");

/** The one open popover; closed portals stay mounted, so filter by state. */
const openPopover = (page: Page) => page.locator("[data-slot=popover-content][data-state=open]");

/** The current "N per page" text of a footer select ("" once it has been replaced). */
async function sizeText(select: Locator): Promise<string> {
	try {
		return (await select.textContent()) ?? "";
	} catch {
		return "";
	}
}

/** True when every visible footer already shows `label`. */
async function allSizes(page: Page, label: string): Promise<boolean> {
	const selects = page.getByLabel("Rows per page");
	const count = await selects.count();
	for (let i = 0; i < count; i++) {
		const select = selects.nth(i);
		if (!(await select.isVisible().catch(() => false))) continue;
		if (!(await sizeText(select)).includes(label)) return false;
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

	const label = `${size} per page`;

	// A second footer can appear while the first table's rows land, so re-check.
	for (let pass = 0; pass < 3; pass++) {
		const selects = page.getByLabel("Rows per page");
		const count = await selects.count();
		let changed = false;
		for (let i = 0; i < count; i++) {
			const select = selects.nth(i);
			if (!(await select.isVisible().catch(() => false))) continue;
			if ((await sizeText(select)).includes(label)) continue;
			changed = true;
			// A list reload can close the dropdown mid-click on a busy tenant, so the
			// open-and-choose step is retried instead of hanging on a stale option.
			for (let attempt = 0; attempt < 3; attempt++) {
				if ((await sizeText(select)).includes(label)) break;
				await select.click();
				try {
					await page.getByRole("option", { name: label }).click({ timeout: 2_500 });
				} catch {
					await page.keyboard.press("Escape");
				}
			}
		}
		if (!changed) return;
		// `expect.poll` replaces a fixed 300 ms settle: it re-reads the footer until
		// every visible table reports the new size, so a slow rerender cannot spend the
		// wait and then fail on a stale label.
		await expect.poll(() => allSizes(page, label), { timeout: 10_000 }).toBe(true);
	}
}

export async function pickDate(page: Page, trigger: Locator, date: Date) {
	await trigger.click();
	const cal = openPopover(page);
	await expect(cal).toBeVisible();
	// Same calendar as `isoDate`, not the runner's: in UTC, `getDate()` at 21:15 is
	// the previous day in Jakarta and the click landed on the wrong cell.
	const { month, day, year } = businessDay(date);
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

export async function checkInContract(page: Page, opts: { renter: string; room: string; rent: string }) {
	await gotoApp(page, "/contracts");
	await setPageSize(page);
	await expect(page.getByRole("button", { name: "Check-in" })).toBeVisible({ timeout: 30_000 });
	await page.getByRole("button", { name: "Check-in" }).click();
	await selectOption(page, "Renter", opts.renter);
	await selectOption(page, "Room", opts.room);
	await pickDate(page, dialog(page).getByRole("button", { name: /Select start date/ }), new Date());
	await fillByLabel(page, "Monthly rent", opts.rent);
	await dialog(page).getByRole("button", { name: "Check in" }).click();
	const row = page.locator("tbody tr", { hasText: opts.renter });
	await expect(row.getByText("Active")).toBeVisible();
}

/**
 * Press the toolbar Generate button and confirm the preview dialog.
 * The toolbar label names the month in prose (`Generate December 2026 bills`),
 * so it is matched by shape; the dialog's confirm is the plain `Generate bills`.
 */
export async function clickGenerate(page: Page) {
	await page.getByRole("button", { name: /^Generate .+ bills$/ }).click();
	await dialog(page).getByRole("button", { name: "Generate bills" }).click();
}

export async function generateBills(page: Page) {
	await gotoApp(page, "/bills");
	await setPageSize(page);
	// Wait for the generate_bills RPC round-trip, not the ephemeral sonner
	// toast (its text varies by bill count and is unreliable under retry).
	// Retry guards against a pre-hydration click that fires no request.
	for (let attempt = 0; attempt < 3; attempt++) {
		const resp = page.waitForResponse(
			(r) =>
				r.url().includes("/rpc/generate_bills") &&
				r.request().method() === "POST" &&
				r.status() >= 200 &&
				r.status() < 300,
			{ timeout: 15_000 },
		);
		try {
			await clickGenerate(page);
			await resp;
			return;
		} catch {
			// no request fired (pre-hydration click); retry
		}
	}
	throw new Error("generateBills: RPC never issued after 3 clicks");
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
	},
): Promise<{ renterId: string; roomId: string; contractId: string }> {
	const { data: member, error: me } = await c.from("memberships").select("tenant_id").limit(1).single();
	if (me || !member) throw new Error(`seed: cannot resolve tenant: ${me?.message ?? "no membership"}`);
	const tid = member.tenant_id;

	const { data: loc, error: le } = await c
		.from("locations")
		.insert({ tenant_id: tid, name: opts.location })
		.select()
		.single();
	if (le) throw new Error(`seed: location: ${le.message}`);
	const { data: bld, error: be } = await c
		.from("buildings")
		.insert({ tenant_id: tid, location_id: loc.id, name: opts.building })
		.select()
		.single();
	if (be) throw new Error(`seed: building: ${be.message}`);
	const { data: rm, error: re } = await c
		.from("rooms")
		.insert({
			tenant_id: tid,
			building_id: bld.id,
			name: opts.room,
			monthly_rent: Number(opts.rent),
		})
		.select()
		.single();
	if (re) throw new Error(`seed: room: ${re.message}`);
	const { data: rnt, error: rne } = await c
		.from("renters")
		.insert({ tenant_id: tid, name: opts.renter, phone: "081200000001" })
		.select()
		.single();
	if (rne) throw new Error(`seed: renter: ${rne.message}`);
	const { data: contract, error: ce } = await c
		.from("contracts")
		.insert({
			tenant_id: tid,
			renter_id: rnt.id,
			room_id: rm.id,
			start_date: opts.startDate ?? isoDate(),
			end_date: opts.endDate ?? null,
			monthly_rent: Number(opts.rent),
		})
		.select()
		.single();
	if (ce) throw new Error(`seed: contract: ${ce.message}`);
	return { renterId: rnt.id, roomId: rm.id, contractId: contract.id };
}

export { generateBillsApi } from "../../tests/support/db";
