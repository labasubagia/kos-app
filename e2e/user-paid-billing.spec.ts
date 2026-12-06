import { test, expect, type Page } from "./support/fixtures";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureCreds, uniqueName } from "./support/harness";
import { generateBillsApi, gotoApp, recordPayment, seedFixtures, setPageSize } from "./support/helpers";

ensureCreds();

const RENT = "850000";

/** A billed tenant: one active contract with this period's bill, nothing paid. */
async function setupBilledTenant(c: SupabaseClient, rent: string) {
	const renter = uniqueName("Rnt");
	const { contractId } = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent,
	});
	await generateBillsApi(c);
	return { renter, contractId };
}

/**
 * The bill's own row, read from the view the bills page renders.
 *
 * The durable state is asserted here rather than by navigating to `/bills` after
 * every payment: the user-visible status is checked once, at the end, and the
 * intermediate steps are about what the database kept — which is the invariant an
 * overpayment would break.
 */
async function billState(c: SupabaseClient, contractId: string): Promise<{ status: string; balance: number }> {
	const { data, error } = await c.from("v_bills_list").select("status, balance").eq("contract_id", contractId).single();
	if (error || !data) throw new Error(`bill state: ${error?.message ?? "no row"}`);
	return { status: data.status as string, balance: Number(data.balance) };
}

/** How many payment rows landed against the contract's bills. */
async function paymentCount(c: SupabaseClient, contractId: string): Promise<number> {
	const { data: bills, error } = await c.from("bills").select("id").eq("contract_id", contractId);
	if (error) throw new Error(`payment count: ${error.message}`);
	const ids = (bills ?? []).map((bill) => bill.id);
	if (!ids.length) return 0;
	const { data, error: payErr } = await c.from("payments").select("id").in("bill_id", ids);
	if (payErr) throw new Error(`payment count: ${payErr.message}`);
	return (data ?? []).length;
}

/** The status the bills page shows for `renter`. */
async function expectStatusOnBillsPage(page: Page, renter: string, status: RegExp): Promise<void> {
	await gotoApp(page, "/bills");
	await setPageSize(page);
	await expect(page.getByTestId("bills-table").locator("tbody tr", { hasText: renter })).toContainText(status);
}

// One bill's whole life, in one tenant: the four states a rent bill can be in
// (unpaid, refused, partial, paid) and the atomicity the refusal depends on. They
// were two specs, each paying for its own tenant and bill to reach the same place.
test("a bill survives a refused overpayment, then settles with the exact remainder", async ({ page, own }) => {
	const c = own.client;
	const { renter, contractId } = await setupBilledTenant(c, RENT);

	await test.step("more than the balance is refused and writes nothing", async () => {
		await recordPayment(page, renter, "900000");
		// The toast is the user-visible refusal; the row is the proof that nothing
		// was written, which is what "atomic" has to mean here.
		await expect(page.getByText(/overpayment/)).toBeVisible();
		expect(await billState(c, contractId)).toEqual({ status: "unpaid", balance: Number(RENT) });
		expect(await paymentCount(c, contractId)).toBe(0);
	});

	await test.step("a partial payment leaves the remainder owed", async () => {
		await recordPayment(page, renter, "400000");
		expect(await billState(c, contractId)).toEqual({ status: "partial", balance: 450_000 });
		expect(await paymentCount(c, contractId)).toBe(1);

		// The one state only this flow produces, read on screen: no other spec shows
		// the partial badge in the bills list.
		await expectStatusOnBillsPage(page, renter, /partial/i);
	});

	await test.step("a second overpayment is refused and the bill stays partial", async () => {
		// 400.000 already on the bill: 600.000 more would pass the amount owed.
		// No toast assertion here: the first one may still be on screen, so seeing
		// the text again proves nothing. The row is the evidence.
		await recordPayment(page, renter, "600000");
		expect(await billState(c, contractId)).toEqual({ status: "partial", balance: 450_000 });
		expect(await paymentCount(c, contractId)).toBe(1);

		// The one state only this flow produces, read on screen: no other spec shows
		// the partial badge in the bills list.
		await expectStatusOnBillsPage(page, renter, /partial/i);
	});

	await test.step("the exact remainder settles it, on the bill and on the screen", async () => {
		await recordPayment(page, renter, "450000");
		expect(await billState(c, contractId)).toEqual({ status: "paid", balance: 0 });

		// The word boundary keeps this from being satisfied by "Unpaid", which a bare
		// /paid/i would accept.
		await expectStatusOnBillsPage(page, renter, /\bpaid\b/i);
	});
});
