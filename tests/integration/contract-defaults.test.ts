// Workspace contract defaults (issue #179).
//
// The check-in RPC receives nullable grace/late-fee arguments: null inherits the
// tenant row, an explicit number (including 0) overrides it. The rule lives in
// Postgres, so this file checks the two paths against a live stack.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, insertOne, ownTenantClient, type OwnTenant } from "../support/own-tenant";

const SKIP = !hasOwnTenantCreds();
const START = "2026-01-05";

describe.skipIf(SKIP)("workspace contract defaults", () => {
	let own: OwnTenant;
	let c: SupabaseClient;
	let locationId: string;
	let buildingId: string;

	async function freeRoom(name: string): Promise<{ roomId: string; renterId: string }> {
		const roomId = await insertOne(c, "rooms", {
			tenant_id: own.tenantId,
			building_id: buildingId,
			name,
			capacity: 1,
			monthly_rent: 500000,
		});
		const renterId = await insertOne(c, "renters", {
			tenant_id: own.tenantId,
			name: `${name} renter`,
			phone: "081200000999",
		});
		return { roomId, renterId };
	}

	async function checkIn(roomId: string, renterId: string, policy: { grace: number | null; lateFee: number | null }) {
		const { data, error } = await c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: START,
			p_end_date: null,
			p_monthly_rent: 500000,
			p_deposit: 0,
			p_grace_days: policy.grace,
			p_late_fee_per_period: policy.lateFee,
		});
		expect(error).toBeNull();
		return data as string;
	}

	beforeAll(async () => {
		own = await ownTenantClient("contract-defaults");
		c = own.client;
		const { error } = await c
			.from("tenants")
			.update({ grace_days: 4, late_fee_per_period: 25000 })
			.eq("id", own.tenantId);
		expect(error).toBeNull();

		locationId = await insertOne(c, "locations", { tenant_id: own.tenantId, name: "Defaults location" });
		buildingId = await insertOne(c, "buildings", {
			tenant_id: own.tenantId,
			location_id: locationId,
			name: "Defaults building",
		});
	}, 30_000);

	afterAll(async () => {
		await own?.dispose();
	});

	it("inherits the workspace defaults when policy arguments are null", async () => {
		const { roomId, renterId } = await freeRoom("Inherited room");
		const contractId = await checkIn(roomId, renterId, { grace: null, lateFee: null });

		const { data, error } = await c
			.from("contracts")
			.select("grace_days, late_fee_per_period")
			.eq("id", contractId)
			.single();
		expect(error).toBeNull();
		expect(data?.grace_days).toBe(4);
		expect(Number(data?.late_fee_per_period)).toBe(25000);
	}, 30_000);

	it("keeps an explicit override, including zero", async () => {
		const { roomId, renterId } = await freeRoom("Overridden room");
		const contractId = await checkIn(roomId, renterId, { grace: 0, lateFee: 0 });

		const { data, error } = await c
			.from("contracts")
			.select("grace_days, late_fee_per_period")
			.eq("id", contractId)
			.single();
		expect(error).toBeNull();
		expect(data?.grace_days).toBe(0);
		expect(Number(data?.late_fee_per_period)).toBe(0);
	}, 30_000);
});
