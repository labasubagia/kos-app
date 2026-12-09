// A booking that has not started can be cancelled (#392).
//
// The check-in accepts a stay that starts later, and the sweep bills it when the
// month comes. When the booking is wrong, nothing could undo it: the check-out
// refuses a stay that has not started, and no page offers a delete, so the room
// stayed held for a renter who never arrives.
//
// `cancel_booking` removes the booking and its bills and leaves the room free,
// because the state is derived from the active contracts (#396). Two guards keep a
// fact that is worth keeping: a stay that started belongs to the check-out, and a
// bill that holds a payment is named and kept, so the money cannot leave with it.
//
// The file owns its tenant (`ownTenantClient`), so it reads its own rooms and no
// other.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../support/db";
import { isoDate, isoPeriod, shiftPeriod } from "../support/dates";

const RENT = 900_000;
const DEPOSIT = 400_000;
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

/** A day `days` after today, as `YYYY-MM-DD`. */
function dayAfter(days: number): string {
	const d = new Date(`${isoDate()}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

describe.skipIf(!hasOwnTenantCreds())("cancel_booking", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("cancel-booking");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	/** A room and a renter, joined by a contract that starts in the future. */
	async function seedBooking(opts: { startDate?: string } = {}) {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Cancel loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Cancel bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Cancel room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: `Cancel renter ${n}`, phone: "081200000003" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: opts.startDate ?? dayAfter(10),
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: DEPOSIT,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (error) throw new Error(`check_in_contract: ${error.message}`);
		return { contractId: data as string, roomId: room.data.id as string, renterId: renter.data.id as string };
	}

	/** The state the view derives for one room. */
	async function roomState(roomId: string): Promise<string | null> {
		const { data, error } = await c.from("v_rooms_list").select("status").eq("id", roomId).maybeSingle();
		if (error) throw error;
		return data?.status ?? null;
	}

	async function billCount(contractId: string): Promise<number> {
		const { count, error } = await c
			.from("bills")
			.select("id", { count: "exact", head: true })
			.eq("contract_id", contractId);
		if (error) throw error;
		return count ?? 0;
	}

	it("removes the booking and frees the room", async () => {
		const { contractId, roomId } = await seedBooking();
		// The booking holds the room before the cancel.
		expect(await roomState(roomId)).toBe("upcoming");

		const { error } = await c.rpc("cancel_booking", { p_contract_id: contractId });
		expect(error).toBeNull();

		const gone = await c.from("contracts").select("id").eq("id", contractId).maybeSingle();
		expect(gone.error).toBeNull();
		expect(gone.data).toBeNull();
		expect(await roomState(roomId)).toBe("available");
	});

	it("takes the bills of the booking with it", async () => {
		const { contractId } = await seedBooking();
		const { error: genError } = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: shiftPeriod(isoPeriod(), 1),
		});
		expect(genError).toBeNull();
		expect(await billCount(contractId)).toBeGreaterThan(0);

		const { error } = await c.rpc("cancel_booking", { p_contract_id: contractId });
		expect(error).toBeNull();
		expect(await billCount(contractId)).toBe(0);
	});

	it("refuses a stay that started, and names the check-out", async () => {
		const startDate = `${shiftPeriod(isoPeriod(), -1)}-10`;
		const { contractId, roomId } = await seedBooking({ startDate });

		const { error } = await c.rpc("cancel_booking", { p_contract_id: contractId });
		expect(error?.message).toContain("close it with the check-out");
		expect(error?.message).toContain(startDate);

		const kept = await c.from("contracts").select("id, active").eq("id", contractId).maybeSingle();
		expect(kept.data?.id).toBe(contractId);
		expect(kept.data?.active).toBe(true);
		expect(await roomState(roomId)).toBe("occupied");
	});

	it("refuses a contract that is already closed", async () => {
		const { contractId } = await seedBooking();
		await c.from("contracts").update({ active: false }).eq("id", contractId);

		const { error } = await c.rpc("cancel_booking", { p_contract_id: contractId });
		expect(error?.message).toContain("contract already closed");

		const kept = await c.from("contracts").select("id").eq("id", contractId).maybeSingle();
		expect(kept.data?.id).toBe(contractId);
	});

	it("refuses when a bill of the booking holds a payment, and keeps them both", async () => {
		const { contractId } = await seedBooking();
		const period = shiftPeriod(isoPeriod(), 1);
		const { error: genError } = await c.rpc("generate_bills_for_contract", {
			p_contract_id: contractId,
			p_period: period,
		});
		expect(genError).toBeNull();
		const bill = await c.from("bills").select("amount").eq("contract_id", contractId).single();
		const { error: payError } = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(bill.data?.amount),
			p_method: "cash",
			p_date: isoDate(),
		});
		expect(payError).toBeNull();

		// The payment lands on the oldest bill of the booking, which is the bill the check-in
		// wrote for its own month (#382), and the refusal names that period.
		const { data: paidRow } = await c
			.from("bills")
			.select("period")
			.eq("contract_id", contractId)
			.neq("status", "unpaid")
			.order("period")
			.limit(1)
			.maybeSingle();
		const { error } = await c.rpc("cancel_booking", { p_contract_id: contractId });
		expect(error?.message).toContain(paidRow?.period ?? period);
		expect(error?.message).toContain("the cancel would remove that money");

		const kept = await c.from("contracts").select("id").eq("id", contractId).maybeSingle();
		expect(kept.data?.id).toBe(contractId);
		expect(await billCount(contractId)).toBeGreaterThan(0);
	});

	it("refuses a contract of another tenant", async () => {
		const { contractId } = await seedBooking();
		const other = await ownTenantClient("cancel-booking-other");

		try {
			// The function finds the row, because it runs as the definer, and then
			// refuses on the membership: a name of another tenant changes nothing.
			const { error } = await other.client.rpc("cancel_booking", { p_contract_id: contractId });
			expect(error?.message).toContain("not a member of this tenant");

			const kept = await c.from("contracts").select("id").eq("id", contractId).maybeSingle();
			expect(kept.data?.id).toBe(contractId);
		} finally {
			await other.dispose();
		}
	});

	it("is not callable without a session", async () => {
		// The same host and key the other helpers read, so CI's own stack answers too.
		const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
			auth: { persistSession: false, autoRefreshToken: false },
		});
		const { error } = await anon.rpc("cancel_booking", {
			p_contract_id: "00000000-0000-4000-8000-000000000000",
		});
		expect(error?.message.toLowerCase()).toContain("not authenticated");
	});
});
