// The refund at check-out must ignore a bill that the stay never covers (#381).
//
// The sweep on the first day of a month bills the current period for every active
// contract, so a renter who leaves on that day or later reaches the dialog with one
// full month open. The refund must not take that month from the deposit. A bill that
// already carries a payment is not deleted in silence: the check-out stops and names
// the period, because `bills` cascades to `payments`.
//
// The file owns its tenant (`ownTenantClient`), so it asserts exact amounts. Two
// fixture shapes keep it independent of the day the suite runs: a stay that starts
// on the 15th of a past month puts every earlier month already due and every later
// month in the future, and a stay that starts on today's day of the month puts the
// bill for the current period exactly on the check-out day.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate, isoPeriod, periodEnd, shiftPeriod } from "../support/dates";

const RENT = 800_000;
const DEPOSIT = 500_000;
/** Day 15 exists in every month, so a stay that starts on it never meets a clamp. */
const PLAIN_START = `${shiftPeriod(isoPeriod(), -2)}-15`;
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

const dayOf = (date: string) => Number(date.slice(8, 10));

/**
 * A check-in date in a past month that keeps today's day of the month, so the bill
 * for the current period is due exactly on the check-out day. Seven months always
 * contain one with today's day: the longest run between two 31-day months is three.
 */
function startOnTodaysDay(): string {
	const day = dayOf(isoDate());
	for (let back = 1; back <= 7; back += 1) {
		const period = shiftPeriod(isoPeriod(), -back);
		if (day <= dayOf(periodEnd(period))) return `${period}-${String(day).padStart(2, "0")}`;
	}
	throw new Error("no month in the last seven keeps today's day of the month");
}

