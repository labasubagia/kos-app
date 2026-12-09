// `check_in_contract_with_renter`: the dialog's one-call path (create the renter,
// then check in), which no integration test covered — `e2e/contracts.spec.ts` walks
// it through the browser and the other suites seed renters first.
//
// The point of these cases is that the two writes must be one: a refused check-in
// cannot leave a renter behind that nobody can explain.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { isoDate } from "../support/dates";

const corr = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const RENT = 500_000;

describe.skipIf(!hasOwnTenantCreds())("check_in_contract_with_renter", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("check-in-with-renter");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function seedRoom(): Promise<string> {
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
		return room.data.id as string;
	}

	/** The call the check-in dialog makes when the renter is new. */
	function checkInWithRenter(roomId: string, name: string, phone: string) {
		return c.rpc("check_in_contract_with_renter", {
			p_room_id: roomId,
			p_renter_name: name,
			p_renter_phone: phone,
			p_renter_email: "",
			p_renter_nik: "",
			p_start_date: isoDate(),
			p_end_date: null,
			p_monthly_rent: RENT,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
	}

	async function rentersNamed(name: string) {
		const { data, error } = await c.from("renters").select("id, name, phone, email, nik").eq("name", name);
		if (error) throw error;
		return data ?? [];
	}

	it("creates the renter and the contract in one call, trimming the fields", async () => {
		const roomId = await seedRoom();
		const name = `Budi ${corr()}`;

		const { data: contract, error } = await checkInWithRenter(roomId, `  ${name}  `, " 081200000002 ");
		expect(error).toBeNull();
		expect(typeof contract).toBe("string");

		// The renter exists once, trimmed, with the blank optional fields stored as NULL
		// rather than as empty strings the lists would have to special-case.
		const renters = await rentersNamed(name);
		expect(renters).toHaveLength(1);
		expect(renters[0].phone).toBe("081200000002");
		expect(renters[0].email).toBeNull();
		expect(renters[0].nik).toBeNull();

		const { data: row } = await c
			.from("contracts")
			.select("renter_id, room_id, monthly_rent, active")
			.eq("id", contract as string)
			.single();
		expect(row?.renter_id).toBe(renters[0].id);
		expect(row?.room_id).toBe(roomId);
		expect(Number(row?.monthly_rent)).toBe(RENT);
		expect(row?.active).toBe(true);

		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status).toBe("occupied");
	});

	it("refuses a blank name or phone before writing anything", async () => {
		const roomId = await seedRoom();

		const noName = await checkInWithRenter(roomId, "   ", "081200000003");
		expect(noName.error?.message).toMatch(/renter name required/);

		const noPhone = await checkInWithRenter(roomId, `No phone ${corr()}`, "  ");
		expect(noPhone.error?.message).toMatch(/renter phone required/);

		const { data: room } = await c.from("v_rooms_list").select("status").eq("id", roomId).single();
		expect(room?.status, "a refused check-in leaves the room free").toBe("available");
	});

	it("writes no renter when the check-in itself is refused", async () => {
		const roomId = await seedRoom();
		const first = await checkInWithRenter(roomId, `First ${corr()}`, "081200000004");
		expect(first.error).toBeNull();

		// Same room, second renter: `check_in_contract` refuses, and the renter inserted
		// by the wrapper must go with it — one transaction, or a phantom renter remains.
		const secondName = `Second ${corr()}`;
		const second = await checkInWithRenter(roomId, secondName, "081200000005");
		expect(second.error?.message).toMatch(/a stay already holds this room/);
		expect(await rentersNamed(secondName), "the refused call left no renter behind").toEqual([]);
	});
});
