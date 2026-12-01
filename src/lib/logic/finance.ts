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