/** Yesterday, as `YYYY-MM-DD` in the business timezone. */
function yesterday(): string {
	const d = new Date(`${isoDate()}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
}

/**
 * A check-in date in a past month that keeps yesterday's day of the month, so the
 * bill for the current period starts on the day the stay ended.
 */
function startOnYesterdaysDay(): string {
	const day = dayOf(yesterday());
	for (let back = 1; back <= 7; back += 1) {
		const period = shiftPeriod(isoPeriod(), -back);
		if (day <= dayOf(periodEnd(period))) return `${period}-${String(day).padStart(2, "0")}`;
	}
	throw new Error("no month in the last seven keeps yesterday's day of the month");
}

type BillRow = { id: string; period: string; amount: number; status: string; due_date: string };

describe.skipIf(!hasOwnTenantCreds())("check_out_contract and the bill the stay never covers", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("checkout-unowed");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** A location, a building, a room, a renter and the contract that joins them. */
	async function seedContract(opts: { rent?: number; deposit?: number; startDate?: string; endDate?: string } = {}) {
		const n = corr();
		const rent = opts.rent ?? RENT;
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Unowed loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Unowed bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Unowed room ${n}`, monthly_rent: rent })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Unowed renter ${n}`, phone: "081200000002" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: opts.startDate ?? PLAIN_START,
			p_end_date: opts.endDate ?? null,
			p_monthly_rent: rent,
			p_deposit: opts.deposit ?? DEPOSIT,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw new Error(`check_in_contract: ${error.message}`);
		// The check-in writes the bill of its own month (#382). A case that asserts an
		// exact bill set removes it first, so the check-out rules stay the subject here;
		// `bills-window.test.ts` holds the check-in bill.
		await c
			.from("bills")
			.delete()
			.eq("contract_id", data as string);
		return { contractId: data as string, roomId: room.data.id as string, renterId: renter.data.id as string };
	}

	/**
	 * A bill the window of #382 refuses to generate, written straight into the table.
	 * The check-out still has to handle it: a bill created before the window followed the
	 * bill can sit on a period the stay never covers.
	 */
	async function insertBill(contractId: string, period: string, dueDate: string, amount = RENT) {
		const { error } = await c
			.from("bills")
			.insert({ tenant_id: own.tenantId, contract_id: contractId, period, amount, due_date: dueDate });
		if (error) throw new Error(`insert bill ${period}: ${error.message}`);
	}

	async function generate(contractId: string, period: string): Promise<void> {
		const { error } = await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: period });
		if (error) throw new Error(`generate_bills_for_contract ${period}: ${error.message}`);
	}

	async function billsOf(contractId: string): Promise<BillRow[]> {
		const { data, error } = await c
			.from("bills")
			.select("id, period, amount, status, due_date")
			.eq("contract_id", contractId)
			.order("period");
		if (error) throw error;
		return (data ?? []) as BillRow[];
	}

	async function pay(contractId: string, amount: number) {
		return c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: amount,
			p_method: "cash",
			p_date: isoDate(),
		});
	}

	/**
	 * Settle the bills that are already due, the way an owner does before leaving.
	 * FIFO applies the amount to the oldest bill first, so the bills that start after
	 * the check-out day stay open.
	 */
	async function payDue(contractId: string): Promise<void> {
		const due = (await billsOf(contractId)).filter((b) => b.status !== "paid" && b.due_date <= isoDate());
		const total = due.reduce((sum, b) => sum + Number(b.amount), 0);
		if (total === 0) return;
		const { error } = await pay(contractId, total);
		if (error) throw new Error(`record_payment: ${error.message}`);
	}

	async function checkOut(contractId: string, deductions = 0) {
		const { data, error } = await c.rpc("check_out_contract", {
			p_contract_id: contractId,
			p_deductions: deductions,
		});
		return { refund: data === null ? null : Number(data), error };
	}

	async function paymentsOf(contractId: string) {
		const { data, error } = await c
			.from("payments")
			.select("id, amount, date")
			.in(
				"bill_id",
				(await billsOf(contractId)).map((b) => b.id),
			);
		if (error) throw error;
		return data ?? [];
	}

	/** Everything a refused check-out must leave untouched. */
	async function expectNothingMoved(contractId: string, roomId: string) {
		const { data: contract, error } = await c
			.from("contracts")
			.select("active, end_date")
			.eq("id", contractId)
			.single();
		if (error) throw error;
		expect(contract?.active, "the contract stays open").toBe(true);
		expect(contract?.end_date, "the end date stays empty").toBeNull();
		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status, "the room stays occupied").toBe("occupied");
	}

	// --- positive: the stay does not cover the bill ---------------------------

	it("returns the whole deposit when the only open bill starts after the check-out day", async () => {
		const { contractId, roomId } = await seedContract();
		await generate(contractId, shiftPeriod(isoPeriod(), -2));
		await generate(contractId, shiftPeriod(isoPeriod(), -1));
		await payDue(contractId);
		// Not the current period: a bill that is due today belongs to the boundary test.
		await generate(contractId, shiftPeriod(isoPeriod(), 1));

		const nextPeriod = shiftPeriod(isoPeriod(), 1);
		const before = await billsOf(contractId);
		expect(before.filter((b) => b.status !== "paid").map((b) => b.period)).toEqual([nextPeriod]);
		expect(
			before.every((b) => Number(b.amount) === RENT),
			"a fresh workspace charges no late fee",
		).toBe(true);
		const paymentsBefore = await paymentsOf(contractId);

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "a month the renter never occupied is not owed").toBe(DEPOSIT);

		const after = await billsOf(contractId);
		expect(
			after.map((b) => b.period),
			"the bill that starts after the check-out day is gone",
		).not.toContain(nextPeriod);
		expect(after.length, "no other bill is touched").toBe(before.length - 1);
		expect(await paymentsOf(contractId), "the payments of the bills that stay are intact").toEqual(paymentsBefore);

		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status, "the room is free again").toBe("available");
		const { data: closed } = await c.from("contracts").select("active, end_date").eq("id", contractId).single();
		expect(closed?.active).toBe(false);
		expect(closed?.end_date, "the check-out day is stamped").toBe(isoDate());
	}, 60_000);

	it("removes a bill that starts on the check-out day itself", async () => {
		const { contractId } = await seedContract({ startDate: startOnTodaysDay() });
		// The current period is due on the check-out day: the boundary of the rule.
		await generate(contractId, isoPeriod());
		const current = (await billsOf(contractId)).find((b) => b.period === isoPeriod());
		expect(current?.due_date, "the bill is due on the check-out day").toBe(isoDate());
		expect(current?.status).toBe("unpaid");

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "a bill that starts today covers no time of the stay").toBe(DEPOSIT);

		const after = await billsOf(contractId);
		expect(
			after.map((b) => b.period),
			"no bill is left after the only one is removed",
		).toEqual([]);
	}, 60_000);

	it("keeps a settled bill that starts on the check-out day itself", async () => {
		const { contractId } = await seedContract({ startDate: startOnTodaysDay() });
		await generate(contractId, isoPeriod());
		const bill = (await billsOf(contractId))[0];
		expect(bill.due_date, "the bill is due on the check-out day").toBe(isoDate());
		expect((await pay(contractId, RENT)).error).toBeNull();

		// Paying on the due day and leaving on that day is the everyday flow. The
		// receipt must survive, and the deposit comes back whole.
		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund).toBe(DEPOSIT);

		const after = await billsOf(contractId);
		expect(after, "a bill with money on it is kept").toEqual([{ ...bill, status: "paid" }]);
		const receipts = await paymentsOf(contractId);
		expect(receipts.length, "the bill keeps its receipt").toBe(1);
		expect(Number(receipts[0].amount)).toBe(RENT);
	}, 60_000);

	it("checks out a contract that has no bill at all with the whole deposit", async () => {
		const { contractId } = await seedContract({ deposit: 250_000 });
		expect(await billsOf(contractId)).toEqual([]);

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund).toBe(250_000);
	}, 60_000);

	// --- positive: the stay ended before the check-out -------------------------

	it("drops a bill that starts after the day the stay ended, when the check-out comes later", async () => {
		const left = yesterday();
		const { contractId } = await seedContract({ startDate: startOnYesterdaysDay(), endDate: left });
		await generate(contractId, shiftPeriod(isoPeriod(), -2));
		await generate(contractId, shiftPeriod(isoPeriod(), -1));
		await payDue(contractId);

		// This period starts on the day the renter left, so it covers no time of the
		// stay, and the check-out runs a day later. The window refuses to generate it, so
		// it is written straight into the table, the way an older workspace holds it.
		await insertBill(contractId, isoPeriod(), left);
		const leavingBill = (await billsOf(contractId)).find((b) => b.period === isoPeriod());
		expect(leavingBill?.due_date, "the bill starts on the leaving day").toBe(left);
		expect(leavingBill?.status).toBe("unpaid");

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "a period that starts on the leaving day is not owed").toBe(DEPOSIT);
		expect((await billsOf(contractId)).map((b) => b.period)).not.toContain(isoPeriod());
	}, 60_000);

	it("keeps a settled bill that starts on the day the stay ended", async () => {
		const left = yesterday();
		const { contractId } = await seedContract({ startDate: startOnYesterdaysDay(), endDate: left });
		await insertBill(contractId, isoPeriod(), left);
		expect((await billsOf(contractId))[0].due_date, "the bill starts on the leaving day").toBe(left);
		expect((await pay(contractId, RENT)).error).toBeNull();

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund).toBe(DEPOSIT);
		const after = await billsOf(contractId);
		expect(after.length, "a settled bill is never deleted").toBe(1);
		expect(after[0].status).toBe("paid");
	}, 60_000);

	it("uses the check-out day when the stay was planned to end later", async () => {
		// The renter leaves early: the contract still carries a future end date, and the
		// periods after the check-out day must not be owed either.
		const { contractId } = await seedContract({
			startDate: startOnTodaysDay(),
			endDate: `${shiftPeriod(isoPeriod(), 2)}-15`,
		});
		await generate(contractId, isoPeriod());
		await generate(contractId, shiftPeriod(isoPeriod(), 1));
		expect((await billsOf(contractId)).length).toBe(2);

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "nothing after the check-out day is owed").toBe(DEPOSIT);
		expect((await billsOf(contractId)).length, "both periods start on or after today").toBe(0);
	}, 60_000);

	// --- positive: a bill that is already due is still owed -------------------

	it("deducts a bill that is already due while it drops the bill that is not", async () => {
		const { contractId, renterId } = await seedContract({ deposit: RENT + 150_000 });
		await generate(contractId, shiftPeriod(isoPeriod(), -1));
		await generate(contractId, shiftPeriod(isoPeriod(), 1));

		// The renters list is one of the surfaces that report arrears, so it is read
		// here instead of trusting the number in the test (#381).
		const { data: renterRow } = await c.from("v_renters_list").select("arrears_total").eq("id", renterId).single();
		expect(Number(renterRow?.arrears_total), "the renters list names the same arrears").toBe(RENT);

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "the deposit minus the same figure the list reports").toBe(
			RENT + 150_000 - Number(renterRow?.arrears_total),
		);

		const after = await billsOf(contractId);
		expect(
			after.map((b) => b.period),
			"the past-due bill stays, the future one is gone",
		).toEqual([shiftPeriod(isoPeriod(), -1)]);
		expect(after[0].status, "an unpaid bill keeps its status").toBe("unpaid");
	}, 60_000);

	it("deducts only the balance of a partially paid bill that is already due", async () => {
		const half = RENT / 2;
		const { contractId } = await seedContract({ deposit: half + 20_000 });
		await generate(contractId, shiftPeriod(isoPeriod(), -1));
		const paid = await pay(contractId, half);
		expect(paid.error).toBeNull();

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "the deposit minus the open balance").toBe(20_000);
		const bill = (await billsOf(contractId))[0];
		expect(bill.period).toBe(shiftPeriod(isoPeriod(), -1));
		expect(bill.status, "the partly paid bill stays, with its payment").toBe("partial");
	}, 60_000);

	it("floors the refund at zero when the arrears are larger than the deposit", async () => {
		const { contractId } = await seedContract({ deposit: 100_000 });
		await generate(contractId, shiftPeriod(isoPeriod(), -2));
		await generate(contractId, shiftPeriod(isoPeriod(), -1));

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund).toBe(0);
		const { data: contract } = await c.from("contracts").select("active").eq("id", contractId).single();
		expect(contract?.active, "the contract still closes").toBe(false);
	}, 60_000);

	// --- a settled bill that the stay does not cover ---------------------------

	it("keeps a settled bill that starts after the check-out day, without taking it from the deposit", async () => {
		const { contractId } = await seedContract();
		const nextPeriod = shiftPeriod(isoPeriod(), 1);
		await generate(contractId, nextPeriod);
		const paid = await pay(contractId, RENT);
		expect(paid.error).toBeNull();
		const paymentsBefore = await paymentsOf(contractId);
		expect((await billsOf(contractId))[0].status).toBe("paid");

		// Paying on the due day and leaving on that day is a normal flow. The receipt
		// must survive, and the month must not come off the deposit.
		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund, "a settled month after the stay is not arrears").toBe(DEPOSIT);

		const after = await billsOf(contractId);
		expect(
			after.map((b) => b.period),
			"a bill with money on it is never deleted",
		).toEqual([nextPeriod]);
		expect(after[0].status).toBe("paid");
		expect(await paymentsOf(contractId), "its receipt stays").toEqual(paymentsBefore);
		const { data: closed } = await c.from("contracts").select("active").eq("id", contractId).single();
		expect(closed?.active).toBe(false);
	}, 60_000);

	// --- negative: an open balance on a bill the stay does not cover -----------

	it("refuses on a partly paid bill that starts after the check-out day, and changes nothing", async () => {
		const { contractId, roomId } = await seedContract();
		const nextPeriod = shiftPeriod(isoPeriod(), 1);
		await generate(contractId, nextPeriod);
		const partial = await pay(contractId, RENT / 4);
		expect(partial.error).toBeNull();
		const billsBefore = await billsOf(contractId);
		expect(billsBefore[0].status).toBe("partial");

		const { error } = await checkOut(contractId);
		expect(error, "the open balance could never be paid after the close").not.toBeNull();
		expect(error?.message).toMatch(/still has an open balance/);
		expect(error?.message, "the message names the period").toContain(nextPeriod);

		await expectNothingMoved(contractId, roomId);
		expect(await billsOf(contractId), "the refused check-out deletes nothing").toEqual(billsBefore);
	}, 60_000);

	it("refuses a negative deduction and changes nothing", async () => {
		const { contractId, roomId } = await seedContract();
		const { error } = await checkOut(contractId, -1);
		expect(error?.message).toMatch(/deductions cannot be negative/);
		await expectNothingMoved(contractId, roomId);
	}, 60_000);
});
