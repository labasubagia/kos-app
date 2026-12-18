// Pure business logic — no Supabase I/O. Kept framework-free for direct unit testing.

export type BillStatus = "unpaid" | "partial" | "paid";

export interface BillBalance {
	id: string;
	period: string; // YYYY-MM
	amount: number;
	paid: number;
	status: BillStatus;
}

export const billBalance = (b: BillBalance): number => b.amount - b.paid;
export const isFullyPaid = (b: BillBalance): boolean => billBalance(b) <= 0;

/** Bill stage as computed in Postgres (`v_bills_list.due_stage`). */
export type DueStage = "paid" | "upcoming" | "incoming" | "arrears";

/** One open bill of a contract, as the outstanding summary needs it. */
export interface ContractBill {
	period: string; // YYYY-MM
	balance: number;
	due_stage: DueStage;
	// Present when the row comes from `v_bills_list`; the payment picker needs
	// them to address one period, the outstanding summary does not.
	id?: string;
	due_date?: string;
}

/**
 * A contract's unpaid amount, split so a not-yet-due bill is never presented as
 * arrears (see docs/02-business-rules.md → Bill stages).
 *
 * - `arrears`: balances whose due date has passed;
 * - `incoming`: balances inside the warning window that are not this period's
 *   bill (kept apart so the window is visible before it turns late);
 * - `current`: this period's bill while it is not late yet, so paying it early
 *   is a visible choice rather than part of the arrears figure;
 * - `upcoming`: bills that are not owed yet (a period billed ahead of time and
 *   still outside the window). The card does not show this; it is only there so
 *   a contract billed ahead stays selectable in the payment picker.
 * - `payable`: what the card's Total shows — arrears + incoming + current;
 * - `total`: every open balance, i.e. all four above (what the picker filters on).
 *
 * The stages come from Postgres, so the boundary rule is not repeated here.
 */
export interface ContractOutstanding {
	arrears: number;
	incoming: number;
	current: number;
	currentStage: "incoming" | "upcoming" | null;
	upcoming: number;
	payable: number;
	total: number;
}

export function contractOutstanding(bills: ContractBill[], currentPeriod: string): ContractOutstanding {
	let arrears = 0;
	let incoming = 0;
	let current = 0;
	let upcoming = 0;
	let currentStage: "incoming" | "upcoming" | null = null;
	for (const b of bills) {
		const balance = Number(b.balance);
		if (b.due_stage === "paid" || !(balance > 0)) continue;
		if (b.due_stage === "arrears") {
			arrears += balance;
		} else if (b.period === currentPeriod) {
			current += balance;
			// A contract has one bill per period; incoming outranks upcoming.
			if (b.due_stage === "incoming" || currentStage === null) currentStage = b.due_stage;
		} else if (b.due_stage === "incoming") {
			incoming += balance;
		} else {
			upcoming += balance;
		}
	}
	return {
		arrears,
		incoming,
		current,
		currentStage,
		upcoming,
		payable: arrears + incoming + current,
		total: arrears + incoming + current + upcoming,
	};
}

/**
 * Apply a payment FIFO across the oldest unpaid bills. Returns updated bills
 * and the leftover amount that exceeds total outstanding (overpayment).
 * Throws if `amount` is not positive.
 */
export function applyPaymentFifo(
	bills: BillBalance[],
	amount: number,
): {
	bills: BillBalance[];
	overpayment: number;
} {
	if (!(amount > 0)) throw new Error("payment amount must be > 0");
	const sorted = [...bills]
		.filter((b) => b.status !== "paid")
		.toSorted((a, b) => a.period.localeCompare(b.period) || a.id.localeCompare(b.id));

	let remaining = amount;
	const allocated = new Map<string, BillBalance>();
	for (const b of sorted) {
		if (remaining <= 0) break;
		const due = billBalance(b);
		const applied = Math.min(due, remaining);
		remaining -= applied;
		const paid = b.paid + applied;
		allocated.set(b.id, {
			...b,
			paid,
			status: paid >= b.amount ? ("paid" as const) : ("partial" as const),
		});
	}

	// preserve original order/paid bills untouched
	const out = bills.map((b) => allocated.get(b.id) ?? { ...b });
	return { bills: out, overpayment: remaining };
}

