// `set_contract_end_date`'s rules, pinned at the database level (#405).
//
// The dialog cannot prove the hard part: a shorter stay leaves bills outside the stay
// window, and the money on those bills decides what happens. A bill with no payment
// goes, a settled one stays with its receipt, and an open balance stops the call.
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

function periods(first: string, count: number): string[] {
	return Array.from({ length: count }, (_, i) => addMonths(first, i));
}

describe.skipIf(!hasOwnTenantCreds())("set_contract_end_date", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("set-contract-end-date");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** Check in a renter on `start` with `end`, and no late fee so each amount is the rent. */
	async function seedContract(start: string, end: string | null): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `End loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `End bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `End room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `End renter ${n}`, phone: "0813" })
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
	 * this case is about what a shorter stay does with that money.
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

	async function endOf(contractId: string): Promise<string | null> {
		const { data, error } = await c.from("contracts").select("end_date").eq("id", contractId).single();
		if (error) throw error;
		return (data?.end_date as string | null) ?? null;
	}

	it("shortens a stay, removes the bills after it, and keeps the due day", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");
		const before = periods("2026-10", 6);
		await fillBills(contractId, before.slice(1));
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(before);

		const { error } = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-02-02" });
		expect(error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-02-02");

		// A bill that falls due on or after the day the stay ends is not owed (#382).
		const after = await billsOf(contractId);
		expect(after.map((b) => b.period)).toEqual(periods("2026-10", 4));
		// The due date still comes from the check-in day alone.
		expect(after.every((b) => b.due_date.endsWith("-02"))).toBe(true);
		expect(after.map((b) => b.amount)).toEqual(before.slice(0, 4).map(() => RENT));
	});

	it("lengthens a stay without writing a bill", async () => {
		const contractId = await seedContract("2026-10-02", "2027-02-02");
		await fillBills(contractId, periods("2026-11", 3));

		const { error } = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-06-02" });
		expect(error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-06-02");
		// `Generate bills` owns the periods the longer stay now covers.
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-10", 4));
	});

	it("refuses to drop a bill that still has an open balance, and keeps a settled one", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");
		await fillBills(contractId, periods("2026-11", 5));

		const { data: last } = await c
			.from("bills")
			.select("id")
			.eq("contract_id", contractId)
			.eq("period", "2027-03")
			.single();
		await payDirectly(last!.id, 100_000);

		const refused = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-02-02" });
		expect(refused.error?.message).toMatch(/open balance/);
		expect(await endOf(contractId), "a refused call writes nothing").toBe("2027-04-02");
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-10", 6));

		// Settle it, and the same shorter stay keeps it with its receipt.
		await payDirectly(last!.id, RENT - 100_000);

		const ok = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-02-02" });
		expect(ok.error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-02-02");
		const after = await billsOf(contractId);
		expect(after.map((b) => b.period)).toEqual([...periods("2026-10", 4), "2027-03"]);
		expect(after.at(-1)?.status).toBe("paid");
	});

	it("sets an end date on an open-ended stay, and treats the same day as a no-op", async () => {
		const contractId = await seedContract("2026-10-02", null);
		expect(await endOf(contractId)).toBeNull();

		const { error } = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-01-02" });
		expect(error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-01-02");

		const same = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-01-02" });
		expect(same.error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-01-02");
	});

	it("refuses a day on or before the start, a closed contract and an unknown one", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");

		const onStart = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2026-10-02" });
		expect(onStart.error?.message).toMatch(/must be after the start date/);
		expect(onStart.error?.message, "not a raw constraint violation").not.toMatch(/23514|check constraint/i);

		const before = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2026-09-01" });
		expect(before.error?.message).toMatch(/must be after the start date/);
		expect(await endOf(contractId)).toBe("2027-04-02");

		const out = await c.rpc("check_out_contract", { p_contract_id: contractId, p_deductions: 0 });
		expect(out.error).toBeNull();
		const closed = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-06-02" });
		expect(closed.error?.message).toMatch(/contract is closed/);
		const closedClear = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: null });
		expect(closedClear.error?.message).toMatch(/contract is closed/);

		const unknown = await c.rpc("set_contract_end_date", {
			p_contract_id: "00000000-0000-4000-8000-000000000000",
			p_new_end: "2027-06-02",
		});
		expect(unknown.error?.message).toMatch(/contract not found/);
	});

	it("clears the end date back to indefinite and keeps every bill", async () => {
		const contractId = await seedContract("2026-10-02", "2027-02-02");
		await fillBills(contractId, periods("2026-11", 3));
		const before = await billsOf(contractId);
		expect(before).toHaveLength(4);

		const { error } = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: null });
		expect(error).toBeNull();
		expect(await endOf(contractId)).toBeNull();
		// The window only grows, so no bill leaves and no due date moves.
		expect(await billsOf(contractId)).toEqual(before);

		// A clear on a stay that is already indefinite writes nothing.
		const again = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: null });
		expect(again.error).toBeNull();
		expect(await endOf(contractId)).toBeNull();

		// A real day still ends the stay after the clear.
		const later = await c.rpc("set_contract_end_date", { p_contract_id: contractId, p_new_end: "2027-03-02" });
		expect(later.error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-03-02");

		// The narrow entry point is not the way back: it moves a date forward only.
		const viaExtend = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: null });
		expect(viaExtend.error?.message).toMatch(/after current end date/);
		expect(await endOf(contractId)).toBe("2027-03-02");
	});

	it("keeps the narrow extend entry point working on the same rule", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");
		await fillBills(contractId, periods("2026-11", 5));

		// Forward only, in its own words, so an older bundle hears what it always heard.
		const backward = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: "2027-01-02" });
		expect(backward.error?.message).toMatch(/after current end date/);

		const forward = await c.rpc("extend_contract", { p_contract_id: contractId, p_new_end_date: "2027-06-02" });
		expect(forward.error).toBeNull();
		expect(await endOf(contractId)).toBe("2027-06-02");
		// The delegation reaches the same bill rule: nothing outside a longer stay goes.
		expect((await billsOf(contractId)).map((b) => b.period)).toEqual(periods("2026-10", 6));
	});

	it("refuses a contract that belongs to another tenant", async () => {
		const contractId = await seedContract("2026-10-02", "2027-04-02");

		const other = await ownTenantClient("set-contract-end-date-foreign");
		try {
			const foreign = await other.client.rpc("set_contract_end_date", {
				p_contract_id: contractId,
				p_new_end: "2027-06-02",
			});
			expect(foreign.error?.message).toMatch(/not a member of this tenant/);
			expect(await endOf(contractId), "the foreign call changed nothing").toBe("2027-04-02");
		} finally {
			await other.dispose();
		}
	}, 60_000);
});
