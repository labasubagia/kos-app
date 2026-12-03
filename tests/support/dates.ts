// Calendar dates in the app's business timezone (Asia/Jakarta).
//
// The database bills on `public.business_today()` =
// `(now() at time zone 'Asia/Jakarta')::date` (`20260101000016_due_date_billing.sql`).
// A test that formats `new Date()` with `toISOString().slice(0, 10)` gets the UTC
// date instead, so between 00:00 and 07:00 WIB it names *yesterday*, and on the
// 1st of a month `.slice(0, 7)` asks for the *previous* period. CI runs in UTC,
// so it passes there and fails on a developer's morning run — the worst kind of
// flake. Format through this module wherever a test needs a date or a period.
const TIME_ZONE = "Asia/Jakarta";

function fields(d: Date): { year: string; month: string; day: string } {
	// `formatToParts` rather than `format`: the en-CA `YYYY-MM-DD` shape depends on
	// the ICU/CLDR version, and a test helper must not.
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(d);
	const get = (type: "year" | "month" | "day") => parts.find((p) => p.type === type)?.value ?? "";
	return { year: get("year"), month: get("month"), day: get("day") };
}

/**
 * The calendar day `d` falls on as Asia/Jakarta sees it. `pickDate` labels its
 * cells with this, not `getDate()`: a runner in UTC would otherwise click the
 * host's day while `isoDate` asserts the business day, and the click lands one day
 * off between 17:00 and 24:00 UTC.
 */
export function businessDay(d: Date = new Date()): { year: number; month: number; day: number } {
	const { year, month, day } = fields(d);
	return { year: Number(year), month: Number(month), day: Number(day) };
}

/** `YYYY-MM-DD` for `d` (default: now) as Asia/Jakarta sees it. */
export function isoDate(d: Date = new Date()): string {
	const { year, month, day } = fields(d);
	return `${year}-${month}-${day}`;
}

/** `YYYY-MM` period for `d` (default: now) as Asia/Jakarta sees it. */
export function isoPeriod(d: Date = new Date()): string {
	return isoDate(d).slice(0, 7);
}

/**
 * Year and 1-based month of `d` (default: now) in the business timezone.
 *
 * For assertions on a displayed month label (`"January 2026"`), where
 * `d.getMonth()` on a UTC runner names the previous month for the last seven
 * hours of every month — the same off-by-one the formatter fixed.
 */
export function businessFields(d: Date = new Date()): { year: number; month: number } {
	const { year, month } = fields(d);
	return { year: Number(year), month: Number(month) };
}

/**
 * A local-noon anchor for a calendar date.
 *
 * Noon keeps the calendar fields the same in every machine timezone: a local
 * midnight in UTC+13 is already the previous day in Jakarta, while local noon
 * lands inside the same Jakarta date from UTC-12 to UTC+14. `getFullYear()` /
 * `getMonth()` still report the intended month for pickers that take those
 * fields, and `isoDate(civilDate(…))` names the intended day.
 */
export function civilDate(year: number, month: number, day = 1): Date {
	return new Date(year, month - 1, day, 12);
}

/** Shift a `YYYY-MM` period by whole months (negative goes back). */
export function shiftPeriod(period: string, months: number): string {
	const [year, month] = period.split("-").map(Number);
	return isoPeriod(civilDate(year, month + months));
}

/** A local-noon civil date `offset` months from this month (0 = this month). */
export function monthDate(offset: number, day = 1): Date {
	const now = new Date();
	return civilDate(now.getFullYear(), now.getMonth() + 1 + offset, day);
}

/** Last calendar day of a `YYYY-MM` period, as `YYYY-MM-DD`. */
export function periodEnd(period: string): string {
	const [year, month] = period.split("-").map(Number);
	// Day 0 of the next month is the last day of this one; UTC avoids DST clocks.
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return `${period}-${String(lastDay).padStart(2, "0")}`;
}
