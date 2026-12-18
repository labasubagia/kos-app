// Bill amount computation per docs/02-business-rules.md.

/** One active contract as the Add bill dialog reads it. */
export interface BillableContract {
	id: string;
	renter_name: string;
	room_name: string;
	building_name: string;
	location_name: string;
	monthly_rent: number;
	start_date: string;
	end_date: string | null;
}

export interface BillInput {
	monthlyRent: number;
	lateFee: number; // per period
	previousPeriodUnpaid: boolean;
	previousPeriodPastGrace: boolean;
	graceDays: number;
	daysLate: number; // days since previous due_date + grace
}

/**
 * A period (YYYY-MM) is billable for a contract when the day it falls due is inside
 * the stay: not before the day the stay starts, and before the day it ends. The due
 * date follows the check-in day, so a stay of one year from 02 Oct ends with twelve
 * bills and not thirteen (#382). `endDate` is the day the renter leaves.
 * Mirrors the SQL window in `generate_bills_in_scope`.
 */
export function isWithinStayWindow(period: string, startDate: string, endDate: string | null): boolean {
	const due = dueDateFor(period, startDate);
	return due >= startDate && (endDate === null || due < endDate);
}

/**
 * The due date of a period: the check-in day, clamped to that month's last day.
 * Mirrors `public.due_date_for(period, start_date)`; display-only.
 */
export function dueDateFor(period: string, startDate: string): string {
	const [year, month] = period.split("-").map(Number);
	const lastDay = new Date(year, month, 0).getDate();
	const day = Math.min(Number(startDate.slice(8, 10)), lastDay);
	return `${period}-${String(day).padStart(2, "0")}`;
}

/** Amount = rent + late fee if prior period unpaid past its grace window. */
export function billAmount(input: BillInput): number {
	const late = input.previousPeriodUnpaid && input.previousPeriodPastGrace ? input.lateFee : 0;
	return input.monthlyRent + late;
}

export function isPastGrace(daysLate: number, graceDays: number): boolean {
	return daysLate > graceDays;
}

/** period key YYYY-MM from a Date. */
export function periodKey(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	return `${y}-${m}`;
}

/**
 * Calendar day YYYY-MM-DD from a Date, in the local timezone.
 *
 * Not `toISOString().slice(0, 10)`: that is UTC, so a payment booked at 06:00 in
 * Jakarta (UTC+7) would be dated the previous day.
 */
export function dateKey(date: Date): string {
	const d = String(date.getDate()).padStart(2, "0");
	return `${periodKey(date)}-${d}`;
}

/** Next month's period key. */
export function nextPeriod(period: string): string {
	const [y, m] = period.split("-").map(Number);
	const d = new Date(y, m, 1); // month index m == next month
	return periodKey(d);
}

export const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

export const MONTH_SHORT = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

const MONTH_NAMES_ID = [
	"Januari",
	"Februari",
	"Maret",
	"April",
	"Mei",
	"Juni",
	"Juli",
	"Agustus",
	"September",
	"Oktober",
	"November",
	"Desember",
] as const;

export const MONTH_SHORT_ID = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"Mei",
	"Jun",
	"Jul",
	"Agu",
	"Sep",
	"Okt",
	"Nov",
	"Des",
] as const;

/** True for an Indonesian locale tag, so callers can pick the right month names. */
export function isIndonesian(locale: string | null | undefined): boolean {
	return !!locale && locale.toLowerCase().startsWith("id");
}

/**
 * Human-readable period label: "2026-01" → "January 2026" / "Januari 2026".
 * `locale` follows the UI language; `allLabel` is the catalog's "All months",
 * because an empty period means that rather than a date.
 */
export function periodLabel(period: string, locale: string | null = "en", allLabel = "All months"): string {
	if (!period) return allLabel;
	const [y, m] = period.split("-").map(Number);
	const names = isIndonesian(locale) ? MONTH_NAMES_ID : MONTH_NAMES;
	return `${names[m - 1] ?? period} ${y}`;
}

/** Half-open date range [start, endExclusive) in YYYY-MM-DD for a YYYY-MM period. */
export function periodRange(period: string): { start: string; endExclusive: string } {
	return { start: `${period}-01`, endExclusive: `${nextPeriod(period)}-01` };
}

/** Total paid across payments. */
export function totalPaid(payments: { amount: number }[] | null): number {
	return payments?.reduce((s, p) => s + Number(p.amount), 0) ?? 0;
}

/** Remaining balance = bill amount minus total paid. */
export function balanceOf(amount: number, payments: { amount: number }[] | null): number {
	return amount - totalPaid(payments);
}

/** Format as IDR currency, no decimals. */
export function formatIDR(n: number): string {
	return n.toLocaleString("id-ID", {
		style: "currency",
		currency: "IDR",
		maximumFractionDigits: 0,
	});
}

export type BillStatus = "unpaid" | "partial" | "paid";

const statusWeight: Record<BillStatus, number> = { unpaid: 0, partial: 1, paid: 2 };

/** Unpaid first (dunning), then by due date. */
export function sortBills<T extends { status: BillStatus; due_date: string }>(bills: T[]): T[] {
	return [...bills].toSorted((a, b) => {
		if (statusWeight[a.status] !== statusWeight[b.status]) return statusWeight[a.status] - statusWeight[b.status];
		return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
	});
}
