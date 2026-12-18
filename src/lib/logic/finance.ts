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
	/** Signed manual balance changes; not income and not an expense. */
	adjustments?: number;
}

export interface CashflowPoint extends CashflowRow {
	adjustments: number;
	/** Operating net only: income minus expenses. */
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
 * Window of the last `count` months ending in `today`, both as YYYY-MM.
 * Used by the 6 / 12 / 24 month range options, with the business day.
 */
export function trailingRange(count: number, today: Date): { from: string; to: string } {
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
	const byMonth = new Map<string, { income: number; expenses: number; adjustments: number }>();
	for (const row of rows) {
		const entry = byMonth.get(row.month) ?? { income: 0, expenses: 0, adjustments: 0 };
		entry.income += Number(row.income) || 0;
		entry.expenses += Number(row.expenses) || 0;
		entry.adjustments += Number(row.adjustments) || 0;
		byMonth.set(row.month, entry);
	}
	return monthRange(from, to).map((month) => {
		const entry = byMonth.get(month);
		const income = entry?.income ?? 0;
		const expenses = entry?.expenses ?? 0;
		const adjustments = entry?.adjustments ?? 0;
		return { month, income, expenses, adjustments, net: income - expenses };
	});
}

export interface FinanceTotals {
	income: number;
	expenses: number;
	net: number;
	/** Sum of the signed manual balance adjustments. */
	adjustments: number;
	/** Cash balance: net plus adjustments. */
	balance: number;
	/** Months with at least one payment, expense or adjustment — the span the data covers. */
	months: number;
}

/** One row of `daily_cashflow`: a day that had a payment, expense or adjustment. */
export interface DailyCashflowRow {
	/** YYYY-MM-DD */
	day: string;
	income: number;
	expenses: number;
	adjustments?: number;
}

export interface DailyCashflowPoint extends DailyCashflowRow {
	adjustments: number;
	/** Operating net only: income minus expenses. */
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
	const byDay = new Map<string, { income: number; expenses: number; adjustments: number }>();
	for (const row of rows) {
		const key = String(row.day).slice(0, 10);
		const entry = byDay.get(key) ?? { income: 0, expenses: 0, adjustments: 0 };
		entry.income += Number(row.income) || 0;
		entry.expenses += Number(row.expenses) || 0;
		entry.adjustments += Number(row.adjustments) || 0;
		byDay.set(key, entry);
	}
	return dayRange(from, to).map((day) => {
		const entry = byDay.get(day);
		const income = entry?.income ?? 0;
		const expenses = entry?.expenses ?? 0;
		const adjustments = entry?.adjustments ?? 0;
		return { day, income, expenses, adjustments, net: income - expenses };
	});
}

export interface BalancePoint extends DailyCashflowPoint {
	/** Balance at the end of the day: opening balance + every net so far. */
	balance: number;
}

/**
 * Running balance over a zero-filled day series. `opening` is the balance
 * carried into the first day (payments minus expenses plus balance adjustments
 * before it). Each day adds its operating net and its adjustments.
 */
export function runningBalance(points: readonly DailyCashflowPoint[], opening: number): BalancePoint[] {
	let balance = Number(opening) || 0;
	return points.map((point) => {
		balance += point.net + (Number(point.adjustments) || 0);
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
	let adjustments = 0;
	let months = 0;
	for (const row of rows) {
		const rowIncome = Number(row.income) || 0;
		const rowExpenses = Number(row.expenses) || 0;
		const rowAdjustments = Number(row.adjustments) || 0;
		income += rowIncome;
		expenses += rowExpenses;
		adjustments += rowAdjustments;
		if (rowIncome !== 0 || rowExpenses !== 0 || rowAdjustments !== 0) months += 1;
	}
	const net = income - expenses;
	return { income, expenses, net, adjustments, balance: net + adjustments, months };
}

/** True when there is nothing to report yet (no payment, no expense and no adjustment). */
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

// ---- chart x-axis ----
//
// The balance chart plots one point per day, so a long window has hundreds of
// candidate labels. Two numbers decide the axis: how many labels fit and where
// they go. Both live here so the layout is unit tested without a browser.

/** Horizontal px one date label needs: a `dd MMM` label is ~31 px, plus a gap. */
export const HORIZONTAL_LABEL_SPACE = 46;
/**
 * Diagonal px between two labels. Rotated 45°, neighbouring labels interleave
 * instead of queueing, so they only have to clear the text height
 * (10 px / sin 45° ≈ 14 px) instead of the full label width.
 */
export const DIAGONAL_LABEL_SPACE = 20;
/** Days between two labels before they stop meaning anything: one week. */
export const MAX_LABEL_DAYS = 7;

export interface XAxisLayout {
	/** Point indices that get a label, ascending; always includes the first and last. */
	ticks: number[];
	/** Draw the labels diagonally instead of horizontally. */
	rotated: boolean;
}

/**
 * Choose where the x labels of a day series go so that no two of them overlap.
 *
 * Labels stay horizontal while the axis can still label roughly every week. A
 * longer window switches to the diagonal layout, where far more labels fit and
 * each one is still separable.
 *
 * Ticks are spread evenly over the whole window with the first and the last
 * point always included. Even spreading is what stops a forced last label from
 * landing a few pixels from its neighbour: the old rule (`index % step`, plus
 * "always show the last") could put two labels in the same spot, while here
 * every gap is at least `plotWidth / (ticks - 1)`.
 *
 * `count` is the number of points and `plotWidth` the drawing width in px.
 */
export function xAxisLayout(
	count: number,
	plotWidth: number,
	spaces: { horizontal?: number; diagonal?: number; maxDays?: number } = {},
): XAxisLayout {
	const horizontalSpace = spaces.horizontal ?? HORIZONTAL_LABEL_SPACE;
	const diagonalSpace = spaces.diagonal ?? DIAGONAL_LABEL_SPACE;
	const maxDays = Math.max(1, spaces.maxDays ?? MAX_LABEL_DAYS);

	if (count <= 0) return { ticks: [], rotated: false };
	if (count === 1) return { ticks: [0], rotated: false };
	if (plotWidth <= 0) return { ticks: [0, count - 1], rotated: true };

	// How many points must one gap skip for the labels to be `space` px apart.
	// Working in whole points keeps the guarantee below independent of rounding.
	const dayWidth = plotWidth / (count - 1);
	const fits = (space: number) => {
		const minGap = Math.max(1, Math.ceil(space / dayWidth));
		return Math.min(count, Math.max(2, Math.floor((count - 1) / minGap) + 1));
	};
	const horizontalTicks = fits(horizontalSpace);
	// Days between labels if the axis stayed horizontal.
	const horizontalStep = (count - 1) / (horizontalTicks - 1);
	const rotated = horizontalStep > maxDays;

	const want = fits(rotated ? diagonalSpace : horizontalSpace);
	const step = (count - 1) / (want - 1);
	const ticks: number[] = [];
	for (let i = 0; i < want; i++) {
		// Rounding a step of at least one point keeps the ticks strictly increasing
		// and every gap at least `floor(step)` points, i.e. never under `space` px.
		ticks.push(Math.round(i * step));
	}
	return { ticks, rotated };
}
