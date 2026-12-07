// A renter who left with an unpaid bill must stay payable (#388).
//
// `check_out_contract` keeps every bill that was due before the leaving day, so the
// debt outlives the contract. The Record-payment picker used to read active
// contracts only, and that debt was then unreachable from the app.
//
// The rule itself — which contracts the picker has to offer — is decided in
// `src/lib/logic/__tests__/payments.test.ts`. This spec keeps the one thing that a
// unit test cannot show: the dialog really lists that renter, and a payment really
// settles the bill of a closed contract.
import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, pickPeriod, recordPayment, seedFixtures, setPageSize } from "./support/helpers";
import { isoPeriod, shiftPeriod } from "../tests/support/dates";

const RENT = 500_000;

test("a renter who left with a debt pays it from the payment dialog", async ({ page, own }) => {
	const c = own.client;
	const renter = uniqueName("Left");
	const seeded = await seedFixtures(c, {
		location: uniqueName("Loc"),
		building: uniqueName("Bld"),
		room: uniqueName("Rm"),
		renter,
		rent: String(RENT),
		startDate: `${shiftPeriod(isoPeriod(), -2)}-15`,
	});

	// A bill that is already due: a bill that starts on or after the leaving day is
	// removed at check-out, so the debt has to come from an earlier period.
	const period = shiftPeriod(isoPeriod(), -1);
	const generated = await c.rpc("generate_bills_for_contract", {
		p_contract_id: seeded.contractId,
		p_period: period,
	});
	expect(generated.error, `generate ${period}: ${generated.error?.message}`).toBeNull();

	await test.step("the contract closes with the bill still open", async () => {
		const checkout = await c.rpc("check_out_contract", {
			p_contract_id: seeded.contractId,
			p_deductions: 0,
		});
		expect(checkout.error, `check out: ${checkout.error?.message}`).toBeNull();

		const { data: contract } = await c.from("contracts").select("active").eq("id", seeded.contractId).single();
		expect(contract?.active, "the contract is closed").toBe(false);
		const { data: bills } = await c.from("bills").select("status").eq("contract_id", seeded.contractId);
		expect(
			(bills ?? []).map((b) => b.status),
			"the bill stays open after the close",
		).toEqual(["unpaid"]);
	});

	// The wiring under test: the dialog must offer a renter whose only contract is
	// closed. The assertion comes before the payment so a regression fails here in
	// seconds with a readable message, and not as a click that waits for an option
	// that never appears.
	await test.step("the dialog offers the renter of the closed contract", async () => {
		await gotoApp(page, "/payments");
		// The button is disabled while the workspace has no contract to pay, so this line
		// is the first half of the wiring: a closed contract with an open bill counts.
		await expect(
			page.getByRole("button", { name: "Record payment" }),
			"a closed contract that still owes money opens the dialog",
		).toBeEnabled();
		await page.getByRole("button", { name: "Record payment" }).click();
		await dialog(page).getByLabel("Renter").click();
		await expect(
			page.locator("[role=option]", { hasText: renter }).first(),
			"a closed contract that still owes money is offered",
		).toBeVisible();
		await page.keyboard.press("Escape");
	});

	// And the RPC must accept the payment for that contract.
	await recordPayment(page, renter, String(RENT));

	await test.step("the bill reads paid on the month it belongs to", async () => {
		await gotoApp(page, "/bills");
		await setPageSize(page);
		const [year, month] = period.split("-").map(Number);
		await pickPeriod(page, year, month);
		await expect(page.getByTestId("bills-table").locator("tbody tr", { hasText: renter })).toContainText(/\bpaid\b/i);
	});
});
