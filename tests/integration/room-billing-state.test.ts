// The billing state that the Rooms page row actions read (#433).
//
// `v_rooms_list` carries the active contract of a room and two flags: whether the
// current business month is billed, and whether any contract of the room still
// holds an open bill. The page hides or shows the row actions from these flags, so
// a wrong join or a wrong period would offer the wrong action without an error on
// the page.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

describe.skipIf(!hasCreds)("room billing state in v_rooms_list", () => {
	let c: SupabaseClient;
	let tenantId: string;
	let locationId: string;
	let buildingId: string;
	let roomId: string;
	let renterId: string;
	let contractId: string;
	let closedRoomId: string;
	let closedContractId: string;
	let period: string;
	let today: string;
	const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

	beforeAll(async () => {
		c = await dbClient();
		const { data: member, error: memberError } = await c.from("memberships").select("tenant_id").limit(1).single();
		expect(memberError).toBeNull();
		tenantId = member!.tenant_id as string;

		const { data: todayRaw, error: todayError } = await c.rpc("business_today");
		expect(todayError).toBeNull();
		today = String(todayRaw);
		period = today.slice(0, 7);

		const location = await c
			.from("locations")
			.insert({ tenant_id: tenantId, name: `RoomBillLoc_${suffix}` })
			.select("id")
			.single();
		expect(location.error).toBeNull();
		locationId = location.data!.id as string;

		const building = await c
			.from("buildings")
			.insert({ tenant_id: tenantId, location_id: locationId, name: `RoomBillBld_${suffix}` })
			.select("id")
			.single();
		expect(building.error).toBeNull();
		buildingId = building.data!.id as string;

		const rooms = await c
			.from("rooms")
			.insert([
				{
					tenant_id: tenantId,
					building_id: buildingId,
					name: `RoomBillA_${suffix}`,
					monthly_rent: 500_000,
					status: "available",
				},
				{
					tenant_id: tenantId,
					building_id: buildingId,
					name: `RoomBillB_${suffix}`,
					monthly_rent: 500_000,
					status: "available",
				},
			])
			.select("id, name");
		expect(rooms.error).toBeNull();
		roomId = (rooms.data ?? []).find((r) => (r.name as string).startsWith("RoomBillA"))!.id as string;
		closedRoomId = (rooms.data ?? []).find((r) => (r.name as string).startsWith("RoomBillB"))!.id as string;

		const renter = await c
			.from("renters")
			.insert({ tenant_id: tenantId, name: `RoomBillRenter_${suffix}`, phone: "081200000041" })
			.select("id")
			.single();
		expect(renter.error).toBeNull();
		renterId = renter.data!.id as string;

		const active = await c
			.from("contracts")
			.insert({
				tenant_id: tenantId,
				renter_id: renterId,
				room_id: roomId,
				start_date: today,
				monthly_rent: 500_000,
			})
			.select("id")
			.single();
		expect(active.error).toBeNull();
		contractId = active.data!.id as string;

		const closed = await c
			.from("contracts")
			.insert({
				tenant_id: tenantId,
				renter_id: renterId,
				room_id: closedRoomId,
				start_date: today,
				checked_out_on: today,
				active: false,
				monthly_rent: 500_000,
			})
			.select("id")
			.single();
		expect(closed.error).toBeNull();
		closedContractId = closed.data!.id as string;

		// A closed contract still owes the bill for its last month (#388).
		const closedBill = await c.from("bills").insert({
			tenant_id: tenantId,
			contract_id: closedContractId,
			period,
			amount: 300_000,
			due_date: today,
		});
		expect(closedBill.error).toBeNull();
	}, 30_000);

	afterAll(async () => {
		if (!c || !locationId) return;
		await c.from("bills").delete().in("contract_id", [contractId, closedContractId]);
		await c.from("contracts").delete().in("id", [contractId, closedContractId]);
		await c.from("renters").delete().eq("id", renterId);
		await c.from("rooms").delete().eq("building_id", buildingId);
		await c.from("locations").delete().eq("id", locationId);
	});

	async function readRoom(id: string) {
		const { data, error } = await c
			.from("v_rooms_list")
			.select("status, contract_id, renter_id, renter_name, has_current_bill, has_open_bill")
			.eq("id", id)
			.single();
		expect(error).toBeNull();
		return data!;
	}

	it("names the active contract and renter of an occupied room", async () => {
		const row = await readRoom(roomId);
		expect(row.status).toBe("occupied");
		expect(row.contract_id).toBe(contractId);
		expect(row.renter_id).toBe(renterId);
		expect(row.renter_name).toBe(`RoomBillRenter_${suffix}`);
		expect(row.has_current_bill).toBe(false);
		expect(row.has_open_bill).toBe(false);
	});

	it("sets has_current_bill and has_open_bill when the current bill exists", async () => {
		const { error: billError } = await c.rpc("generate_bills_for_contract", {
			p_period: period,
			p_contract_id: contractId,
		});
		expect(billError).toBeNull();

		const row = await readRoom(roomId);
		expect(row.has_current_bill).toBe(true);
		expect(row.has_open_bill).toBe(true);
	});

	it("clears has_open_bill when the bill is paid, and keeps has_current_bill", async () => {
		const { data: bill, error: billError } = await c
			.from("bills")
			.select("id, amount")
			.eq("contract_id", contractId)
			.eq("period", period)
			.single();
		expect(billError).toBeNull();

		const { error: payError } = await c.rpc("record_payment", {
			p_contract_id: contractId,
			p_amount: Number(bill!.amount),
			p_method: "cash",
			p_bill_id: bill!.id,
		});
		expect(payError).toBeNull();

		const row = await readRoom(roomId);
		expect(row.has_current_bill).toBe(true);
		expect(row.has_open_bill).toBe(false);
	});

	it("keeps a closed contract payable from its room through has_open_bill", async () => {
		const row = await readRoom(closedRoomId);
		expect(row.status).toBe("available");
		expect(row.contract_id).toBeNull();
		expect(row.renter_name).toBeNull();
		expect(row.has_current_bill).toBe(false);
		expect(row.has_open_bill).toBe(true);
	});
});
