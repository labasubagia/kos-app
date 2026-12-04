import { test, expect } from "./support/fixtures";
import type { SupabaseClient } from "@supabase/supabase-js";
import { uniqueName } from "./support/harness";
import { expectBillStatus, generateBillsApi, recordPayment, seedFixtures } from "./support/helpers";

async function setupBilledTenant(c: SupabaseClient) {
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
}

// One journey, both outcomes: the rejection must leave the bill untouched and the
// exact amount must settle it. They were two tests, each paying ~2 s for its own
// tenant and bill for the same setup.
test("overpayment is rejected atomically; the exact amount marks the bill paid", async ({ page, own }) => {
	const { renter } = await setupBilledTenant(own.client);

	await test.step("paying more than the balance is refused and changes nothing", async () => {
		await recordPayment(page, renter, "900000"); // bill is 850k
		await expect(page.getByText(/overpayment/)).toBeVisible();
		await expectBillStatus(page, renter, "unpaid");
	});

	await test.step("paying exactly the balance settles the bill", async () => {
		await recordPayment(page, renter, "850000");
		await expectBillStatus(page, renter, "paid");
	});
});
