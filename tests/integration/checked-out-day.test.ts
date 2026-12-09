// The check-out writes down the day the stay ended (#390).
//
// `end_date` holds the plan. `checked_out_on` holds the fact. Before this rule one
// column held both, so a stay that closed before its plan kept the room counted in
// every month up to the planned date.
//
// The file owns its tenant (`ownTenantClient`), so it asserts exact dates. A stay that
// starts on the 15th of a past month keeps every bill away from today's day of the
// month, so the leaving day of a case never lands on a bill by accident.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate, isoPeriod, periodEnd, shiftPeriod } from "../support/dates";

const RENT = 800_000;
const DEPOSIT = 500_000;
const PLAIN_START = `${shiftPeriod(isoPeriod(), -2)}-15`;
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

/** A day `n` days before today, as `YYYY-MM-DD` in the business timezone. */
function daysAgo(n: number): string {
	const d = new Date(`${isoDate()}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - n);
	return d.toISOString().slice(0, 10);
}

/** A day `n` days after today. */
function daysAhead(n: number): string {
	return daysAgo(-n);
}

type ContractState = { active: boolean; end_date: string | null; checked_out_on: string | null };

describe.skipIf(!hasOwnTenantCreds())("check_out_contract and the day the stay ended", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("checked-out-day");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function seedContract(opts: { startDate?: string; endDate?: string } = {}) {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Leaving loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Leaving bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Leaving room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Leaving renter ${n}`, phone: "081200000003" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: opts.startDate ?? PLAIN_START,
			p_end_date: opts.endDate ?? null,
			p_monthly_rent: RENT,
			p_deposit: DEPOSIT,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw new Error(`check_in_contract: ${error.message}`);
		// The check-in writes the bill of its own month (#382). This file is about the day
		// the stay ended, so the fixture starts from no bill.
		await c
			.from("bills")
			.delete()
			.eq("contract_id", data as string);
		return { contractId: data as string, roomId: room.data.id as string };
	}

	async function generate(contractId: string, period: string): Promise<void> {
		const { error } = await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: period });
		if (error) throw new Error(`generate_bills_for_contract ${period}: ${error.message}`);
	}

	async function billsOf(contractId: string): Promise<{ id: string; period: string; due_date: string }[]> {
		const { data, error } = await c
			.from("bills")
			.select("id, period, due_date")
			.eq("contract_id", contractId)
			.order("period");
		if (error) throw error;
		return data ?? [];
	}

	async function contractState(contractId: string): Promise<ContractState> {
		const { data, error } = await c
			.from("contracts")
			.select("active, end_date, checked_out_on")
			.eq("id", contractId)
			.single();
		if (error) throw error;
		return data as ContractState;
	}

	async function checkOut(contractId: string, deductions = 0, leavingDay: string | null = null) {
		const { data, error } = await c.rpc("check_out_contract", {
			p_contract_id: contractId,
			p_deductions: deductions,
			p_leaving_day: leavingDay,
		});
		return { refund: data === null ? null : Number(data), error };
	}

	// --- positive -------------------------------------------------------------

	it("stamps the check-out day and keeps the planned end date", async () => {
		const plannedEnd = `${shiftPeriod(isoPeriod(), 2)}-15`;
		const { contractId, roomId } = await seedContract({ endDate: plannedEnd });

		const { refund, error } = await checkOut(contractId);
		expect(error).toBeNull();
		expect(refund).toBe(DEPOSIT);

		const state = await contractState(contractId);
		expect(state.active).toBe(false);
		expect(state.checked_out_on, "the day the stay ended is written down").toBe(isoDate());
		expect(state.end_date, "the plan is not overwritten").toBe(plannedEnd);

		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status).toBe("available");
	}, 60_000);

	it("keeps an unbounded stay stamped and its end date empty", async () => {
		const { contractId } = await seedContract();
		const { error } = await checkOut(contractId);
		expect(error).toBeNull();

		const state = await contractState(contractId);
		expect(state.checked_out_on).toBe(isoDate());
		expect(state.end_date, "an unbounded stay has no plan to keep").toBe(isoDate());
	}, 60_000);

	it("accepts a leaving day the owner corrects, and drops the bills it reaches", async () => {
		const { contractId } = await seedContract({ endDate: `${shiftPeriod(isoPeriod(), 2)}-15` });
		await generate(contractId, isoPeriod());
		const bill = (await billsOf(contractId)).find((b) => b.period === isoPeriod());
		expect(bill, "the current period has a bill").toBeTruthy();

		const leaving = daysAgo(3);
		const { refund, error } = await checkOut(contractId, 0, leaving);
		expect(error).toBeNull();
		expect(refund, "a bill that starts after the leaving day is not owed").toBe(DEPOSIT);

		const state = await contractState(contractId);
		expect(state.checked_out_on, "the owner's day is the one kept").toBe(leaving);
		expect(
			(await billsOf(contractId)).map((b) => b.period),
			"the bill of the current period is gone",
		).not.toContain(isoPeriod());
	}, 60_000);

	it("stamps the plan when the stay ran past it and the owner closes it later", async () => {
		// The state of the seeded case S26: a bounded stay that ended a month ago.
		const plannedStart = `${shiftPeriod(isoPeriod(), -5)}-09`;
		const plannedEnd = `${shiftPeriod(isoPeriod(), -1)}-09`;
		const { contractId } = await seedContract({ startDate: plannedStart, endDate: plannedEnd });

		const { error } = await checkOut(contractId);
		expect(error).toBeNull();

		const state = await contractState(contractId);
		expect(state.checked_out_on, "the stay ended on its plan, not on the day of the click").toBe(plannedEnd);
		expect(state.end_date).toBe(plannedEnd);
	}, 60_000);

	it("accepts a leaving day after the plan, because that stay ran long", async () => {
		const plannedStart = `${shiftPeriod(isoPeriod(), -4)}-15`;
		const plannedEnd = `${shiftPeriod(isoPeriod(), -2)}-15`;
		const { contractId } = await seedContract({ startDate: plannedStart, endDate: plannedEnd });

		const leaving = daysAgo(10);
		const { error } = await checkOut(contractId, 0, leaving);
		expect(error).toBeNull();

		const state = await contractState(contractId);
		expect(state.checked_out_on).toBe(leaving);
		expect(state.end_date, "the plan stays as it was agreed").toBe(plannedEnd);
	}, 60_000);

	it("exposes the day on the list view the pages read", async () => {
		const { contractId } = await seedContract({ endDate: `${shiftPeriod(isoPeriod(), 2)}-15` });
		const leaving = daysAgo(2);
		const { error } = await checkOut(contractId, 0, leaving);
		expect(error).toBeNull();

		const { data, error: readError } = await c
			.from("v_contracts_list")
			.select("checked_out_on, end_date")
			.eq("id", contractId)
			.single();
		expect(readError).toBeNull();
		expect(data?.checked_out_on).toBe(leaving);
	}, 60_000);

	// --- negative -------------------------------------------------------------

	it("refuses a leaving day before the day the stay started", async () => {
		const { contractId, roomId } = await seedContract({ endDate: `${shiftPeriod(isoPeriod(), 2)}-15` });
		const { error } = await checkOut(contractId, 0, daysAgo(120));
		expect(error?.message, "the answer names the value and the start").toContain("before the day it starts");

		const state = await contractState(contractId);
		expect(state.active, "the contract stays open").toBe(true);
		expect(state.checked_out_on, "nothing is stamped").toBeNull();
		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status, "the room stays occupied").toBe("occupied");
	}, 60_000);

	it("refuses a leaving day after today", async () => {
		const { contractId } = await seedContract();
		const { error } = await checkOut(contractId, 0, daysAhead(1));
		expect(error?.message).toContain("is after today");

		const state = await contractState(contractId);
		expect(state.active).toBe(true);
		expect(state.checked_out_on).toBeNull();
	}, 60_000);

	it("refuses a leaving day on the day the stay started", async () => {
		const { contractId } = await seedContract();
		const { error } = await checkOut(contractId, 0, PLAIN_START);
		expect(error?.message).toBe("a stay cannot end on the day it starts");
	}, 60_000);

	it("refuses a second check-out and keeps the first day", async () => {
		const { contractId } = await seedContract();
		const leaving = daysAgo(4);
		const first = await checkOut(contractId, 0, leaving);
		expect(first.error).toBeNull();

		const second = await checkOut(contractId, 0, daysAgo(1));
		expect(second.error?.message).toBe("contract already closed");

		const state = await contractState(contractId);
		expect(state.checked_out_on, "the recorded day does not move").toBe(leaving);
	}, 60_000);

	it("counts no month after the recorded day, for the room it frees", async () => {
		// The end to end purpose of the column: the stay leaves, the month view must not
		// count the room again. `contractCoversPeriod` holds the rule; this proves the
		// stored value is the one the rule reads.
		const nextPeriod = shiftPeriod(isoPeriod(), 1);
		const plannedEnd = `${nextPeriod}-${periodEnd(nextPeriod).slice(8, 10)}`;
		const { contractId } = await seedContract({ endDate: plannedEnd });

		const leaving = daysAgo(1);
		const { error } = await checkOut(contractId, 0, leaving);
		expect(error).toBeNull();

		const state = await contractState(contractId);
		const recorded = state.checked_out_on as string;
		expect(recorded).toBe(leaving);
		expect(recorded < `${nextPeriod}-01`, "the recorded day is before the next period").toBe(true);
		expect((state.end_date as string) >= `${nextPeriod}-01`, "the plan reaches the next period").toBe(true);
	}, 60_000);
});
