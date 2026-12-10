// Occupancy timeline (issue #246): pure helpers that turn contracts into
// Gantt-style bars over a rolling month window. All date math works on
// YYYY-MM-DD strings and YYYY-MM period keys, in the local timezone — the same
// convention as `bills.ts`. Rendering lives in the timeline component; this
// module stays testable without a database.
import { isIndonesian } from "$lib/logic/bills";

export type TimelineBarState = "active" | "ended" | "upcoming";

export type TimelineContract = {
	id: string;
	renter_name: string;
	start_date: string;
	end_date: string | null;
	/** The day the stay really ended; null while it runs. `end_date` is the plan (#390). */
	checked_out_on?: string | null;
	active: boolean;
	monthly_rent: number;
};

export type TimelineRoom = {
	id: string;
	name: string;
	building_name: string;
	location_name: string;
	contracts: TimelineContract[];
};

/** A rolling window of months: the period keys plus their inclusive first/last day. */
export type TimelineWindow = { months: string[]; from: string; to: string };

/** Indonesian short month names, and their English counterparts, for the timeline header. */
const MONTH_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;

const MONTH_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Picks the month names from the UI locale (Indonesian when unset, the app default). */
function shortMonths(locale: string | null) {
	return isIndonesian(locale) ? MONTH_SHORT_ID : MONTH_SHORT_EN;
}

function periodKeyOf(date: Date): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	return `${y}-${m}`;
}

function shiftPeriod(period: string, months: number): string {
	const [y, m] = period.split("-").map(Number);
	return periodKeyOf(new Date(y, m - 1 + months, 1));
}

function lastDayOfPeriod(period: string): string {
	const [y, m] = period.split("-").map(Number);
	const d = String(new Date(y, m, 0).getDate()).padStart(2, "0");
	return `${period}-${d}`;
}

/** Window of `monthsBack + 1 + monthsForward` months centered on the anchor period. */
export function monthWindow(anchor: string, monthsBack: number, monthsForward: number): TimelineWindow {
	const months: string[] = [];
	for (let offset = -monthsBack; offset <= monthsForward; offset++) months.push(shiftPeriod(anchor, offset));
	return { months, from: `${months[0]}-01`, to: lastDayOfPeriod(months[months.length - 1]) };
}

/**
 * Window over the calendar months that hold the picked custom range, first to
 * last inclusive. The picker can only deliver a sorted range, but a swap costs
 * nothing and keeps a reversed pick from rendering an empty chart.
 */
export function monthRange(fromPeriod: string, toPeriod: string): TimelineWindow {
	let [start, end] = fromPeriod <= toPeriod ? [fromPeriod, toPeriod] : [toPeriod, fromPeriod];
	const months: string[] = [];
	while (start <= end) {
		months.push(start);
		start = shiftPeriod(start, 1);
	}
	return { months, from: `${months[0]}-01`, to: lastDayOfPeriod(months[months.length - 1]) };
}

/** "2026-12" → "Des 2026" / "Dec 2026" (column headers). */
export function monthLabel(period: string, locale: string | null = "id"): string {
	const [y, m] = period.split("-").map(Number);
	return `${shortMonths(locale)[m - 1] ?? period} ${y}`;
}

/** "2026-12-05" → "5 Des 2026" / "5 Dec 2026" (tooltips). */
export function dateLabel(date: string, locale: string | null = "id"): string {
	const [y, m, d] = date.split("-").map(Number);
	return `${d} ${shortMonths(locale)[m - 1] ?? m} ${y}`;
}

/**
 * A date range on one line: the shared year is written once, at the end
 * ("25 Nov – 5 Des 2026"), and a range across years keeps both ("25 Des 2026 –
 * 25 Jan 2027"). The hover card lists several labelled ranges side by side,
 * so a full date on each edge wrapped every row onto two lines and made the
 * card read as noise (#419).
 */
