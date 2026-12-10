// A payment fills the oldest open bill before any later month (#413).
//
// The FIFO path always did that. The period path took the whole payment for a later
// bill while an earlier bill was still open, so a renter could hold a partial December
// bill while October stayed unpaid.
//
// The file owns its tenant, so the amounts are exact. The stay starts on the 15th of a
// past month, which exists in every month and keeps the run independent of the day.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate, isoPeriod, shiftPeriod } from "../support/dates";

const RENT = 700_000;
const PLAIN_START = `${shiftPeriod(isoPeriod(), -3)}-15`;
const THIS_PERIOD = isoPeriod();
const LAST_MONTH = shiftPeriod(isoPeriod(), -1);
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

type BillRow = { id: string; period: string; amount: number; status: string };

describe.skipIf(!hasOwnTenantCreds())("record_payment and the oldest open bill", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("payment-oldest");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** A contract that holds the bill of its check-in month and the last month, no more. */
	async function seedContract(): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Oldest loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Oldest bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Oldest room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Oldest renter ${n}`, phone: "081200000006" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: PLAIN_START,
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw new Error(`check_in_contract: ${error.message}`);
		const contractId = data as string;
		// The case owns its bill set, so the extra months of the stay are removed.
		await c.from("bills").delete().eq("contract_id", contractId);
		for (const period of [shiftPeriod(isoPeriod(), -3), LAST_MONTH, THIS_PERIOD]) {
			const bill = await c.from("bills").insert({
				tenant_id: own.tenantId,
				contract_id: contractId,
				period,
				amount: RENT,
				due_date: `${period}-15`,
			});
			if (bill.error) throw new Error(`bill ${period}: ${bill.error.message}`);
		}
		return contractId;
	}

	async function billsOf(contractId: string): Promise<BillRow[]> {
		const { data, error } = await c
			.from("bills")
			.select("id, period, amount, status")
			.eq("contract_id", contractId)
			.order("period");
		if (error) throw error;
		return (data ?? []) as BillRow[];
	}

	const pay = (contractId: string, amount: number, billId: string | null = null) =>
		c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: amount,
			p_method: "cash",
			p_date: isoDate(),
			p_notes: null,
			p_bill_id: billId,
		});

	it("refuses a later month while an earlier bill is open, and names that month", async () => {
		const contractId = await seedContract();
		const bills = await billsOf(contractId);
		const newest = bills.at(-1);

		const refused = await pay(contractId, 100_000, newest?.id ?? null);

		expect(refused.error?.message).toMatch(/is still open; settle the oldest period first/);
		expect(refused.error?.message).toContain(bills[0].period);
		const after = await billsOf(contractId);
		expect(
			after.every((b) => b.status === "unpaid"),
			"a refused payment writes nothing",
		).toBe(true);
	});

	it("accepts the oldest open bill, then the next one", async () => {
		const contractId = await seedContract();
		const bills = await billsOf(contractId);

		expect((await pay(contractId, RENT, bills[0].id)).error).toBeNull();
		// The first bill is settled now, so the next month is the oldest open one.
		const second = await pay(contractId, RENT, bills[1].id);
		expect(second.error).toBeNull();

		const after = await billsOf(contractId);
		expect(after.map((b) => b.status)).toEqual(["paid", "paid", "unpaid"]);
	});

	it("keeps the oldest-first run, which needs no bill", async () => {
		const contractId = await seedContract();

		const { data, error } = await pay(contractId, RENT * 2);

		expect(error).toBeNull();
		expect(data, "the run writes one payment for each bill it fills").toHaveLength(2);
		const after = await billsOf(contractId);
		expect(after.map((b) => b.status)).toEqual(["paid", "paid", "unpaid"]);
	});

	it("lets a renter who is current pay a later month in advance", async () => {
		const contractId = await seedContract();
		const bills = await billsOf(contractId);
		// Settle everything up to last month, so nothing is open before this month.
		expect((await pay(contractId, RENT * 2)).error).toBeNull();

		const advance = await pay(contractId, RENT, bills[2].id);

		expect(advance.error).toBeNull();
		const after = await billsOf(contractId);
		expect(after[2].status).toBe("paid");
	});
});
