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

/** Recompute a single bill's status from its paid/amount. */
export function statusFor(amount: number, paid: number): BillStatus {
	if (amount <= 0) return "paid";
	if (paid >= amount) return "paid";
	if (paid > 0) return "partial";
	return "unpaid";
}