export function dateRangeLabel(from: string, to: string, locale: string | null = "id"): string {
	const [fy, fm, fd] = from.split("-").map(Number);
	const [ty, tm, td] = to.split("-").map(Number);
	const months = shortMonths(locale);
	const start = `${fd} ${months[fm - 1] ?? fm}`;
	const end = `${td} ${months[tm - 1] ?? tm}`;
	return fy === ty ? `${start} – ${end} ${ty}` : `${start} ${fy} – ${end} ${ty}`;
}

/** Move a YYYY-MM period by whole months, across year boundaries. */
export function shiftMonth(period: string, months: number): string {
	return shiftPeriod(period, months);
}

/**
 * Horizontal position of today inside the window as a percentage (centered on
 * its own day column), or null when today lies outside the window.
 *
 * Day cells, not gaps: the month columns' flex-basis is
 * `daysInMonth(month) / totalDays * 100%` (#419), so a position measured on a
 * gap scale (`total - 1`) drifts off the column borders for every unequal
 * month the window spans (Nov 30 · Des 31 · Jan 31). `- 0.5` centers the
 * marker on today's own cell.
 */
export function todayPct(window: TimelineWindow, today: string): number | null {
	if (today < window.from || today > window.to) return null;
	const total = daysInclusive(window.from, window.to);
	return ((daysInclusive(window.from, today) - 0.5) / total) * 100;
}

export type TimelineBill = {
	contract_id: string;
	period: string;
	amount: number;
	balance: number;
	status: "unpaid" | "partial" | "paid";
	/** When the bill became collectible; drives the bar's pending vs overdue split. */
	due_date: string;
};

export type CurrentBill = { period: string; amount: number; balance: number; status: TimelineBill["status"] };

export type BillingSummary = {
	/** Total outstanding across the contract's unpaid/partial bills. */
	arrears_total: number;
	/** How many bills are still open (unpaid or partially paid). */
	arrears_count: number;
	/** The current period's bill, whatever its state; null when none exists yet. */
	current_bill: CurrentBill | null;
	/** How many of the contract's bills are fully paid. */
	paid_count: number;
	/** The last period with a fully paid bill; null while nothing is paid. */
	paid_through: string | null;
};

/**
 * Arrears plus the running month's bill for one contract, as the hover card
 * shows them. Arrears are the open (unpaid/partial) bills from periods before
 * `current_period` — the running month's bill is reported separately so the
 * two lines never double-count the same money.
 */
export function billingSummary(bills: TimelineBill[], contractId: string, currentPeriod: string): BillingSummary {
	const mine = bills.filter((b) => b.contract_id === contractId);
	const open = mine.filter((b) => b.status !== "paid" && b.period < currentPeriod);
	const paid = mine.filter((b) => b.status === "paid");
	const current = mine.find((b) => b.period === currentPeriod);
	return {
		arrears_total: open.reduce((sum, b) => sum + Number(b.balance), 0),
		arrears_count: open.length,
		current_bill: current
			? {
					period: current.period,
					amount: Number(current.amount),
					balance: Number(current.balance),
					status: current.status,
				}
			: null,
		paid_count: paid.length,
		paid_through:
			paid.length > 0
				? (paid
						.map((b) => b.period)
						.toSorted()
						.at(-1) ?? null)
				: null,
	};
}

export type PaymentState = "paid" | "partial" | "unpaid";

/**
 * Whether the tenant is paid up, behind after paying some bills, or has never
 * paid — the bar's fill color. Open money is arrears plus an unsettled bill
 * for the running month; a paid running bill keeps the state green.
 */
export function paymentState(summary: BillingSummary): PaymentState {
	const currentOpen = summary.current_bill !== null && summary.current_bill.status !== "paid";
	if (summary.arrears_count === 0 && !currentOpen) return "paid";
	return summary.paid_count > 0 ? "partial" : "unpaid";
}

