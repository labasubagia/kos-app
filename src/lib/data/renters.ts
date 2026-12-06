// Renters, their paged list and the detail dialog read.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import type { RenterInsert, RenterUpdate } from "$lib/data/schema";
import type { RenterBill } from "$lib/logic/renters";

const RENTER_SORTS: Record<string, ListSortColumn> = {
	name: { column: "name" },
	phone: { column: "phone" },
	email: { column: "email", nullsFirst: true },
	nik: { column: "nik", nullsFirst: true },
	// Past-due balance, aggregated in v_renters_list.
	arrears: { column: "arrears_total" },
};

// Reads the flat view so the arrears balance, sort and filter are Postgres's
// (docs/03-data-model.md → v_renters_list). `arrears` filters on "arrears" or
// "clear"; an empty value means every renter.
export const listRentersPage = (
	args: PageArgs & { name?: string; email?: string; nik?: string; notes?: string; arrears?: string } = {},
) =>
	paged(
		"v_renters_list",
		{
			...args,
			filters: [
				...optionalFilter("name", "ilike", args.name),
				...optionalFilter("email", "eq", args.email),
				...optionalFilter("nik", "eq", args.nik),
				...optionalFilter("notes", "ilike", args.notes),
				...optionalFilter("arrears_status", "eq", args.arrears),
			],
		},
		RENTER_SORTS,
		[
			{ key: "arrears", dir: "desc" },
			{ key: "name", dir: "asc" },
		],
	);

/** One bill of a renter, as the detail dialog lists it. */
export type { RenterBill };

/** `renter_detail(p_renter_id)` — one renter, its contract summary and all bills. */
export interface RenterDetail {
	id: string;
	name: string;
	phone: string;
	email: string | null;
	nik: string | null;
	notes: string | null;
	contract_id: string | null;
	room_name: string | null;
	building_name: string | null;
	location_name: string | null;
	monthly_rent: number | null;
	deposit: number | null;
	start_date: string | null;
	end_date: string | null;
	due_day: number | null;
	arrears_total: number;
	arrears_count: number;
	current_total: number;
	/** The server's current business month (YYYY-MM); the current tab groups on it. */
	current_period: string;
	last_due_date: string | null;
	last_payment_date: string | null;
	bills: RenterBill[];
}

// One request per opened detail dialog: the summary and every bill arrive
// together, so a tab switch never waits on the network.
export const getRenterDetail = (renterId: string) =>
	supabase.rpc("renter_detail", { p_renter_id: renterId }).maybeSingle<RenterDetail>();

// Distinct email/NIK values for the renter filter menus (bounded per tenant).
export const listRenterFilterOptions = () => supabase.from("renters").select("name, email, nik").order("name");

export const createRenter = (payload: RenterInsert) => supabase.from("renters").insert(payload).select().single();
export const updateRenter = (id: string, payload: RenterUpdate) =>
	supabase.from("renters").update(payload).eq("id", id).select().single();
export const removeRenter = (id: string) => supabase.from("renters").delete().eq("id", id);

// Flat renter options for the bills/payments filters (bounded per tenant).
export const listRenters = () => supabase.from("renters").select("id, name, phone").order("name");

// Renters who can be checked in: everyone without an active contract (a former
// renter whose contract was closed may move back in).
export const listRentersWithoutActiveContract = async () => {
	const [renters, active] = await Promise.all([
		supabase.from("renters").select("id, name").order("name"),
		supabase.from("contracts").select("renter_id").eq("active", true),
	]);
	if (renters.error) return { data: null, error: renters.error };
	if (active.error) return { data: null, error: active.error };
	const busy = new Set((active.data ?? []).map((row) => row.renter_id as string));
	return { data: (renters.data ?? []).filter((r) => !busy.has(r.id)), error: null };
};
