// Bills: the paged list, the capped arrears table, generation and the open
// balances the payment dialog reads.
import { supabase } from "$lib/supabase";
import { blankToNull, optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { searchFilter } from "$lib/list-query";
import type { ContractBill } from "$lib/logic/payments";

const BILL_SORTS: Record<string, ListSortColumn> = {
	period: { column: "period" },
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	amount: { column: "amount" },
	paid: { column: "paid" },
	balance: { column: "balance" },
	status: { column: "status" },
	due_date: { column: "due_date" },
	// Not in the menu: upcoming/incoming/arrears ordering.
	due_stage_weight: { column: "due_stage_weight" },
};

export const listBillsPage = (
	args: PageArgs & {
		period?: string;
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		status?: string;
		search?: string;
	} = {},
) =>
	paged(
		"v_bills_list",
		{
			...args,
			filters: [
				...searchFilter(["renter_name", "room_name", "building_name", "location_name"], args.search),
				...optionalFilter("period", "eq", args.period),
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...optionalFilter("status", "eq", args.status),
			],
		},
		BILL_SORTS,
		[
			{ key: "due_date", dir: "asc" },
			{ key: "location", dir: "asc" },
			{ key: "building", dir: "asc" },
			{ key: "room", dir: "asc" },
		],
	);

// Arrears span every period, so the month filter does not apply; the
// renter/location/building/room filters and search do. Paged like every other list, so the
// whole arrears set is reachable instead of a capped first page.
export interface ArrearsArgs {
	renter?: string;
	location?: string;
	building?: string;
	room?: string;
	search?: string;
}

export const listArrearsPage = (args: PageArgs & ArrearsArgs = {}) =>
	paged(
		"v_bills_list",
		{
			...args,
			filters: [
				{ column: "due_stage", op: "eq", value: "arrears" },
				...searchFilter(["renter_name", "room_name", "building_name", "location_name"], args.search),
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
			],
		},
		BILL_SORTS,
		[
			{ key: "due_date", dir: "asc" },
			{ key: "renter", dir: "asc" },
		],
	);

export interface ArrearsSummary {
	bill_count: number;
	total_balance: number;
}

// Exact count and outstanding total behind the arrears table header, aggregated
// in Postgres so the cap above cannot shorten the figures.
export const getArrearsSummary = (args: ArrearsArgs = {}) =>
	supabase
		.rpc("arrears_summary", {
			p_renter: blankToNull(args.renter),
			p_location: blankToNull(args.location),
			p_building: blankToNull(args.building),
			p_room: blankToNull(args.room),
		})
		.maybeSingle<ArrearsSummary>();

// Every period that has bills, newest first, for the payments period filter.
export const listBillPeriodOptions = () =>
	supabase.from("bills").select("period").order("period", { ascending: false });

// The unscoped `generate_bills` RPC is cron/service-role only. UI calls go
// through the tenant-scoped entry points, which derive tenant_id in Postgres.
// p_tenant_id names the active workspace; the RPC still checks membership.
export const generateBills = (input?: { p_period?: string; p_contract_id?: string | null; p_tenant_id?: string }) => {
	const period = input?.p_period ? { p_period: input.p_period } : {};
	if (input?.p_contract_id) {
		return supabase.rpc("generate_bills_for_contract", { ...period, p_contract_id: input.p_contract_id });
	}
	const workspace = input?.p_tenant_id ? { p_tenant_id: input.p_tenant_id } : {};
	return supabase.rpc("generate_bills_for_tenant", { ...period, ...workspace });
};

// Contract ids that already have a bill for the period, so the add-bill dialog
// can say so before the RPC silently does nothing.
export const listBilledContractIds = async (period: string) => {
	const { data, error } = await supabase.from("bills").select("contract_id").eq("period", period);
	if (error) return { data: null, error };
	return { data: (data ?? []).map((row) => row.contract_id as string), error: null };
};

// A bill that holds a payment is not deleted: the RPC refuses it and names the money,
// because `payments.bill_id` cascades and the income would drop with no line (#393).
export const deleteBill = (id: string) => supabase.rpc("delete_bill", { p_bill_id: id });

/** An open bill row as the payment picker needs it: addressable and dated. */
export interface ContractBillRow extends ContractBill {
	id: string;
	due_date: string;
}

// Open bill balances of every active contract, straight from the list view so
// the balance comes from Postgres (amount − payments) and never overstates a
// partially paid bill. No contract details are embedded, so nothing inflates.
// PostgREST caps one response at 1000 rows, so this pages through instead of
// letting a big tenant lose balances (and contracts) silently.
const OPEN_BILLS_PAGE = 1000;

export async function listOpenBillBalances() {
	const rows: (ContractBillRow & { contract_id: string })[] = [];
	for (let from = 0; ; from += OPEN_BILLS_PAGE) {
		const { data, error } = await supabase
			.from("v_bills_list")
			.select("id, contract_id, period, due_date, balance, due_stage")
			.neq("status", "paid")
			.order("id")
			.range(from, from + OPEN_BILLS_PAGE - 1);
		if (error) return { data: null, error };
		rows.push(...((data ?? []) as unknown as (ContractBillRow & { contract_id: string })[]));
		if ((data ?? []).length < OPEN_BILLS_PAGE) return { data: rows, error: null };
	}
}