/**
 * A bill the payment dialog can address directly: it carries the id the RPC
 * needs, plus the due date the option label shows.
 */
export interface PayableBill {
	id: string;
	period: string; // YYYY-MM
	due_date?: string;
	balance: number;
	due_stage: DueStage;
}

/**
 * The open bills of a contract, newest period first, so the running month sits at
 * the top instead of behind the arrears. A bill with no balance is not payable and
 * is dropped. `oldestOpenBill` reads the other end of this list: the one bill the
 * payment order lets a period payment address (#413).
 */
export function payableBills<T extends PayableBill>(bills: T[]): T[] {
	return bills
		.filter((b) => b.due_stage !== "paid" && Number(b.balance) > 0)
		.toSorted((a, b) => b.period.localeCompare(a.period) || a.id.localeCompare(b.id));
}

/**
 * The one bill a period payment may address: the oldest open bill of the contract
 * (#413). Money fills the oldest month first, so a later month waits while an earlier
 * bill still holds a balance. Null when nothing is open.
 */
export function oldestOpenBill<T extends PayableBill>(bills: T[]): T | null {
	return payableBills(bills).at(-1) ?? null;
}

/**
 * Apply a payment to one chosen bill instead of FIFO.
 *
 * The chosen bill is the only one touched: a renter paying this month while an
 * older month is still open must not have the money pulled into the old bill.
 * Returns the leftover above that bill's balance as `overpayment` (the dialog
 * blocks it and the RPC rejects it; this keeps the arithmetic honest).
 * Throws if `amount` is not positive, if the bill is unknown, or if it is
 * already fully paid.
 */
export function applyPaymentToBill(
	bills: BillBalance[],
	billId: string,
	amount: number,
): {
	bills: BillBalance[];
	overpayment: number;
} {
	if (!(amount > 0)) throw new Error("payment amount must be > 0");
	const target = bills.find((b) => b.id === billId);
	if (!target) throw new Error("bill not found");
	const due = billBalance(target);
	if (due <= 0) throw new Error("bill is already paid");

	const applied = Math.min(due, amount);
	const paid = target.paid + applied;
	const updated: BillBalance = {
		...target,
		paid,
		status: paid >= target.amount ? "paid" : "partial",
	};
	return {
		bills: bills.map((b) => (b.id === billId ? updated : { ...b })),
		overpayment: amount - applied,
	};
}

/** Recompute a single bill's status from its paid/amount. */
export function statusFor(amount: number, paid: number): BillStatus {
	if (amount <= 0) return "paid";
	if (paid >= amount) return "paid";
	if (paid > 0) return "partial";
	return "unpaid";
}

/**
 * The closed contracts that the Record-payment picker must still offer (#388).
 *
 * A check-out keeps every bill that was due before the leaving day, so the money
 * stays owed after the contract closes. The picker read active contracts only, and
 * those bills became unreachable. A contract that is already among the active ones
 * is not repeated, and the order of the open bills decides the rest.
 */
export function closedContractIds(activeIds: Iterable<string>, openBillContractIds: Iterable<string>): string[] {
	const seen = new Set(activeIds);
	const out: string[] = [];
	for (const id of openBillContractIds) {
		if (seen.has(id)) continue;
		seen.add(id);
		out.push(id);
	}
	return out;
}

/** One contract row as the Record-payment picker needs it. */
export interface RenterChoiceSource {
	renter_id: string;
	renter_name: string;
	renter_phone: string | null;
	outstanding: { payable: number };
}

