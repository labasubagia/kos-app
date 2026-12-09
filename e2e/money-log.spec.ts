import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, seedFixtures, setPageSize } from "./support/helpers";
import { isoPeriod, shiftPeriod } from "../tests/support/dates";

// Money that leaves the workspace leaves a line behind (#393).
//
// The owner withholds part of a deposit and says why. After the toast is gone, the
// only place that answers "why did this renter get less back?" is the money log, so
// this spec walks the check-out and then reads the log on the Finance page.
test("a check-out with a deduction shows in the money log", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Log room");
	const renter = uniqueName("Log renter");
	const note = "Broken window latch";

	await test.step("seed a stay that started two months ago", async () => {
		await seedFixtures(c, {
			location: uniqueName("Log loc"),
			building: uniqueName("Log bld"),
			room,
			renter,
			rent: "800000",
			startDate: `${shiftPeriod(isoPeriod(), -2)}-10`,
		});
	});

	await test.step("close the stay with a deduction and a reason", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tr", { hasText: renter });
		await expect(row).toHaveCount(1);
		await row.getByRole("button", { name: "Check out" }).click();

		const dlg = dialog(page);
		await dlg.getByLabel("Deductions").fill("200000");
		await dlg.getByLabel("Reason for the deduction").fill(note);
		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dlg.getByRole("button", { name: "Check out" }).click();
		expect((await saved).ok(), "the check-out answers without an error").toBe(true);
	});

	await test.step("the money log carries the settlement and the deduction", async () => {
		await gotoApp(page, "/finance");
		const log = page.locator("[data-testid=finance-money-log]");
		await expect(log).toBeVisible();
		await expect(
			log.locator("tbody tr", { hasText: renter }),
			"two lines, the settlement and the deduction",
		).toHaveCount(2);
		await expect(log).toContainText(note);
		// The settlement line states the numbers, and the deduction line states the money
		// the renter did not get back. This fixture carries no deposit, so the refund is
		// zero and the deduction is the whole story.
		await expect(log).toContainText("deposit 0.00, arrears 0, deduction 200000");
		await expect(log).toContainText("200.000");
	});
});

// The other half of the same rule: recorded money does not disappear. A bill that holds
// a payment refuses the delete, and a bill that holds none deletes and leaves a line.
test("a paid bill refuses the delete, and an unpaid one leaves a line", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Log bill room");
	const renter = uniqueName("Log bill renter");
	const period = shiftPeriod(isoPeriod(), -1);
	let contractId = "";

	await test.step("seed a stay with one bill", async () => {
		({ contractId } = await seedFixtures(c, {
			location: uniqueName("Log bill loc"),
			building: uniqueName("Log bill bld"),
			room,
			renter,
			rent: "700000",
			startDate: `${shiftPeriod(isoPeriod(), -2)}-10`,
		}));
		const { error } = await c.rpc("generate_bills_for_contract", { p_period: period, p_contract_id: contractId });
		expect(error).toBeNull();
	});

	await test.step("the delete of a bill without money writes a line", async () => {
		await gotoApp(page, "/bills");
		await setPageSize(page);
		const bill = page.locator("tr", { hasText: renter }).first();
		await expect(bill).toHaveCount(1);
		await bill.getByRole("button", { name: /Delete bill/ }).click();
		const saved = page.waitForResponse((r) => r.url().includes("/rpc/delete_bill") && r.request().method() === "POST");
		await dialog(page).getByRole("button", { name: "Delete" }).click();
		expect((await saved).ok()).toBe(true);

		const { data: line } = await c
			.from("money_events")
			.select("period, amount, renter_name, room_name")
			.eq("renter_name", renter)
			.eq("kind", "bill_deleted")
			.maybeSingle();
		expect(line?.period, "the deleted bill keeps its period in the log").toBe(period);
		expect(line?.room_name, "and the room it belonged to").toBe(room);
	});

	await test.step("the delete of a paid bill is refused, and the bill stays", async () => {
		const { error: genError } = await c.rpc("generate_bills_for_contract", {
			p_period: shiftPeriod(isoPeriod(), 0),
			p_contract_id: contractId,
		});
		expect(genError).toBeNull();
		const { data: open } = await c
			.from("bills")
			.select("id, amount")
			.eq("contract_id", contractId)
			.eq("status", "unpaid")
			.single();
		const { error: payError } = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(open?.amount),
			p_method: "cash",
			p_date: `${isoPeriod()}-10`,
		});
		expect(payError).toBeNull();

		await gotoApp(page, "/bills");
		await setPageSize(page);
		const bill = page.locator("tr", { hasText: renter }).first();
		await bill.getByRole("button", { name: /Delete bill/ }).click();
		await dialog(page).getByRole("button", { name: "Delete" }).click();
		await expect(
			page.locator("[data-sonner-toast]", { hasText: "reverse the payment" }),
			"the refusal names the money",
		).toBeVisible();

		const { data: kept } = await c.from("bills").select("id").eq("id", open?.id).maybeSingle();
		expect(kept?.id, "the paid bill stays").toBe(open?.id);
	});
});
