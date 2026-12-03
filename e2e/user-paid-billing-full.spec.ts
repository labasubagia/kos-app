import { test, expect } from "./support/fixtures";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureCreds, uniqueName } from "./support/harness";
import { expectBillStatus, generateBillsApi, recordPayment, seedFixtures } from "./support/helpers";

ensureCreds();

const setupBilledTenant = async (page: import("@playwright/test").Page, c: SupabaseClient) => {
	const room = uniqueName("Rm");
	const renter = uniqueName("Rnt");
	const rent = "850000";
	await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room,
		renter,
		rent,
	});
	await generateBillsApi(c);
	return { renter, room };
};

test("positive: paying exactly the bill amount → paid", { tag: "@smoke" }, async ({ page, own }) => {
	test.setTimeout(120_000);
	const { renter } = await setupBilledTenant(page, own.client);

	await recordPayment(page, renter, "850000");
	await expectBillStatus(page, renter, "paid");
});

test("negative: paying more than the bill amount is rejected atomically", { tag: "@smoke" }, async ({ page, own }) => {
	test.setTimeout(120_000);
	const { renter } = await setupBilledTenant(page, own.client);

	await recordPayment(page, renter, "900000"); // bill is 850k
	await expect(page.getByText(/overpayment/)).toBeVisible();

	// atomic rejection: nothing applied, bill stays unpaid
	await expectBillStatus(page, renter, "unpaid");
});
