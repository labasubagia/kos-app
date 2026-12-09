// Occupancy counts on the Locations and Buildings lists.
//
// Both pages show "how full is this location / building". The counts come from
// the list views (`v_locations_list`, `v_buildings_list`), so a wrong join would
// show a wrong percentage without any page error. The suite creates its own
// location → building → three rooms, because the other integration suites add
// and remove hierarchy rows on the shared tenant while this runs.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

describe.skipIf(!hasCreds)("occupancy counts in the list views", () => {
	let c: SupabaseClient;
	let tenantId: string;
	let locationId: string;
	let buildingId: string;
	const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;

	beforeAll(async () => {
		c = await dbClient();
		const { data: member, error } = await c.from("memberships").select("tenant_id").limit(1).single();
		expect(error).toBeNull();
		tenantId = member!.tenant_id as string;

		const location = await c
			.from("locations")
			.insert({ tenant_id: tenantId, name: `OccLoc_${suffix}` })
			.select("id")
			.single();
		expect(location.error).toBeNull();
		locationId = location.data!.id as string;

		const building = await c
			.from("buildings")
			.insert({ tenant_id: tenantId, location_id: locationId, name: `OccBld_${suffix}` })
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
					name: `OccA_${suffix}`,
					monthly_rent: 500_000,
					status: "available",
				},
				{
					tenant_id: tenantId,
					building_id: buildingId,
					name: `OccB_${suffix}`,
					monthly_rent: 500_000,
					status: "available",
				},
				{
					tenant_id: tenantId,
					building_id: buildingId,
					name: `OccC_${suffix}`,
					monthly_rent: 500_000,
					status: "maintenance",
				},
			])
			.select("id, name");
		expect(rooms.error).toBeNull();

		// A room is occupied because a stay runs in it, not because a column says so
		// (#396). The first room gets a contract that started last month.
		const renter = await c
			.from("renters")
			.insert({ tenant_id: tenantId, name: `OccRenter_${suffix}`, phone: "081200000031" })
			.select("id")
			.single();
		expect(renter.error).toBeNull();
		const occupiedRoom = (rooms.data ?? []).find((r) => (r.name as string).startsWith("OccA"))!;
		const start = new Date();
		start.setUTCDate(1);
		start.setUTCMonth(start.getUTCMonth() - 1);
		const contract = await c.from("contracts").insert({
			tenant_id: tenantId,
			renter_id: renter.data!.id,
			room_id: occupiedRoom.id,
			start_date: start.toISOString().slice(0, 10),
			monthly_rent: 500_000,
		});
		expect(contract.error).toBeNull();
	}, 30_000);

	afterAll(async () => {
		if (!c || !locationId) return;
		// Rooms restrict their building, so they go first; deleting the location
		// then removes the building with it.
		await c.from("rooms").delete().eq("building_id", buildingId);
		await c.from("locations").delete().eq("id", locationId);
	});

	it("counts buildings, rooms and occupied rooms per location", async () => {
		const { data, error } = await c
			.from("v_locations_list")
			.select("id, building_count, room_count, occupied_room_count")
			.eq("id", locationId)
			.single();
		expect(error).toBeNull();
		expect(data).toEqual({
			id: locationId,
			building_count: 1,
			room_count: 3,
			occupied_room_count: 1,
		});
	});

	it("counts rooms and occupied rooms per building", async () => {
		const { data, error } = await c
			.from("v_buildings_list")
			.select("id, room_count, occupied_room_count")
			.eq("id", buildingId)
			.single();
		expect(error).toBeNull();
		expect(data).toEqual({ id: buildingId, room_count: 3, occupied_room_count: 1 });
	});
});
