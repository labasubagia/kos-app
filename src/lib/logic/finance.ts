// Pure finance-page logic — no Supabase I/O.
//
// The SQL function `monthly_cashflow` only returns months that have activity.
// Everything here turns those rows into an even, zero-filled monthly series for
// the chart, plus the all-time totals and the axis scale, so the page itself
// stays a thin render layer and all of it is unit tested.

export interface CashflowRow {
	/** YYYY-MM */
	month: string;
	income: number;
	expenses: number;
}

export interface CashflowPoint extends CashflowRow {
	net: number;
}

/** Period key YYYY-MM for a Date (local time). */
export function monthKey(date: Date): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

// ---- days ----
// The balance chart works on whole days (YYYY-MM-DD). Day arithmetic runs in
// UTC so a daylight-saving change can never make a day 23 or 25 hours long and
// skip or repeat a date in the series.

/** Day key YYYY-MM-DD for a Date (local time). */
export function dayKey(date: Date): string {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dayToUtc(day: string): Date {
	const [year, month, date] = day.split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, date));
}

function utcToDay(date: Date): string {
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** True for a well-formed YYYY-MM-DD string. */
export function isDay(value: string | null | undefined): value is string {
	return !!value && DAY_PATTERN.test(value);
}

/** Shift a YYYY-MM-DD day by whole days (negative goes back). */
export function shiftDay(day: string, delta: number): string {
	const date = dayToUtc(day);
	date.setUTCDate(date.getUTCDate() + delta);
	return utcToDay(date);
}

/** Full days between two YYYY-MM-DD days (0 when they are the same day). */
export function daySpan(from: string, to: string): number {
	return Math.round((dayToUtc(to).getTime() - dayToUtc(from).getTime()) / 86_400_000);
}

/** Inclusive list of YYYY-MM-DD days from `from` to `to`; empty when reversed. */
export function dayRange(from: string, to: string): string[] {
	if (!isDay(from) || !isDay(to) || from > to) return [];
	const days: string[] = [];
	for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);
	return days;
}

/** Longest chart window: 24 months. A longer pick would build a point per day for
 * years of history, which is slow to draw and impossible to read. */
export const MAX_BALANCE_DAYS = 731;

/**
 * Clamp a day window to at most `maxDays` days, keeping its end (the latest day a
 * user picked). A reversed or malformed window comes back in calendar order
 * untouched, so the caller never has to pre-validate.
 */
export function clampDayWindow(
	from: string,
	to: string,
	maxDays: number = MAX_BALANCE_DAYS,
): { from: string; to: string } {
	if (!isDay(from) || !isDay(to)) return { from, to };
	const [first, last] = from <= to ? [from, to] : [to, from];
	if (daySpan(first, last) + 1 <= maxDays) return { from: first, to: last };
	return { from: shiftDay(last, -(Math.max(1, maxDays) - 1)), to: last };
}

/** Shift a YYYY-MM period by whole months (negative goes back). */
export function shiftMonth(period: string, delta: number): string {
	const [year, month] = period.split("-").map(Number);
	const d = new Date(year, month - 1 + delta, 1);
	return monthKey(d);
}

/** Inclusive list of YYYY-MM periods from `from` to `to`; empty when reversed. */
export function monthRange(from: string, to: string): string[] {
	if (!from || !to || from > to) return [];
	const months: string[] = [];
	let current = from;
	while (current <= to) {
		months.push(current);
		current = shiftMonth(current, 1);
	}
	return months;
}

/**
 * Window of the last `count` months ending in the current month, both as
 * YYYY-MM. Used by the 6 / 12 / 24 month range options.
 */
export function trailingRange(count: number, today: Date = new Date()): { from: string; to: string } {
	const to = monthKey(today);
	return { from: shiftMonth(to, -(Math.max(1, count) - 1)), to };
}

/**
 * Zero-filled monthly series for [from, to].
 *
 * Every month in the window gets a point, in calendar order, so the chart's
 * x-axis stays even and a month with no payment and no expense is a zero
 * instead of a missing step. Rows outside the window are ignored and duplicate
 * rows for one month are summed.
 */