/** A combobox option: value is the renter id, never the name (issue #229). */
export interface RenterChoice {
	value: string;
	label: string;
	hint: string;
}

/**
 * Group contracts into one option per renter, keyed by `renter_id`.
 *
 * The value used to be `renter_name`, so two renters called "Ibu Rina" collapsed
 * into one option with their arrears added together and the contract picker was
 * the only thing that could tell them apart - a run could pay the wrong person's
 * bill. The id is the identity; the name is only the label.
 *
 * When a name is shared the hint leads with the phone, the one field the Renters
 * list already shows and the only thing that says *which* Ibu Rina without
 * opening the contract picker. Without a phone there is nothing honest to add,
 * so the hint stays the payable figure rather than printing `null`.
 */
export function buildRenterChoices(
	rows: readonly RenterChoiceSource[],
	format: (amount: number) => string,
): RenterChoice[] {
	const owed = new Map<string, { name: string; phone: string | null; payable: number; held: number }>();
	for (const row of rows) {
		const acc = owed.get(row.renter_id) ?? {
			name: row.renter_name,
			phone: row.renter_phone,
			payable: 0,
			held: 0,
		};
		acc.payable += Number(row.outstanding.payable);
		acc.held += 1;
		owed.set(row.renter_id, acc);
	}

	const names = new Map<string, number>();
	for (const { name } of owed.values()) names.set(name, (names.get(name) ?? 0) + 1);

	return [...owed.entries()]
		.map(([id, { name, phone, payable, held }]) => {
			const amount = held === 1 ? format(payable) : `${format(payable)} · ${held} contracts`;
			const hint = (names.get(name) ?? 0) > 1 && phone ? `${phone} · ${amount}` : amount;
			return { value: id, label: name, hint, name };
		})
		.toSorted((a, b) => a.name.localeCompare(b.name) || a.value.localeCompare(b.value))
		.map(({ value, label, hint }) => ({ value, label, hint }));
}

/**
 * One open bill row as the payment dialog needs it: addressable and dated.
 * It comes from `v_bills_list`, so the balance comes from Postgres.
 */
export interface ContractBillRow extends ContractBill {
	id: string;
	due_date: string;
}

/** One contract row as the payment and bill dialogs read it. */
export interface PayableContractSource {
	id: string;
	room_id: string;
	renter_id: string;
	renter_name: string;
	room_name: string;
	building_name: string;
	location_name: string;
	monthly_rent: number;
	start_date: string;
	end_date: string | null;
	bills: ContractBillRow[];
}

/** A payable contract with its open bills, split balance and phone hint. */
export interface PayableContract extends PayableContractSource {
	renter_phone: string | null;
	outstanding: ContractOutstanding;
}

/**
 * Keep the contracts that still owe money, in renter-name order.
 *
 * Both the Payments page and the Rooms page read the payment dialog through this
 * helper, so the "billed ahead only" contract stays selectable on both pages and
 * a zero balance never reaches the picker.
 */
export function buildPayableContracts(
	rows: readonly PayableContractSource[],
	currentPeriod: string,
	phoneByRenter: ReadonlyMap<string, string | null> = new Map(),
): PayableContract[] {
	return rows
		.map((contract) => ({
			...contract,
			renter_phone: phoneByRenter.get(contract.renter_id) ?? null,
			bills: payableBills(contract.bills ?? []),
			outstanding: contractOutstanding(contract.bills ?? [], currentPeriod),
		}))
		.filter((contract) => contract.outstanding.total > 0)
		.toSorted((a, b) => a.renter_name.localeCompare(b.renter_name) || a.id.localeCompare(b.id));
}

/** One payment row as the result bar and the receipt print it. */
export interface PaymentRow {
	id: string;
	date: string;
	amount: number;
	method: "cash" | "transfer";
	notes: string | null;
	bill_period: string;
	renter_name: string;
	room_name: string;
	building_name: string;
	location_name: string;
}
