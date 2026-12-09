// The rules `generate_bills` applies beyond "make a bill": the stay window, the
// late fee, idempotency and the period format.
//
// `billing-flow.test.ts` walks the happy path and `generate-bills-authz.test.ts` the
// permissions, but nobody asserted what the generator *declines* to bill — a period
// before the stay started, a period after it ended, the same period twice — or that a
// late fee lands on the amount. Those are the answers a wrong one of which shows up
// as money, not as a failed request.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate, periodEnd, shiftPeriod } from "../support/dates";

const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const RENT = 500_000;
const LATE_FEE = 25_000;

describe.skipIf(!hasOwnTenantCreds())("generate_bills rules", () => {
	let own: OwnTenant;
	let c: SupabaseClient;
	let businessMonth = "";
	/** `-2`, `-1`, `0` in business months from today. */
	const months: Record<string, string> = {};

	beforeAll(async () => {
		own = await ownTenantClient("generate-bills");
		c = own.client;
		const { data: today } = await c.rpc("business_today");
		businessMonth = (today as string).slice(0, 7);
		for (const offset of [-2, -1, 0]) months[offset] = shiftPeriod(businessMonth, offset);
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/**
	 * Check in a renter whose stay starts on the first day of `startPeriod` and, when
	 * given, ends on the last day of `endPeriod`.
	 */
	async function seedStay(startPeriod: string, endPeriod: string | null, lateFee = 0, day = 1): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Rm ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Rnt ${n}`, phone: "081200000007" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data: contract, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: `${startPeriod}-${String(day).padStart(2, "0")}`,
			p_end_date: endPeriod
				? day === 1
					? periodEnd(endPeriod)
					: `${endPeriod}-${String(day).padStart(2, "0")}`
				: null,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: lateFee,
		});
		if (error) throw error;
		// The check-in writes the bill of its own month (#382). These cases are about the
		// generator, so the fixture starts from no bill and the check-in bill has a case
		// of its own below.
		await c
			.from("bills")
			.delete()
			.eq("contract_id", contract as string);
		return contract as string;
	}

	async function billsOf(contractId: string) {
		const { data, error } = await c
			.from("bills")
			.select("period, amount, status")
			.eq("contract_id", contractId)
			.order("period");
		if (error) throw error;
		return (data ?? []).map((b) => ({
			period: b.period as string,
			amount: Number(b.amount),
			status: b.status as string,
		}));
	}

	it("bills only the periods inside the stay window, and says how many it created", async () => {
		const contractId = await seedStay(months["-2"], months["-1"]);

		const beforeStay = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: shiftPeriod(businessMonth, -3),
		});
		expect(beforeStay.error).toBeNull();
		expect(beforeStay.data, "nothing before the stay started").toBe(0);

		const inside = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: months["-1"],
		});
		expect(inside.error).toBeNull();
		expect(inside.data, "the last month of the stay is billed").toBe(1);

		const afterStay = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: businessMonth,
		});
		expect(afterStay.error).toBeNull();
		expect(afterStay.data, "nothing after the stay ended").toBe(0);

		expect(await billsOf(contractId)).toEqual([{ period: months["-1"], amount: RENT, status: "unpaid" }]);
	});

	// The headline of #382: a period follows the bill, not the calendar, so a stay of one
	// year pays twelve months and not thirteen.
	it("bills twelve months for a stay of one year from a mid-month check-in", async () => {
		const start = shiftPeriod(businessMonth, -11);
		const end = shiftPeriod(businessMonth, 1);
		const contractId = await seedStay(start, end, 0, 2);

		let created = 0;
		for (let back = 0; back <= 12; back += 1) {
			const { data, error } = await c.rpc("generate_bills_for_contract", {
				p_contract_id: contractId,
				p_period: shiftPeriod(start, back),
			});
			expect(error).toBeNull();
			created += Number(data);
		}

		const bills = await billsOf(contractId);
		expect(created, "twelve bills for one year").toBe(12);
		expect(bills, "and no bill for the month the stay ends in").toHaveLength(12);
		expect(bills[bills.length - 1].period, "the last bill is the month before the leaving day").toBe(
			shiftPeriod(end, -1),
		);
	});

	it("writes the bill of the check-in month without a second call", async () => {
		const contractId = await seedStay(months["-1"], null);
		// Undo the fixture's cleanup: the check-in bill is the subject of this case.
		await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: months["-1"] });
		expect(await billsOf(contractId)).toEqual([{ period: months["-1"], amount: RENT, status: "unpaid" }]);

		// A check-in on a day other than the first of the month would otherwise wait for
		// the owner to press "Generate bills" (#382).
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Rm ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Rnt ${n}`, phone: "081200000008" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;
		const startDate = `${months["0"]}-09`;
		const { data: booked, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: startDate,
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(error).toBeNull();

		const created = await billsOf(booked as string);
		expect(created, "one bill, for the check-in month").toHaveLength(1);
		expect(created[0].period).toBe(months["0"]);
	});

	it("creates a period once, however often it is asked", async () => {
		const contractId = await seedStay(months["-1"], null);

		const first = await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: months["-1"] });
		expect(first.data).toBe(1);
		const again = await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: months["-1"] });
		expect(again.error).toBeNull();
		expect(again.data, "the second run creates nothing").toBe(0);

		expect(await billsOf(contractId)).toHaveLength(1);
	});

	it("refuses a malformed period instead of billing something", async () => {
		const contractId = await seedStay(months["-1"], null);
		for (const period of ["2026-13", "2026-1", "last month", ""]) {
			const bad = await c.rpc("generate_bills_for_contract", { p_contract_id: contractId, p_period: period });
			expect(bad.error?.message, `period ${JSON.stringify(period)}`).toMatch(/invalid period/);
		}
		expect(await billsOf(contractId), "a refused period writes nothing").toEqual([]);
	});

	it("adds the late fee only when the previous period is still unpaid past its grace", async () => {
		// Two stays that both began two months ago: one pays its first bill, the other does not.
		const unpaid = await seedStay(months["-2"], null, LATE_FEE);
		const settling = await seedStay(months["-2"], null, LATE_FEE);

		const first = await c.rpc("generate_bills_for_tenant", { p_period: months["-2"] });
		expect(first.error).toBeNull();

		const [settlingBill] = await billsOf(settling);
		const paid = await c.rpc("record_payment", {
			p_contract_id: settling,
			p_amount: settlingBill.amount,
			p_method: "cash",
			p_date: isoDate(),
			p_notes: null,
			p_bill_id: null,
		});
		expect(paid.error?.message ?? null).toBeNull();

		const next = await c.rpc("generate_bills_for_tenant", { p_period: months["-1"] });
		expect(next.error).toBeNull();

		const lateBill = (await billsOf(unpaid)).find((b) => b.period === months["-1"]);
		const cleanBill = (await billsOf(settling)).find((b) => b.period === months["-1"]);
		// `due_date_for(-2, first of month)` is the 1st of two months ago, which is past
		// any grace: the unpaid stay owes rent plus one late fee.
		expect(lateBill?.amount).toBe(RENT + LATE_FEE);
		expect(cleanBill?.amount).toBe(RENT);
	}, 60_000);
});
