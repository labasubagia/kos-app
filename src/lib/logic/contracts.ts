// Deposit refund math per docs/02-business-rules.md.

/** Refund = deposit − arrears − deductions, floored at 0. */
export function depositRefund(deposit: number, arrears: number, deductions: number): number {
	return Math.max(0, deposit - arrears - deductions);
}

/** Net owed by renter at check-out (negative refund means renter owes). */
export function checkoutBalance(deposit: number, arrears: number, deductions: number): number {
	return arrears + deductions - deposit;
}

/**
 * The day the stay ends, offered in the check-out dialog (#390). A stay that passed its
 * planned end date ended on that date, not when the owner closes the row; any other
 * stay ends today. The caller can always overwrite the value.
 */
export function defaultLeavingDay(endDate: string | null, today: string): string {
	if (!endDate) return today;
	return endDate < today ? endDate : today;
}

export function isValidContractDates(start: string, end: string | null): boolean {
	if (!end) return true;
	return end > start;
}