export function fillMonthlyGaps(rows: readonly CashflowRow[], from: string, to: string): CashflowPoint[] {
	const byMonth = new Map<string, { income: number; expenses: number }>();
	for (const row of rows) {
		const entry = byMonth.get(row.month) ?? { income: 0, expenses: 0 };
		entry.income += Number(row.income) || 0;
		entry.expenses += Number(row.expenses) || 0;
		byMonth.set(row.month, entry);
	}
	return monthRange(from, to).map((month) => {
		const entry = byMonth.get(month);
		const income = entry?.income ?? 0;
		const expenses = entry?.expenses ?? 0;
		return { month, income, expenses, net: income - expenses };
	});
}

export interface FinanceTotals {
	income: number;
	expenses: number;
	net: number;
	/** Months with at least one payment or expense — the span the data covers. */
	months: number;
}

/** One row of `daily_cashflow`: a day that had a payment or an expense. */
export interface DailyCashflowRow {
	/** YYYY-MM-DD */
	day: string;
	income: number;
	expenses: number;
}

export interface DailyCashflowPoint extends DailyCashflowRow {
	net: number;
}

/**
 * Zero-filled daily series for [from, to].
 *
 * Every day in the window gets a point, in calendar order, so the balance line
 * is continuous and a day without money movement is a flat step instead of a
 * gap. Rows outside the window are ignored and duplicate rows for one day are
 * summed.
 */
export function fillDailyGaps(rows: readonly DailyCashflowRow[], from: string, to: string): DailyCashflowPoint[] {
	const byDay = new Map<string, { income: number; expenses: number }>();
	for (const row of rows) {
		const key = String(row.day).slice(0, 10);
		const entry = byDay.get(key) ?? { income: 0, expenses: 0 };
		entry.income += Number(row.income) || 0;
		entry.expenses += Number(row.expenses) || 0;
		byDay.set(key, entry);
	}
	return dayRange(from, to).map((day) => {
		const entry = byDay.get(day);
		const income = entry?.income ?? 0;
		const expenses = entry?.expenses ?? 0;
		return { day, income, expenses, net: income - expenses };
	});
}

export interface BalancePoint extends DailyCashflowPoint {
	/** Balance at the end of the day: opening balance + every net so far. */
	balance: number;
}

/**
 * Running balance over a zero-filled day series. `opening` is the balance
 * carried into the first day (every payment minus every expense before it).
 */
export function runningBalance(points: readonly DailyCashflowPoint[], opening: number): BalancePoint[] {
	let balance = Number(opening) || 0;
	return points.map((point) => {
		balance += point.net;
		return { ...point, balance };
	});
}

export type SignTone = "positive" | "negative" | "zero";

/** The tone of one value: above zero, below it, or exactly zero. */
export function signTone(value: number): SignTone {
	if (value > 0) return "positive";
	if (value < 0) return "negative";
	return "zero";
}

/**
 * A point along a series: `t` is the fraction from `values[index]` toward
 * `values[index + 1]`, so a zero crossing can sit between two days.
 */
export interface SignPoint {
	index: number;
	t: number;
}

/** One piece of the line that keeps a single tone end to end. */
export interface SignPiece {
	a: SignPoint;
	b: SignPoint;
	tone: SignTone;
}

/**
 * Split a series into pieces that each keep one tone, cutting a segment at zero
 * so the line can be coloured green above zero, grey at zero and red below it.
 *
 * A segment with one end exactly at zero keeps the tone of its non-zero end (a
 * rising line from zero is positive); a flat zero stretch is grey.
 */
