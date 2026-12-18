// Payments: the paged list, recording a payment and the dialog's contract+bills
// read.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { searchFilter } from "$lib/list-query";
import { periodRange } from "$lib/logic/bills";
import { closedContractIds, type ContractBill } from "$lib/logic/payments";
import type { PaymentMethod } from "$lib/data/schema";
import { listActiveContractDetails, listContractDetailsByIds } from "$lib/data/contracts";
import { listOpenBillBalances } from "$lib/data/bills";

const PAYMENT_SORTS: Record<string, ListSortColumn> = {
	date: { column: "date" },
	renter: { column: "renter_name" },
	location: { column: "location_name" },
	building: { column: "building_name" },
	room: { column: "room_name" },
	period: { column: "bill_period" },
	method: { column: "method" },
	amount: { column: "amount" },
};

// `month` (YYYY-MM) limits rows to that month's payment dates; omit it for all.
export const listPaymentsPage = (
	args: PageArgs & {
		month?: string;
		renter?: string;
		location?: string;
		building?: string;
		room?: string;
		period?: string;
		method?: string;
		search?: string;
	} = {},
) => {
	const monthRange = args.month ? periodRange(args.month) : null;
	return paged(
		"v_payments_list",
		{
			...args,
			filters: [
				...searchFilter(
					["renter_name", "room_name", "building_name", "location_name", "notes", "bill_period"],
					args.search,
				),
				...optionalFilter("renter_name", "eq", args.renter),
				...optionalFilter("location_name", "eq", args.location),
				...optionalFilter("building_name", "eq", args.building),
				...optionalFilter("room_name", "eq", args.room),
				...optionalFilter("bill_period", "eq", args.period),
				...optionalFilter("method", "eq", args.method),
				...optionalFilter("date", "gte", monthRange?.start),
				...optionalFilter("date", "lt", monthRange?.endExclusive),
			],
		},
		PAYMENT_SORTS,
		[
			{ key: "date", dir: "desc" },
			{ key: "location", dir: "asc" },
			{ key: "building", dir: "asc" },
			{ key: "room", dir: "asc" },
		],
	);
};

// Active contracts with their flat names, rent and open bills, for the bill and
// payment dialogs. The caller turns the bills into arrears/current with
// `contractOutstanding()`, so an amount is never read outside this shape.
//
// A closed contract keeps its open bills (#388), so it is added to the list while it
// owes money: the owner has to be able to collect that debt.
export async function listContractsWithOpenBills() {
	const [active, bills] = await Promise.all([listActiveContractDetails(), listOpenBillBalances()]);
	const error = active.error ?? bills.error;
	if (error) return { data: null, error };

	const closedIds = closedContractIds(
		(active.data ?? []).map((contract) => contract.id),
		(bills.data ?? []).map((bill) => bill.contract_id),
	);
	const closed = await listContractDetailsByIds(closedIds);
	if (closed.error) return { data: null, error: closed.error };

	const byContract = new Map<string, ContractBill[]>();
	for (const bill of bills.data ?? []) {
		const rows = byContract.get(bill.contract_id) ?? [];
		rows.push(bill);
		byContract.set(bill.contract_id, rows);
	}

	const data = [...(active.data ?? []), ...(closed.data ?? [])].map((contract) => ({
		...contract,
		bills: byContract.get(contract.id) ?? [],
	}));
	return { data, error: null };
}

// The payable contracts of one room, for the Rooms page payment dialog (#433).
// A room can hold the active contract and a closed contract that still owes
// money, so the result is a list and not one row.
export async function listRoomPayableContracts(roomId: string) {
	const { data, error } = await listContractsWithOpenBills();
	if (error) return { data: null, error };
	return { data: (data ?? []).filter((row) => row.room_id === roomId), error: null };
}

export const recordPayment = (input: {
	p_contract_id: string;
	p_amount: number;
	p_method: PaymentMethod;
	p_date?: string;
	p_notes?: string | null;
	/** Omit (or null) to apply FIFO; a bill id pays that period only. */
	p_bill_id?: string | null;
}) => supabase.rpc("record_payment", input).returns<string[]>();

// The rows a `record_payment` run wrote, looked up by the ids it returned (oldest
// bill first). One row for a pinned bill, several for FIFO, so the result can offer
// a receipt per row instead of guessing with bill + amount (#191).
export const listPaymentsByIds = (ids: string[]) =>
	supabase
		.from("v_payments_list")
		.select("id, date, amount, method, notes, bill_period, renter_name, room_name, building_name, location_name")
		.in("id", ids);