/** The name column's fixed width, derived from the longest label it must hold. */
export function nameColumnPx(labels: string[]): number {
	const MIN = 140;
	const MAX = 280;
	// 14px Inter averages ~7.5px per glyph; add the icon, gap and cell padding.
	const perChar = 7.5;
	const chrome = 12 + 14 + 6 + 12; // left padding + icon + gap + right padding
	const longest = Math.max(0, ...labels.map((l) => l.length));
	return Math.round(Math.min(MAX, Math.max(MIN, chrome + longest * perChar)));
}

/**
 * Inclusive overlap between a bar and the window. The overlap uses the end the bar
 * draws to, so an open stay past its plan is part of a window that started after that
 * plan: the room is still held (#397).
 */
export function overlapsBar(
	contract: { start_date: string; end_date: string | null; active: boolean },
	window: TimelineWindow,
	today: string,
): boolean {
	return contract.start_date <= window.to && barEndDate(contract, window, today) >= window.from;
}

/** Days between two YYYY-MM-DD dates, inclusive. */
function daysInclusive(from: string, to: string): number {
	const a = Date.parse(`${from}T00:00:00`);
	const b = Date.parse(`${to}T00:00:00`);
	return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * The stay clamped to the window. Null when the stay does not overlap the window at all.
 */
/**
 * The day a bar draws to: the last day the contract covers.
 *
 * A closed stay ends on `coalesce(checked_out_on, end_date)`. An open stay with a plan
 * ends on that plan. An open stay whose plan has passed, or that has no plan, still holds
 * the room, so its bar runs on: through the window for an indefinite contract (#397).
 */
export function barEndDate(
	contract: { start_date: string; end_date: string | null; active: boolean; checked_out_on?: string | null },
	window: TimelineWindow,
	today: string,
): string {
	if (!contract.active) return contract.checked_out_on ?? contract.end_date ?? window.to;
	if (contract.end_date === null) return window.to;
	if (contract.end_date < today) return today;
	return contract.end_date;
}

/**
 * Whether the bar ends on a cut, not on a recorded end: the contract goes on past the
 * bar's right edge.
 */
export function barContinuesEnd(
	contract: { start_date: string; end_date: string | null; active: boolean; checked_out_on?: string | null },
	window: TimelineWindow,
	today: string,
): boolean {
	if (!contract.active) return barEndDate(contract, window, today) > window.to;
	return contract.end_date === null || contract.end_date > window.to;
}

/** Days in a YYYY-MM period, so a month column is as wide as the days it holds (#419). */
export function daysInMonth(period: string): number {
	return Number(lastDayOfPeriod(period).slice(8));
}

function clampedSpan(
	contract: { start_date: string; end_date: string | null; active: boolean },
	window: TimelineWindow,
	today: string,
): { start: string; end: string } | null {
	// The overlap is decided on the end the bar draws to, not on the agreed end date:
	// an open stay past its plan still runs today, so its bar belongs in this window.
	const rawEnd = barEndDate(contract, window, today);
	if (contract.start_date > window.to || rawEnd < window.from) return null;
	const start = contract.start_date < window.from ? window.from : contract.start_date;
	const end = rawEnd > window.to ? window.to : rawEnd;
	if (start > end) return null;
	return { start, end };
}

/**
 * Bar position as percentages of the window width, from the clamped span.
 * Returns null when there is nothing to draw.
 */
export function barGeometry(
	contract: { start_date: string; end_date: string | null; active: boolean },
	window: TimelineWindow,
	today: string,
): { left_pct: number; width_pct: number } | null {
	const span = clampedSpan(contract, window, today);
	if (!span) return null;
	// Day cells, not gaps: the month columns' flex-basis is
	// `daysInMonth(month) / totalDays * 100%` (#419), so the bar's edges must
	// sit on that same cell scale — left is the cells before its first day, and
	// width is the days the stay itself covers. A gap scale (`total - 1`,
	// `days - 1`) drew every bar one day short of the column borders it covers
	// whenever the window spans unequal months (Nov 30 · Des 31 · Jan 31):
	// Yuliana Sari Nov–Des and Putri Ayu Okt–Nov read shorter than their days.
	const total = daysInclusive(window.from, window.to);
	const left_pct = ((daysInclusive(window.from, span.start) - 1) / total) * 100;
	const width_pct = (daysInclusive(span.start, span.end) / total) * 100;
	return { left_pct, width_pct };
}

/**
 * Visual state of a bar relative to today: upcoming, currently occupied, or over.
 *
 * A closed stay is the only one that reads `ended`. An open stay runs today whatever
 * its end date says, so it stays `active`; `isPastEnd()` tells the reader that the
 * agreed end date has passed (#397).
 */
export function barState(
	contract: { start_date: string; end_date: string | null; active: boolean },
	today: string,
): TimelineBarState {
	if (contract.start_date > today) return "upcoming";
	if (!contract.active) return "ended";
	return "active";
}

/** An open stay whose agreed end date has passed: the room is held past its plan. */
export function isPastEnd(contract: { end_date: string | null; active: boolean }, today: string): boolean {
	return contract.active && contract.end_date !== null && contract.end_date < today;
}

export type TimelineBar = {
	contract_id: string;
	renter_name: string;
	monthly_rent: number;
	/** Stay clamped to the window — what the bar actually shows. */
	start: string;
	end: string;
	/** The stay's real start (check-in), even when the bar is cut on the left:
	 * the first bill's cycle anchors here, so a partial payment's green share
	 * stays a fraction of the FULL cycle, not of the visible days. */
	contract_start: string;
	/** The stay's own end, before the window clamps it: the day the owner recorded
	 * for a closed stay, the plan of an open one. Null while an open stay still
	 * runs (no recorded end, or its plan lies before today) - the hover card then
	 * says the stay is ongoing instead of naming a day the stay never ends on. */
	stay_end?: string | null;
	left_pct: number;
	width_pct: number;
	state: TimelineBarState;
	/** The contract has no end date (the hover card labels it "Indefinite"). */
	indefinite: boolean;
	/** An open stay past its agreed end date: the room is held past its plan (#397). */
	past_end: boolean;
	/** The stay began before the visible window, so the bar is cut on the left. */
	continues_start: boolean;
	/** The stay runs past the visible window (indefinite or later checkout). */
	continues_end: boolean;
};

export type TimelineRow = {
	room_id: string;
	room_name: string;
	building_name: string;
	location_name: string;
	/**
	 * A contract holds the room today. It comes from the contracts, so the status holds even
	 * when the window draws no bar for it; without it the bars decide.
	 */
	occupied_now?: boolean;
	bars: TimelineBar[];
};

/** A room is vacant now when no contract of the room holds it today. */
export function isVacantNow(row: TimelineRow): boolean {
	return !(row.occupied_now ?? row.bars.some((bar) => bar.state === "active"));
}

export type RoomStatus = "active" | "vacant";

/**
 * The room's status today, for the row's left-border strip: occupied while a
 * contract is running today, otherwise vacant — a stay that already ended
 * leaves the room empty today, and a room only booked for later is still
 * empty too.
 */
export function roomStatus(row: TimelineRow): RoomStatus {
	return isVacantNow(row) ? "vacant" : "active";
}

/**
 * Share of the group's rooms with a contract running today — shown on the
 * location and building header rows as "pct (occupied/total)".
 */
export function occupancy(rows: TimelineRow[]): { occupied: number; total: number; pct: number } {
	const total = rows.length;
	const occupied = rows.filter((row) => roomStatus(row) === "active").length;
	return { occupied, total, pct: total === 0 ? 0 : Math.round((occupied / total) * 100) };
}

/** One hover target per billing: consecutive slices of the same bill merged,
 * with each color slice's offset/width re-based to percentages of the zone. */
export type BarSegmentZone = {
	left_pct: number;
	width_pct: number;
	kind: BarSegmentKind;
	cycle_start: string;
	cycle_end: string;
	bill: BarSegmentBill | null;
	pieces: { kind: BarSegmentKind; left: number; width: number }[];
};

export function segmentZones(segments: BarSegment[]): BarSegmentZone[] {
	const groups: BarSegment[][] = [];
	for (const seg of segments) {
		const last = groups.at(-1);
		if (last && last[0].bill?.period === seg.bill?.period) last.push(seg);
		else groups.push([seg]);
	}
	return groups.map((group) => {
		const first = group[0];
		const lastSlice = group.at(-1);
		const left = first.left_pct;
		const width = lastSlice === undefined ? first.width_pct : lastSlice.left_pct + lastSlice.width_pct - left;
		return {
			left_pct: left,
			width_pct: width,
			kind: first.kind,
			cycle_start: first.cycle_start,
			cycle_end: first.cycle_end,
			bill: first.bill,
			pieces: group.map((seg) => ({
				kind: seg.kind,
				left: width > 0 ? ((seg.left_pct - left) / width) * 100 : 0,
				width: width > 0 ? (seg.width_pct / width) * 100 : 0,
			})),
		};
	});
}

export type BarSegmentKind = "paid" | "overdue" | "pending";

/**
 * One slice of a bar, per billing cycle:
 * - `paid`: the cycle's bill is fully paid — green.
 * - `overdue`: the bill is due and partially open — `paid_pct` green, the
 *   rest red (the tenant's tunggakan for that cycle).
 * - `pending`: no bill yet, or one that is not due yet — `paid_pct` green
 *   (what has been paid in advance) over white.
 * A payment covers the stay from its billing date to the next one: bill M
 * runs from its due date (from the check-in for the first bill) to the next
 * bill's due date, so segment lengths follow the tenant's own billing cycle
 * rather than calendar months. Positions are percentages of the bar's own
 * width, so the segments stack inside the bar element.
 */
/** The bill a cycle's slice belongs to, for the slice's hover card. */
export type BarSegmentBill = Pick<TimelineBill, "period" | "status" | "amount" | "balance" | "due_date">;

export type BarSegment = {
	left_pct: number;
	width_pct: number;
	kind: BarSegmentKind;
	paid_pct: number;
	/** The dates this cycle's bill covers, shown on hover ("10 Nov – 10 Des"). */
	cycle_start: string;
	cycle_end: string;
	/** The cycle's bill, or null for a stretch no bill covers yet. */
	bill: BarSegmentBill | null;
};

/** Same day one month later, clamped to the target month's length (Jan 31 → Feb 28). */
function dayAfter(date: string): string {
	const d = new Date(Date.parse(`${date}T00:00:00`) + 86_400_000);
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

/** The period after `period` ("2026-11" → "2026-12"). */
function nextPeriodOf(period: string): string {
	const [y, m] = period.split("-").map(Number);
	return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Same day one month later, clamped to the target month's length (Jan 31 → Feb 28). */
function nextDueDate(date: string): string {
	const [y, m, d] = date.split("-").map(Number);
	const ny = m === 12 ? y + 1 : y;
	const nm = m === 12 ? 1 : m + 1;
	const day = Math.min(d, new Date(ny, nm, 0).getDate());
	return `${ny}-${String(nm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function barSegments(
	bar: { start: string; end: string; contract_start?: string },
	/** The one contract's bills — filter by contract_id before calling. */
	contractBills: TimelineBill[],
	today: string,
): BarSegment[] {
	// Segments are half-open [from, to): widths come from date differences, so
	// adjacent cycles never overlap by a day.
	const startMs = Date.parse(`${bar.start}T00:00:00`);
	const endExcl = dayAfter(bar.end);
	const spanMs = Date.parse(`${endExcl}T00:00:00`) - startMs;
	const leftPct = (date: string) => ((Date.parse(`${date}T00:00:00`) - startMs) / spanMs) * 100;
	const widthPct = (from: string, toExcl: string) =>
		((Date.parse(`${toExcl}T00:00:00`) - Date.parse(`${from}T00:00:00`)) / spanMs) * 100;

	type Raw = {
		from: string;
		to: string;
		kind: BarSegmentKind;
		paid_pct: number;
		cycle_start: string;
		cycle_end: string;
		bill: BarSegmentBill | null;
	};
	const raw: Raw[] = [];
	const push = (
		from: string,
		toExcl: string,
		kind: BarSegmentKind,
		paid_pct: number,
		cycle: { start: string; end: string; bill: BarSegmentBill | null },
	) => {
		if (Date.parse(`${toExcl}T00:00:00`) > Date.parse(`${from}T00:00:00`))
			raw.push({
				from,
				to: toExcl,
				kind,
				paid_pct,
				cycle_start: cycle.start,
				cycle_end: cycle.end,
				bill: cycle.bill,
			});
	};
	const pushPending = (
		from: string,
		toExcl: string,
		cycle: { start: string; end: string; bill: BarSegmentBill | null } = {
			start: from,
			end: toExcl,
			bill: null,
		},
	) => push(from, toExcl, "pending", 0, cycle);

	// A payment covers the stay from its billing date to the next one: the bill
	// of month M (due on the check-in's anchor day inside M) runs from that due
	// date — from the check-in itself for the first bill — to the next bill's
	// due date, and the last bill runs one full cycle. The paid share is a
	// fraction of the FULL cycle; only afterwards is the cycle clipped to the
	// chart, so a cycle continuing past the window paints its visible part in
	// the right color instead of reading as cut off at the edge. The first
	// cycle anchors on the stay's REAL start (`contract_start`), never the
	// window-clipped `bar.start`: anchoring on the clip would re-apply the
	// paid percentage to just the visible days (an 80%-paid Dec 5 – Jan 5 bill
	// shown through a Jan window went 80/20 green/red on its four visible days
	// instead of all red).
	const sorted = [...contractBills].toSorted(
		(a, b) => a.due_date.localeCompare(b.due_date) || a.period.localeCompare(b.period),
	);
	let cursor = bar.start;
	for (let i = 0; i < sorted.length; i++) {
		const bill = sorted[i];
		const next = sorted[i + 1];
		const chained = next !== undefined && next.period === nextPeriodOf(bill.period);
		const cycleStart = i === 0 ? (bar.contract_start ?? bar.start) : bill.due_date;
		// A bill that starts on the day the stay ends is not that day's bill: the leaving
		// day belongs to the cycle that holds it, so the previous cycle keeps it (#411).
		if (i > 0 && cycleStart >= bar.end && cursor >= bar.end) continue;
		const cycleEnd = chained ? next.due_date : nextDueDate(bill.due_date);
		if (cycleEnd <= cursor) continue; // cycle entirely covered or before the bar
		const from = cycleStart > cursor ? cycleStart : cursor;
		const to = cycleEnd < endExcl ? cycleEnd : endExcl;
		if (from >= to) continue;
		if (from > cursor) pushPending(cursor, from); // unbilled gap

		const amount = Number(bill.amount);
		const balance = Number(bill.balance);
		const paid_pct = amount > 0 ? Math.max(0, Math.min(100, (1 - balance / amount) * 100)) : 100;
		const cycle = {
			start: cycleStart,
			end: cycleEnd,
			bill: {
				period: bill.period,
				status: bill.status,
				amount: Number(bill.amount),
				balance: Number(bill.balance),
				due_date: bill.due_date,
			},
		};
		if (bill.status === "paid" || paid_pct >= 100) {
			push(from, to, "paid", 100, cycle);
		} else {
			// The paid share opens the cycle; the tunggakan (already due) or the
			// waiting stretch (not due yet) follows. Place the boundary on the
			// full cycle, then clip both pieces to the chart.
			const DAY = 86_400_000;
			const cycleDays = (Date.parse(`${cycleEnd}T00:00:00`) - Date.parse(`${cycleStart}T00:00:00`)) / DAY;
			const greenDays = Math.round((paid_pct / 100) * cycleDays);
			const boundary = new Date(Date.parse(`${cycleStart}T00:00:00`) + greenDays * DAY);
			const greenEnd = `${boundary.getFullYear()}-${String(boundary.getMonth() + 1).padStart(2, "0")}-${String(boundary.getDate()).padStart(2, "0")}`;
			push(from, greenEnd < to ? greenEnd : to, "paid", 100, cycle);
			const restFrom = greenEnd > from ? greenEnd : from;
			push(restFrom, to, bill.due_date > today ? "pending" : "overdue", 0, cycle);
		}
		cursor = to;
	}
	// The bar draws through the day the stay ends, and a cycle ends there: the
	// months are half-open, and the leaving day belongs to the cycle that holds
	// it. A stretch that starts on that last day is therefore that boundary and
	// not a missing bill — no bill falls due on or after the day a stay ends
	// (#411). The last cycle keeps the day instead of opening an empty slot.
	const lastRaw = raw.at(-1);
	if (cursor < bar.end) pushPending(cursor, endExcl);
	else if (lastRaw !== undefined) lastRaw.to = endExcl;
	else pushPending(cursor, endExcl); // a stay with no bill at all

	// Merge adjacent stretches of the same color within ONE bill's cycle (a
	// cycle clipped by the bar edges), never across bills: every slice keeps
	// naming its own bill and coverage range on hover. Pieces of different
	// bills butt together in this math; the view draws the gap that
	// separates one billing from the next (#419).
	const merged: Raw[] = [];
	for (const r of raw) {
		const last = merged.at(-1);
		if (
			last &&
			last.kind === r.kind &&
			last.paid_pct === r.paid_pct &&
			last.bill?.period === r.bill?.period &&
			last.to === r.from
		)
			last.to = r.to;
		else merged.push(r);
	}
	return merged.map((r) => ({
		left_pct: leftPct(r.from),
		width_pct: widthPct(r.from, r.to),
		kind: r.kind,
		paid_pct: r.paid_pct,
		cycle_start: r.cycle_start,
		cycle_end: r.cycle_end,
		bill: r.bill,
	}));
}

/**
 * One row per room, sorted by location → building → room, with each
 * window-overlapping contract turned into a positioned bar ordered by start
 * date (so back-to-back stays of the same room stack left to right).
 */
export function timelineRows(rooms: TimelineRoom[], window: TimelineWindow, today: string): TimelineRow[] {
	return rooms
		.map((room) => ({
			room_id: room.id,
			room_name: room.name,
			building_name: room.building_name,
			location_name: room.location_name,
			// Today, not the window: a window that lies in the future shows no bar, and the
			// room still stands occupied (#419).
			occupied_now: room.contracts.some((c) => barState(c, today) === "active"),
			bars: room.contracts
				.filter((c) => overlapsBar(c, window, today))
				.map((c) => {
					const span = clampedSpan(c, window, today);
					if (!span) return null;
					const geometry = barGeometry(c, window, today);
					return {
						contract_id: c.id,
						renter_name: c.renter_name,
						monthly_rent: c.monthly_rent,
						start: span.start,
						end: span.end,
						contract_start: c.start_date,
						// The stay's own end, not the window-clipped one: a closed stay names
						// its leaving day and an open one its plan, while a stay that still
						// runs stays null - the hover card must not name a day the stay does
						// not end on (#419).
						stay_end: !c.active
							? (c.checked_out_on ?? c.end_date ?? null)
							: c.end_date !== null && c.end_date >= today
								? c.end_date
								: null,
						left_pct: geometry?.left_pct ?? 0,
						width_pct: geometry?.width_pct ?? 0,
						state: barState(c, today),
						indefinite: c.end_date === null,
						past_end: isPastEnd(c, today),
						continues_start: c.start_date < window.from,
						continues_end: barContinuesEnd(c, window, today),
					};
				})
				.filter((bar) => bar !== null)
				.toSorted((a, b) => a.left_pct - b.left_pct),
		}))
		.toSorted(
			(a, b) =>
				a.location_name.localeCompare(b.location_name) ||
				a.building_name.localeCompare(b.building_name) ||
				a.room_name.localeCompare(b.room_name),
		);
}