export function signPieces(values: readonly number[]): SignPiece[] {
	const pieces: SignPiece[] = [];
	for (let i = 1; i < values.length; i++) {
		const v0 = Number(values[i - 1]) || 0;
		const v1 = Number(values[i]) || 0;
		const index = i - 1;

		if (v0 === 0 || v1 === 0) {
			const tone = signTone(v0 === 0 && v1 === 0 ? 0 : v0 === 0 ? v1 : v0);
			pieces.push({ a: { index, t: 0 }, b: { index, t: 1 }, tone });
			continue;
		}

		if (v0 > 0 === v1 > 0) {
			pieces.push({ a: { index, t: 0 }, b: { index, t: 1 }, tone: signTone(v0) });
			continue;
		}

		// The line crosses zero: cut it there so each side keeps its tone.
		const t = v0 / (v0 - v1);
		pieces.push({ a: { index, t: 0 }, b: { index, t }, tone: signTone(v0) });
		pieces.push({ a: { index, t }, b: { index, t: 1 }, tone: signTone(v1) });
	}
	return pieces;
}

/** A stretch of the series that keeps one tone end to end. */
export interface SignRun {
	tone: SignTone;
	/** The run's points in order: its first piece's start, then every piece's end. */
	points: SignPoint[];
}

/**
 * Group consecutive same-tone pieces into runs, which is what the area fill
 * needs: above the zero line the area between the line and the baseline is green,
 * the part below it red. A zero run has no height and is skipped by the caller.
 */
export function signRuns(values: readonly number[]): SignRun[] {
	const runs: SignRun[] = [];
	for (const piece of signPieces(values)) {
		const current = runs[runs.length - 1];
		if (current && current.tone === piece.tone) {
			current.points.push(piece.b);
			continue;
		}
		runs.push({ tone: piece.tone, points: [piece.a, piece.b] });
	}
	return runs;
}

/** All-time totals over every row the function returned. */
export function financeTotals(rows: readonly CashflowRow[]): FinanceTotals {
	let income = 0;
	let expenses = 0;
	let months = 0;
	for (const row of rows) {
		const rowIncome = Number(row.income) || 0;
		const rowExpenses = Number(row.expenses) || 0;
		income += rowIncome;
		expenses += rowExpenses;
		if (rowIncome !== 0 || rowExpenses !== 0) months += 1;
	}
	return { income, expenses, net: income - expenses, months };
}

/** True when there is nothing to report yet (no payment and no expense). */
export function isEmptyCashflow(rows: readonly CashflowRow[]): boolean {
	return financeTotals(rows).months === 0;
}

const compactNumber = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });

/** "Rp 1,2 jt" — short IDR label for chart axes and compact tiles. */
export function formatCompactIDR(value: number): string {
	const n = Number.isFinite(value) ? value : 0;
	const sign = n < 0 ? "-" : "";
	const abs = Math.abs(n);
	const units: [number, string][] = [
		[1_000_000_000_000, " T"],
		[1_000_000_000, " M"],
		[1_000_000, " jt"],
		[1_000, " rb"],
	];
	for (const [size, suffix] of units) {
		if (abs >= size) return `${sign}Rp ${compactNumber(abs / size)}${suffix}`;
	}
	return `${sign}Rp ${compactNumber(abs)}`;
}

export interface AxisScale {
	min: number;
	max: number;
	ticks: number[];
}

/**
 * Rounded y-axis covering the zero baseline and every value, with human steps
 * (1, 2, 5 × 10ⁿ) so the labels read like money instead of raw counts. An
 * all-zero series still gets a positive range, so the baseline is visible.
 */
export function axisScale(values: readonly number[], tickCount = 4): AxisScale {
	const finite = values.filter((v) => Number.isFinite(v));
	let lo = Math.min(0, ...finite);
	let hi = Math.max(0, ...finite);
	if (lo === 0 && hi === 0) hi = 1_000_000;

	const rawStep = (hi - lo) / Math.max(1, tickCount);
	const magnitude = 10 ** Math.floor(Math.log10(rawStep));
	const normalized = rawStep / magnitude;
	const step = magnitude * (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10);

	const min = Math.floor(lo / step) * step;
	const max = Math.ceil(hi / step) * step;
	const ticks: number[] = [];
	for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
	return { min, max, ticks };
}
