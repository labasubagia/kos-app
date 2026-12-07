import { test, expect, type Page } from "./support/fixtures";
import { uniqueName } from "./support/harness";
import { generateBillsApi, gotoApp, recordPayment, seedFixtures, setPageSize } from "./support/helpers";

const RENT = "850000";

/** The status the bills page shows for `renter`. */
async function expectStatusOnBillsPage(page: Page, renter: string, status: RegExp): Promise<void> {
	await gotoApp(page, "/bills");
	await setPageSize(page);
	await expect(page.getByTestId("bills-table").locator("tbody tr", { hasText: renter })).toContainText(status);
}

// One bill's whole life as the user reads it: refused, partial, paid.
//
// The states behind those badges are `tests/integration/billing-flow.test.ts` —
// an overpayment is rejected atomically or not at all, and a partial payment
// leaves the remainder. Reading the row back through PostgREST after every
// payment (what this spec used to do, six reads) proved nothing that file does
// not, and put a read after every click: the shape behind #269 and #295.
//
// What is left cannot be decided without a browser: the refusal message the RPC
// returns reaches the user, and the badge changes on the list a user acts on.
test("a bill is refused an overpayment, then turns partial and paid on the list", async ({ page, own }) => {
	const renter = uniqueName("Rnt");
	await seedFixtures(own.client, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent: RENT,
	});
	await generateBillsApi(own.client);

	await test.step("more than the balance is refused with a message", async () => {
		// The toast is the user-visible refusal, and it is the only assertion here:
		// that nothing was written is "atomic" in `billing-flow.test.ts`, and a read
		// of the row could only fail when that file has already failed.
		await recordPayment(page, renter, "900000");
		await expect(page.getByText(/overpayment/)).toBeVisible();
	});

	await test.step("a partial payment leaves the row reading partial", async () => {
		// The one state only this flow produces, read on screen: no other spec shows
		// the partial badge in the bills list.
		await recordPayment(page, renter, "400000");
		await expectStatusOnBillsPage(page, renter, /partial/i);
	});

	await test.step("the exact remainder settles it, on the row", async () => {
		// 400.000 already on the bill, so 450.000 is exactly what is owed. No toast
		// assertion: the first one may still be on screen, and seeing the text twice
		// proves nothing — the badge is the durable state the toast only announces.
		await recordPayment(page, renter, "450000");
		// The word boundary keeps this from being satisfied by "Unpaid", which a bare
		// /paid/i would accept.
		await expectStatusOnBillsPage(page, renter, /\bpaid\b/i);
	});
});
