// A room holds one stay at a time (#412).
//
// `check_in_contract` refused a room only while another contract of it was `active`, so a
// check-in with a past start date entered a room whose earlier stay was already closed and
// the two date ranges overlapped. The timeline then painted two bars on one lane.
//
// The file owns its tenant, so the dates are exact and a second run repeats them. Each
// case holds a closed stay and a second check-in next to it: one that shares days, and two
// that touch it without sharing any.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoPeriod, shiftPeriod } from "../support/dates";

const RENT = 600_000;
const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

// The closed stay runs from the 10th of a month four months back to the 10th of the
// month after it. Both days are far from today's day of the month.
const CLOSED_START = `${shiftPeriod(isoPeriod(), -4)}-10`;
const CLOSED_END = `${shiftPeriod(isoPeriod(), -3)}-10`;

describe.skipIf(!hasOwnTenantCreds())("check_in_contract and the days of an earlier stay", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("check-in-overlap");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function seedRoom(): Promise<string> {
		const n = corr();
		const loc = await c
			.from("locations")
			.insert({ tenant_id: own.tenantId, name: `Overlap loc ${n}` })
			.select("id")
			.single();
		if (loc.error) throw loc.error;
		const bld = await c
			.from("buildings")
			.insert({ tenant_id: own.tenantId, location_id: loc.data.id, name: `Overlap bld ${n}` })
			.select("id")
			.single();
		if (bld.error) throw bld.error;
		const room = await c
			.from("rooms")
			.insert({ tenant_id: own.tenantId, building_id: bld.data.id, name: `Overlap rm ${n}`, monthly_rent: RENT })
			.select("id")
			.single();
		if (room.error) throw room.error;
		return room.data.id as string;
	}

	async function seedRenter(name: string): Promise<string> {
		const renter = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name, phone: `0812${Math.floor(Math.random() * 1e8)}` })
			.select("id")
			.single();
		if (renter.error) throw renter.error;
		return renter.data.id as string;
	}

	/** A stay that already ended: the row is closed and states the day it ended. */
	async function seedClosedStay(roomId: string, opts: { end?: string | null } = {}) {
		const renterId = await seedRenter(`Earlier ${corr()}`);
		const end = opts.end === undefined ? CLOSED_END : opts.end;
		const row = await c
			.from("contracts")
			.insert({
				tenant_id: own.tenantId,
				renter_id: renterId,
				room_id: roomId,
				start_date: CLOSED_START,
				end_date: end,
				monthly_rent: RENT,
				active: false,
				checked_out_on: end,
			})
			.select("id")
			.single();
		if (row.error) throw row.error;
		return { renterId, contractId: row.data.id as string };
	}

	function checkIn(renterId: string, roomId: string, start: string, end: string | null) {
		return c.rpc("check_in_contract", {
			p_renter_id: renterId,
			p_room_id: roomId,
			p_start_date: start,
			p_end_date: end,
			p_monthly_rent: RENT,
		});
	}

	it("refuses a stay that shares days with a closed stay, and names it", async () => {
		const roomId = await seedRoom();
		await seedClosedStay(roomId);
		const renterId = await seedRenter(`Late ${corr()}`);

		const inside = await checkIn(renterId, roomId, `${shiftPeriod(isoPeriod(), -4)}-20`, null);

		expect(inside.error?.message).toMatch(/the stay overlaps the stay of Earlier/);
		expect(inside.error?.message).toContain(CLOSED_START);
		const { data: rows } = await c.from("contracts").select("id").eq("room_id", roomId);
		expect(rows, "a refused check-in writes no contract").toHaveLength(1);
	});

	it("accepts a stay that starts on the day the earlier stay ended", async () => {
		const roomId = await seedRoom();
		await seedClosedStay(roomId);
		const renterId = await seedRenter(`Next ${corr()}`);

		const next = await checkIn(renterId, roomId, CLOSED_END, null);

		expect(next.error).toBeNull();
		expect(next.data).toBeTruthy();
	});

	it("accepts a stay that ends on the day the earlier stay started", async () => {
		const roomId = await seedRoom();
		await seedClosedStay(roomId);
		const renterId = await seedRenter(`Before ${corr()}`);

		const before = await checkIn(renterId, roomId, `${shiftPeriod(isoPeriod(), -5)}-10`, CLOSED_START);

		expect(before.error).toBeNull();
	});

	it("refuses a stay after a closed stay that states no end date", async () => {
		const roomId = await seedRoom();
		await seedClosedStay(roomId, { end: null });
		const renterId = await seedRenter(`Open ${corr()}`);

		const after = await checkIn(
			renterId,
			roomId,
			`${shiftPeriod(isoPeriod(), -2)}-10`,
			`${shiftPeriod(isoPeriod(), -1)}-10`,
		);

		expect(after.error?.message).toMatch(/the stay overlaps the stay of Earlier/);
	});
});
