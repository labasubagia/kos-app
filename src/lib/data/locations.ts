// Locations and the buildings inside them.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import type { BuildingInsert, BuildingUpdate, LocationInsert, LocationUpdate } from "$lib/data/schema";

const LOCATION_SORTS: Record<string, ListSortColumn> = {
	name: { column: "name" },
	buildings: { column: "building_count" },
	// The occupied/total ratio the page shows, computed in the view.
	occupancy: { column: "occupancy_rate" },
};

const BUILDING_SORTS: Record<string, ListSortColumn> = {
	location: { column: "location_name" },
	name: { column: "name" },
	rooms: { column: "room_count" },
	occupancy: { column: "occupancy_rate" },
};

// ---- locations ----
export const listLocationsPage = (args: PageArgs & { name?: string } = {}) =>
	paged("v_locations_list", { ...args, filters: [...optionalFilter("name", "ilike", args.name)] }, LOCATION_SORTS, [
		{ key: "name", dir: "asc" },
	]);

export const createLocation = (payload: LocationInsert) => supabase.from("locations").insert(payload);
export const updateLocation = (id: string, payload: LocationUpdate) =>
	supabase.from("locations").update(payload).eq("id", id);
export const removeLocation = (id: string) => supabase.from("locations").delete().eq("id", id);

// ---- buildings ----
export const listBuildingsPage = (args: PageArgs & { name?: string; locationId?: string } = {}) =>
	paged(
		"v_buildings_list",
		{
			...args,
			filters: [...optionalFilter("name", "ilike", args.name), ...optionalFilter("location_id", "eq", args.locationId)],
		},
		BUILDING_SORTS,
		[
			{ key: "location", dir: "asc" },
			{ key: "name", dir: "asc" },
		],
	);

export const listLocationOptions = () => supabase.from("locations").select("id, name").order("name");

export const listBuildingOptions = () =>
	supabase.from("buildings").select("id, name, locations!inner(name)").order("name");

export const createBuilding = (payload: BuildingInsert) => supabase.from("buildings").insert(payload);
export const updateBuilding = (id: string, payload: BuildingUpdate) =>
	supabase.from("buildings").update(payload).eq("id", id);
export const removeBuilding = (id: string) => supabase.from("buildings").delete().eq("id", id);
