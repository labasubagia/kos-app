// Renter detail split — pure business logic, no Supabase I/O.
//
// The renter detail dialog shows the same arrears/current-period distinction the
// bills page and the contract card use (docs/02-business-rules.md): an open bill
// whose due date has arrived is arrears, anything else of the current period is
// current billing.
import type { BillStatus, DueStage } from "$lib/logic/payments";

/** One bill of a renter, as `renter_detail` returns it. */
export interface RenterBill {
	id: string;
	period: string; // YYYY-MM
	due_date: string;
	amount: number;
	paid: number;
	balance: number;
	status: BillStatus;
	/** Computed in Postgres (`bill_stage`), so it is never re-derived here. */
	due_stage: DueStage;
}

export interface RenterBillSplit {
	/** Past-due open bills, oldest due date first. */
	arrears: RenterBill[];
	/** This period's bills that are not arrears (paid ones included), by period. */
	current: RenterBill[];
	/** Sum of the arrears balances, oldest to newest. */
	arrearsTotal: number;
	/** Sum of the current-period balances; a paid bill adds 0. */
	currentTotal: number;
	/** Every unpaid bill that is not yet due: neither tab shows it. */
	upcoming: RenterBill[];
}

/**
 * Split a renter's bills into the two money tabs of the detail dialog.
 *
 * A bill can be in only one of them, so the two totals never count the same bill
 * twice: arrears wins over the current period, exactly like the contract card.
 * Bills of a later period that are not due yet are returned separately and are
 * not owed, so neither tab lists them.
 */
export function splitRenterBills(bills: RenterBill[], currentPeriod: string): RenterBillSplit {
	const arrears: RenterBill[] = [];
	const current: RenterBill[] = [];
	const upcoming: RenterBill[] = [];
	for (const bill of bills) {
		const balance = Number(bill.balance);
		if (bill.due_stage === "arrears" && balance > 0) {
			arrears.push(bill);
		} else if (bill.period === currentPeriod) {
			current.push(bill);
		} else if (bill.due_stage !== "paid" && balance > 0) {
			upcoming.push(bill);
		}
	}
	const byDueDate = (a: RenterBill, b: RenterBill) =>
		a.due_date === b.due_date ? a.id.localeCompare(b.id) : a.due_date < b.due_date ? -1 : 1;
	arrears.sort(byDueDate);
	current.sort(byDueDate);
	upcoming.sort(byDueDate);
	return {
		arrears,
		current,
		upcoming,
		arrearsTotal: arrears.reduce((sum, b) => sum + Number(b.balance), 0),
		currentTotal: current.reduce((sum, b) => sum + Number(b.balance), 0),
	};
}
