// Occupancy timeline (issue #246): every room with the contracts the timeline
// renders. Reads the flat `v_rooms_list` and `v_contracts_list` views so no
// nested embeds are needed; RLS scopes both queries to the caller's tenant.
import { supabase } from "$lib/supabase";
import type { TimelineBill, TimelineContract, TimelineRoom } from "$lib/logic/timeline";

export async function listTimelineRooms(): Promise<TimelineRoom[]> {
	const [roomsResult, contractsResult] = await Promise.all([
		supabase.from("v_rooms_list").select("id, name, building_name, location_name").order("name"),
		supabase
			.from("v_contracts_list")
			.select("id, renter_name, room_id, start_date, end_date, active, monthly_rent")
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
 * The bills the hover cards need: every open (unpaid/partial) bill — the
 * arrears — plus whatever exists for the running period, paid or not. Older
 * paid bills are irrelevant to the timeline and stay out of the payload.
 */
export async function listTimelineBills(currentPeriod: string): Promise<TimelineBill[]> {
	const { data, error } = await supabase
		.from("v_bills_list")
		.select("contract_id, period, amount, balance, status")
		.or(`status.neq.paid,period.eq.${currentPeriod}`)
		.order("period");
	if (error) throw error;
	return (data ?? []).map((row) => ({
		contract_id: row.contract_id,
		period: row.period,
		amount: Number(row.amount),
		balance: Number(row.balance),
		status: row.status as TimelineBill["status"],
	}));
}
