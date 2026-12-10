// Occupancy timeline (issue #246): every room with the contracts the timeline
// renders. Reads the flat `v_rooms_list` and `v_contracts_list` views so no
// nested embeds are needed; RLS scopes both queries to the caller's tenant.
import { supabase } from "$lib/supabase";
import type { TimelineBill, TimelineContract, TimelineRoom } from "$lib/logic/timeline";

export async function listTimelineRooms(): Promise<TimelineRoom[]> {
	const [roomsResult, contractsResult] = await Promise.all([
		supabase
			.from("v_rooms_list")
			.select("id, name, building_name, location_name")
			.order("location_name")
			.order("building_name")
			.order("name"),
		supabase
			.from("v_contracts_list")
			.select("id, renter_name, room_id, start_date, end_date, checked_out_on, active, monthly_rent")
			.order("start_date"),
	]);
	if (roomsResult.error) throw roomsResult.error;
	if (contractsResult.error) throw contractsResult.error;

	const contractsByRoom = new Map<string, TimelineContract[]>();
	for (const row of contractsResult.data) {
		const list = contractsByRoom.get(row.room_id) ?? [];
		list.push({
			id: row.id,
			renter_name: row.renter_name,
			start_date: row.start_date,
			end_date: row.end_date,
			checked_out_on: row.checked_out_on,
			active: row.active,
			monthly_rent: Number(row.monthly_rent),
		});
		contractsByRoom.set(row.room_id, list);
	}

	return roomsResult.data.map((room) => ({
		id: room.id,
		name: room.name,
		building_name: room.building_name ?? "",
		location_name: room.location_name ?? "",
		contracts: contractsByRoom.get(room.id) ?? [],
	}));
}

/**
 * Every bill of the tenant, for the timeline's billing colors and hover
 * cards: the fill color needs the paid history ("paid through <period>"),
 * not just the open bills. Bounded by months × contracts; RLS scopes it.
 */
export async function listTimelineBills(): Promise<TimelineBill[]> {
	const { data, error } = await supabase
		.from("v_bills_list")
		.select("contract_id, period, amount, balance, status, due_date")
		.order("period");
	if (error) throw error;
	return (data ?? []).map((row) => ({
		contract_id: row.contract_id,
		period: row.period,
		amount: Number(row.amount),
		balance: Number(row.balance),
		status: row.status as TimelineBill["status"],
		due_date: row.due_date,
	}));
}
