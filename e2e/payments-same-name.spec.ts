import { test, expect } from "./support/fixtures";
import { dialog, fillByLabel, uniqueName } from "./support/harness";
import { generateBillsApi, gotoApp, seedFixtures } from "./support/helpers";

// #229: the Record-payment picker keyed renters by name, so two renters who share
// a name became one option with their arrears added together. A run could then be
// booked against the other renter's contract. The picker is now keyed by
// `renter_id` and a shared name leads its hint with the phone.
test("two renters with the same name stay separate options and only the chosen bill is paid", async ({ page, own }) => {
	const c = own.client;
	const name = uniqueName("Ibu Rina"); // one name, two renters
	const phoneA = "081200000001";
	const phoneB = "081200000002";
	const roomA = uniqueName("K-A");
	const roomB = uniqueName("K-B");
	const rent = "400000";

	const a = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: roomA,
		renter: name,
		phone: phoneA,
		rent,
	});
	const b = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: roomB,
		renter: name,
		phone: phoneB,
		rent,
	});
	await generateBillsApi(c);

	await gotoApp(page, "/payments");
	await page.getByRole("button", { name: "Record payment" }).click();

	await test.step("the picker offers one option per renter, and the phone picks one", async () => {
		// Two renters under one name, so two options: the count is the regression the
		// old picker produced (one merged option). How the hint is worded is
		// `tests/unit/payment-picker.test.ts`; what only a browser can show is that
		// choosing the right option pays the right contract, which the step below reads.
		await page.locator("#pay-renter").click();
		const options = page.locator("[data-slot=popover-content][data-state=open] [role=option]");
		await expect(options).toHaveCount(2);
		await options.filter({ hasText: phoneA }).click();
	});

	await test.step("the info card names the chosen renter's contract and balance", async () => {
		const card = page.locator("[data-slot=contract-info-card]");
		await expect(card).toContainText(roomA);
		await expect(card).toContainText(Number(rent).toLocaleString("id-ID"));
	});

	/** The two bills' statuses, keyed by contract id. */
	async function billStatuses(): Promise<Record<string, string | undefined>> {
		const { data, error } = await c
			.from("bills")
			.select("contract_id, status")
			.in("contract_id", [a.contractId, b.contractId]);
		expect(error, `read bills: ${error?.message}`).toBeNull();
		return Object.fromEntries((data ?? []).map((row) => [String(row.contract_id), String(row.status)]));
	}

	await test.step("paying settles only the chosen renter's bill", async () => {
		await fillByLabel(page, "Amount (IDR)", rent);
		// Wait for the write, then poll the read-back. The click alone resolves when the
		// DOM accepted it, so one immediate read of `bills` saw the old row and flaked
		// on main (#295); the poll also absorbs a replication delay the response does
		// not promise away.
		const recorded = page.waitForResponse(
			(r) => r.url().includes("/rpc/record_payment") && r.request().method() === "POST",
			{ timeout: 30_000 },
		);
		await dialog(page).getByRole("button", { name: "Record payment" }).click();
		expect((await recorded).ok(), "record_payment must succeed").toBe(true);

		await expect.poll(async () => (await billStatuses())[a.contractId], { timeout: 10_000 }).toBe("paid");
		expect((await billStatuses())[b.contractId], "the same-name renter's bill is untouched").toBe("unpaid");
	});
});
