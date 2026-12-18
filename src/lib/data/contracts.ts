// Contracts: the paged list, the check-in/out lifecycle RPCs and the option
// lists their dialogs need.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { searchFilter } from "$lib/list-query";

const CONTRACT_SORTS: Record<string, ListSortColumn> = {
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	start: { column: "start_date" },
	end: { column: "end_date", nullsFirst: true },
	rent: { column: "monthly_rent" },
};

export const listContractsPage = (
	args: PageArgs & {
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		/** Keep contracts whose stay window overlaps from..to (YYYY-MM-DD). */
		from?: string;
		to?: string;
		search?: string;
	} = {},
) =>
	paged(
		"v_contracts_list",
		{
			...args,
			filters: [
				...searchFilter(["renter_name", "room_name", "building_name", "location_name"], args.search),
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...(args.from
					? [{ column: "end_date", op: "or" as const, value: `end_date.gte.${args.from},end_date.is.null` }]
					: []),
				...optionalFilter("start_date", "lte", args.to),
			],
		},
		CONTRACT_SORTS,
		[
			{ key: "start", dir: "desc" },
			{ key: "renter", dir: "asc" },
		],
	);

// Active contracts with the flat names and rent the bill/payment dialogs show
// in their info card. Reads the list view so no nested embeds are needed.
// `renter_id` is the picker's identity: two renters can share a name (#229).
export const listActiveContractDetails = () =>
	supabase
		.from("v_contracts_list")
		.select(
			"id, room_id, renter_id, renter_name, room_name, building_name, location_name, monthly_rent, deposit, due_day, start_date, end_date",
		)
		.eq("active", true)
		.order("renter_name");

// The same details for a named set of contracts, whatever their state. The payment
// picker needs the closed ones that still owe money (#388).
export const listContractDetailsByIds = async (ids: string[]) => {
	if (ids.length === 0) return { data: [], error: null };
	return supabase
		.from("v_contracts_list")
		.select(
			"id, room_id, renter_id, renter_name, room_name, building_name, location_name, monthly_rent, deposit, due_day, start_date, end_date",
		)
		.in("id", ids)
		.order("renter_name");
};

// Rooms the check-in can take: no active stay holds them and nobody put them out of
// service. The state is derived by the view, so it cannot disagree with the contracts
// (#396).
export const listAvailableRooms = () =>
	supabase
		.from("v_rooms_list")
		.select("id, name, status, monthly_rent, building_id, building_name, location_name")
		.eq("status", "available")
		.order("name");

// `p_due_day` is gone from the RPC (contracts.due_day is derived from
// start_date), so it is not part of the payload.
export const checkInContract = (input: {
	p_renter_id: string;
	p_room_id: string;
	p_start_date: string;
	p_end_date?: string | null;
	p_monthly_rent: number;
	p_deposit: number;
	/** null inherits the workspace default. */
	p_grace_days: number | null;
	p_late_fee_per_period: number | null;
}) => supabase.rpc("check_in_contract", input);

/** Create the renter and the contract in one transaction (issue #177). */
export const checkInContractWithRenter = (input: {
	p_renter_name: string;
	p_renter_phone: string;
	p_room_id: string;
	p_start_date: string;
	p_end_date?: string | null;
	p_monthly_rent: number;
	p_deposit: number;
	/** null inherits the workspace default. */
	p_grace_days: number | null;
	p_late_fee_per_period: number | null;
	p_renter_email?: string | null;
	p_renter_nik?: string | null;
}) => supabase.rpc("check_in_contract_with_renter", input);

/** Move a stay's end date earlier or later, or pass null to make the stay indefinite
 * (#405, #409). The due date does not change: every bill still falls due on the check-in
 * day. A shorter stay drops the bills after it unless one already holds a payment. */
export const setContractEndDate = (input: { p_contract_id: string; p_new_end: string | null }) =>
	supabase.rpc("set_contract_end_date", input);

/** Move a stay's check-in day, and its bill periods and due dates with it (#403). The
 * end date stays as it is. Refuses a day past a bill that holds a payment. */
export const shiftContract = (input: { p_contract_id: string; p_new_start: string }) =>
	supabase.rpc("shift_contract", input);

/** Remove a booking that has not started (#392). Refuses when the stay started or a
 * bill holds a payment. */
export const cancelBooking = (p_contract_id: string) => supabase.rpc("cancel_booking", { p_contract_id });

export const checkOutContract = (input: {
	p_contract_id: string;
	p_deductions: number;
	/** The day the stay really ended. Null lets the RPC apply its own rule (#390). */
	p_leaving_day?: string | null;
	/** Why money was withheld. It lands in the money log line (#393). */
	p_note?: string | null;
}) => supabase.rpc("check_out_contract", input);
