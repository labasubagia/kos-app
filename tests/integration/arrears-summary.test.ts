// `arrears_summary`: what the renters list and the arrears cards ask for, and the
// only aggregate that had no test at the database level (the list's own filters are
// covered through `v_renters_list` in `renters-arrears.test.ts`).
//
// A bill counts as arrears through `bill_stage`: unpaid and `today >= due_date`. The
// case is built from a stay that started last month, so the period's due date is in
// the past without any clock trickery.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate, shiftPeriod } from "../support/dates";

const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const RENT = 500_000;

describe.skipIf(!hasOwnTenantCreds())("arrears_summary", () => {
	let own: OwnTenant;
	let c: SupabaseClient;
	let renterName = "";
	let locationName = "";
	let period = "";
	let contractId = "";

	beforeAll(async () => {
		own = await ownTenantClient("arrears-summary");
		c = own.client;

		const { data: today } = await c.rpc("business_today");
		period = shiftPeriod((today as string).slice(0, 7), -1);

		const n = corr();
		renterName = `Arrears renter ${n}`;
		locationName = `Arrears loc ${n}`;
		const loc = await c.from("locations").insert({ tenant_id: own.tenantId, name: locationName }).select("id").single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Arrears bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Arrears room ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: renterName, phone: "081200000006" })
			.select("id")
			.single();
		if (renter.error) throw renter.error;

		// The stay starts in the period being billed, so this bill is the only one and
		// its due date is inside the past month.
		const checkIn = await c.rpc("check_in_contract", {
			p_renter_id: renter.data.id,
			p_room_id: room.data.id,
			p_start_date: `${period}-01`,
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		if (checkIn.error) throw checkIn.error;
		contractId = checkIn.data as string;

		const billed = await c.rpc("generate_bills_for_tenant", { p_period: period });
		if (billed.error) throw billed.error;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function summary(args: { renter?: string; location?: string } = {}) {
		const { data, error } = await c.rpc("arrears_summary", {
			p_renter: args.renter ?? null,
			p_location: args.location ?? null,
			p_building: null,
			p_room: null,
		});
		if (error) throw error;
		const row = (data ?? [])[0];
		return { billCount: Number(row?.bill_count ?? -1), totalBalance: Number(row?.total_balance ?? -1) };
	}

	it("counts the past-due bill and its outstanding balance", async () => {
		expect(await summary({ renter: renterName })).toEqual({ billCount: 1, totalBalance: RENT });
		// The same row through the location filter: the aggregate is the view's, so the
		// dimensions agree.
		expect(await summary({ location: locationName })).toEqual({ billCount: 1, totalBalance: RENT });
	});

	it("ignores another renter and another location", async () => {
		expect(await summary({ renter: `Nobody ${corr()}` })).toEqual({ billCount: 0, totalBalance: 0 });
		expect(await summary({ location: `Nowhere ${corr()}` })).toEqual({ billCount: 0, totalBalance: 0 });
	});

	it("drops the bill once it is paid", async () => {
		const { data: bill, error: billErr } = await c.from("bills").select("id").eq("period", period).single();
		if (billErr) throw billErr;

		const paid = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: RENT,
			p_method: "cash",
			p_date: isoDate(),
			p_notes: null,
			p_bill_id: bill.id,
		});
		expect(paid.error?.message ?? null, `record_payment: ${paid.error?.message}`).toBeNull();

		expect(await summary({ renter: renterName })).toEqual({ billCount: 0, totalBalance: 0 });
	});
});
