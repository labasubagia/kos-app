// Payments: the paged list, recording a payment and the dialog's contract+bills
// read.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { periodRange } from "$lib/logic/bills";
import type { ContractBill } from "$lib/logic/payments";
import type { PaymentMethod } from "$lib/data/schema";
import { listActiveContractDetails } from "$lib/data/contracts";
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
	} = {},
) => {
	const monthRange = args.month ? periodRange(args.month) : null;
	return paged(
		"v_payments_list",
		{
			...args,
			filters: [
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
		[{ key: "date", dir: "desc" }],
	);
};

// Active contracts with their flat names, rent and open bills, for the bill and
// payment dialogs. The caller turns the bills into arrears/current with
// `contractOutstanding()`, so an amount is never read outside this shape.
export async function listContractsWithOpenBills() {
	const [contracts, bills] = await Promise.all([listActiveContractDetails(), listOpenBillBalances()]);
	const error = contracts.error ?? bills.error;
	if (error) return { data: null, error };

	const byContract = new Map<string, ContractBill[]>();
	for (const bill of bills.data ?? []) {
		const rows = byContract.get(bill.contract_id) ?? [];
		rows.push(bill);
		byContract.set(bill.contract_id, rows);
	}

	const data = (contracts.data ?? []).map((contract) => ({
		...contract,
		bills: byContract.get(contract.id) ?? [],
	}));
	return { data, error: null };
}

export const recordPayment = (input: {
	p_contract_id: string;
	p_amount: number;
	p_method: PaymentMethod;
	p_date?: string;
	p_notes?: string | null;
	/** Omit (or null) to apply FIFO; a bill id pays that period only. */
	p_bill_id?: string | null;
}) => supabase.rpc("record_payment", input);

// The newest payment of `amount` booked against one bill. `record_payment`
// returns void, and an oldest-first run can touch several bills, so a receipt can
// only be identified exactly when the payment was pinned to a single bill (#180).
// The amount narrows it further: equal dates alone would not tell two payments
// on the same bill apart.
export const latestPaymentForBill = (billId: string, amount: number) =>
	supabase
		.from("v_payments_list")
		.select("id, date, amount, method, notes, bill_period, renter_name, room_name, building_name, location_name")
		.eq("bill_id", billId)
		.eq("amount", amount)
		.order("date", { ascending: false })
		.limit(1)
		.maybeSingle();
