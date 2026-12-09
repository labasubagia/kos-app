// Dashboard reads: the live room state and the contracts/bills behind the
// occupancy, arrears and contract counters.
import { supabase } from "$lib/supabase";

export const listRooms = () => supabase.from("rooms").select("id, name, status, buildings(name, locations(name))");

// Unpaid/partial bills up to `upToPeriod` (YYYY-MM) with the due stage computed
// in Postgres; omit the period for all of them.
export const listOpenBills = (upToPeriod?: string) => {
	const base = supabase
		.from("v_bills_list")
		.select(
			"id, contract_id, period, due_date, amount, paid, balance, status, due_stage, renter_name, room_name, building_name, location_name",
		)
		.neq("status", "paid");
	return upToPeriod ? base.lte("period", upToPeriod) : base;
};

// Every contract with its stay window, so occupancy/contracts can be evaluated
// for a past or future month instead of only the live state.
export const listContractsForOverview = () =>
	supabase
		.from("contracts")
		.select("id, room_id, start_date, end_date, checked_out_on, deposit, active, rooms(name), renters(name)");
