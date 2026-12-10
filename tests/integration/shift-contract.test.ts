// `shift_contract`'s rules, pinned at the database level (#403).
//
// The dialogs cannot prove the hard part: the periods of a contract are unique on
// `(contract_id, period)`, so a shift moves each period onto the one the next bill
// still holds. A wrong order raises a raw unique violation, and the whole point of the
// function is that it does not. The refusals are out of reach of a browser too.
//
// The file owns its tenant (`ownTenantClient`), so it asserts exact values instead of
// counts that a concurrent file could shift.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate } from "../support/dates";

const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const RENT = 500_000;

type Bill = { period: string; due_date: string; amount: number; status: string };

/** The first day of a period `months` after `period` (`YYYY-MM`). */
function addMonths(period: string, months: number): string {
	const [y, m] = period.split("-").map(Number);
	const total = y * 12 + (m - 1) + months;
	return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** The periods of a closed run of months, starting at `first`. */
function periods(first: string, count: number): string[] {
	return Array.from({ length: count }, (_, i) => addMonths(first, i));
}

describe.skipIf(!hasOwnTenantCreds())("shift_contract", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("shift-contract");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** Check in a renter on `start` with an optional `end`. No late fee, so every bill
	 * carries the rent and an amount assertion says what it means. */
	async function seedContract(start: string, end: string | null): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Shift loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Shift bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Shift room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Shift renter ${n}`, phone: "0812" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data: contract, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: start,
			p_end_date: end,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw error;
		return contract as string;
	}

	/** Write the bills of `list` through the RPC that owns the rule. */
	async function fillBills(contractId: string, list: string[]): Promise<void> {
		for (const period of list) {
			const { error } = await c.rpc("generate_bills_for_contract", {
				p_period: period,
				p_contract_id: contractId,
			});
			if (error) throw error;
		}
	}

	/**
	 * A payment written straight into the table, with the bill status the RPC sets.
	 * `record_payment` fills the oldest open bill first (#413), so money on a later bill
	 * while an earlier one is open is a state only an older release could write — and
	 * this case is about what the date change does with that money.
	 */
	async function payDirectly(billId: string, amount: number): Promise<void> {
		const pay = await c
			.from("payments")
			.insert({ tenant_id: own.tenantId, bill_id: billId, date: isoDate(), amount, method: "cash" });
		if (pay.error) throw pay.error;
		const { data: bill } = await c.from("bills").select("amount").eq("id", billId).single();
		const { data: rows } = await c.from("payments").select("amount").eq("bill_id", billId);
		const paid = (rows ?? []).reduce((sum, p) => sum + Number(p.amount), 0);
		await c
			.from("bills")
			.update({ status: paid >= Number(bill?.amount) ? "paid" : "partial" })
			.eq("id", billId);
	}

	async function billsOf(contractId: string): Promise<Bill[]> {
		const { data, error } = await c
			.from("bills")
			.select("period, due_date, amount, status")
			.eq("contract_id", contractId)
			.order("period");
		if (error) throw error;
		return data as Bill[];
	}

	async function startOf(contractId: string): Promise<string> {
		const { data, error } = await c.from("contracts").select("start_date").eq("id", contractId).single();
		if (error) throw error;
		return data.start_date as string;
	}

	it("moves forward across a year boundary and keeps every amount", async () => {
		const contractId = await seedContract("2026-10-02", null);
		const before = periods("2026-10", 12);
		await fillBills(contractId, before.slice(1));
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(before);

		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2027-01-15" });
		expect(error, "the periods move onto the next period, and the order keeps them unique").toBeNull();
		expect(await startOf(contractId)).toBe("2027-01-15");

		const after = await billsOf(contractId);
		expect(after.map((b) => b.period)).toEqual(periods("2027-01", 12));
		// The due date follows the new day of the month, and never the old one.
		expect(after.map((b) => b.due_date)).toEqual(periods("2027-01", 12).map((p) => `${p}-15`));
		expect(after.map((b) => b.amount)).toEqual(before.map(() => RENT));
		expect(after.map((b) => b.status)).toEqual(periods("2027-01", 12).map(() => "unpaid"));
	});

	it("moves backward across a year boundary", async () => {
		const contractId = await seedContract("2027-01-15", null);
		await fillBills(contractId, periods("2027-02", 11));

		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-09-27" });
		expect(error).toBeNull();
		expect(await startOf(contractId)).toBe("2026-09-27");

		const after = await billsOf(contractId);
		expect(after.map((b) => b.period)).toEqual(periods("2026-09", 12));
		expect(after.map((b) => b.due_date)).toEqual(periods("2026-09", 12).map((p) => `${p}-27`));
	});

	it("keeps the periods when the new day is in the same month", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");
		await fillBills(contractId, ["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);

		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-10-15" });
		expect(error).toBeNull();

		const after = await billsOf(contractId);
		expect(after.map((b) => b.period)).toEqual(periods("2026-10", 6));
		expect(after.map((b) => b.due_date)).toEqual(periods("2026-10", 6).map((p) => `${p}-15`));
	});

	it("drops the bills a forward shift pushes past the end date", async () => {
		const contractId = await seedContract("2026-10-02", "2027-10-02");
		await fillBills(contractId, periods("2026-11", 11));

		// Two months forward puts the last two periods on or after the planning day.
		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-12-15" });
		expect(error).toBeNull();
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-12", 10));
	});

	it("refuses to drop a bill that still has an open balance", async () => {
		const contractId = await seedContract("2026-10-02", "2027-03-02");
		await fillBills(contractId, periods("2026-11", 4));

		// A part payment on the last period, and a new day before it, so the first guard
		// (a paid bill before the new start) does not answer first.
		const { data: last } = await c
			.from("bills")
			.select("id, period")
			.eq("contract_id", contractId)
			.order("period", { ascending: false })
			.limit(1)
			.single();
		await payDirectly(last!.id, 100_000);

		// Two months forward puts that period on the planning day. Its balance could
		// never be paid once the period sits outside the stay.
		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-12-02" });
		expect(error?.message).toMatch(/open balance/);
		expect(await startOf(contractId), "a refused shift writes nothing").toBe("2026-10-02");
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-10", 5));
	});

	it("refuses a new day that would pass a bill holding a payment", async () => {
		const contractId = await seedContract("2026-10-02", null);
		await fillBills(contractId, periods("2026-11", 3));
		const paidPeriod = (await billsOf(contractId))[0].period;
		const paid = await c.rpc("record_payment", { p_contract_id: contractId, p_amount: RENT });
		expect(paid.error).toBeNull();

		// The money sits on the first period, and the log keeps that period. A later
		// check-in day would hand that money a period the renter never paid for.
		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-12-05" });
		expect(error?.message).toMatch(/already holds a payment/);
		expect(await startOf(contractId), "a refused shift writes nothing").toBe("2026-10-02");
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-10", 4));
		expect((await billsOf(contractId))[0].period).toBe(paidPeriod);

		// A backward shift does not pass that bill, so it proceeds.
		const back = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-09-05" });
		expect(back.error).toBeNull();
	});

	it("moves a stay that has no bills at all", async () => {
		const contractId = await seedContract("2026-10-02", null);
		const del = await c.from("bills").delete().eq("contract_id", contractId);
		if (del.error) throw del.error;

		const { error } = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-10-09" });
		expect(error).toBeNull();
		expect(await startOf(contractId)).toBe("2026-10-09");
		expect(await billsOf(contractId)).toEqual([]);
	});

	it("refuses a day on or after the end date, a closed contract and an unknown one", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");

		const onEnd = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2027-04-02" });
		expect(onEnd.error?.message).toMatch(/on or after its end date/);
		expect(await startOf(contractId)).toBe("2026-10-02");

		// The same day is not a move: it succeeds and changes nothing.
		const same = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-10-02" });
		expect(same.error).toBeNull();
		expect(await startOf(contractId)).toBe("2026-10-02");

		const out = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(out.error).toBeNull();
		const closed = await c.rpc("shift_contract", { p_contract_id: contractId, p_new_start: "2026-10-20" });
		expect(closed.error?.message).toMatch(/contract is closed/);

		const missing = await c.rpc("shift_contract", {
			p_contract_id: "00000000-0000-4000-8000-000000000000",
			p_new_start: "2026-10-20",
		});
		expect(missing.error?.message).toMatch(/contract not found/);
	});

	it("refuses a contract that belongs to another tenant", async () => {
		const contractId = await seedContract("2026-10-02", null);

		const other = await ownTenantClient("shift-contract-foreign");
		try {
			const foreign = await other.client.rpc("shift_contract", {
				p_contract_id: contractId,
				p_new_start: "2026-10-20",
			});
			expect(foreign.error?.message).toMatch(/not a member of this tenant/);
			expect(await startOf(contractId), "the foreign call changed nothing").toBe("2026-10-02");
		} finally {
			await other.dispose();
		}
	}, 60_000);
});
