// Rooms.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import type { RoomInsert, RoomUpdate } from "$lib/data/schema";

const ROOM_SORTS: Record<string, ListSortColumn> = {
	location: { column: "location_name" },
	building: { column: "building_name" },
	name: { column: "name" },
	rent: { column: "monthly_rent" },
	status: { column: "status" },
	type: { column: "type" },
	capacity: { column: "capacity" },
};

export const listRoomsPage = (args: PageArgs & { name?: string; location?: string; buildingId?: string } = {}) =>
	paged(
		"v_rooms_list",
		{
			...args,
			filters: [
				...optionalFilter("name", "ilike", args.name),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_id", "eq", args.buildingId),
			],
		},
		ROOM_SORTS,
		[
			{ key: "location", dir: "asc" },
			{ key: "building", dir: "asc" },
			{ key: "name", dir: "asc" },
		],
	);

// Flat room/building/location options for the filter menus (bounded per tenant).
export const listPlacementOptions = () =>
	supabase.from("v_rooms_list").select("id, name, building_id, building_name, location_name").order("name");

export const listBuildingsWithLocations = () =>
	supabase.from("buildings").select("id, name, locations!inner(name)").order("name");

// Runs pre-check conflicts inside the target building; the unique constraints
// still have the final word (a name may exist in another building).
export const listRoomNamesInBuilding = (buildingId: string, names: string[]) =>
	supabase.from("rooms").select("name").eq("building_id", buildingId).in("name", names);

export const createRoom = (payload: RoomInsert) => supabase.from("rooms").insert(payload);
export const updateRoom = (id: string, payload: RoomUpdate) => supabase.from("rooms").update(payload).eq("id", id);
export const removeRoom = (id: string) => supabase.from("rooms").delete().eq("id", id);
