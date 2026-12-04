// Occupancy timeline (issue #246): pure helpers that turn contracts into
// Gantt-style bars over a rolling month window. All date math works on
// YYYY-MM-DD strings and YYYY-MM period keys, in the local timezone — the same
// convention as `bills.ts`. Rendering lives in the timeline component; this
// module stays testable without a database.

export type TimelineBarState = "active" | "ended" | "upcoming";

export type TimelineContract = {
	id: string;
	renter_name: string;
	start_date: string;
	end_date: string | null;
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

/** Indonesian short month names for the timeline header (end-user facing). */
const MONTH_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;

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

/** "2026-12" → "Des 2026" (Indonesian, for the column headers). */
export function monthLabel(period: string): string {
	const [y, m] = period.split("-").map(Number);
	return `${MONTH_SHORT_ID[m - 1] ?? period} ${y}`;
}

/** "2026-12-05" → "5 Des 2026" (Indonesian, for tooltips). */
export function dateLabel(date: string): string {
	const [y, m, d] = date.split("-").map(Number);
	return `${d} ${MONTH_SHORT_ID[m - 1] ?? m} ${y}`;
}

/** Move a YYYY-MM period by whole months, across year boundaries. */
export function shiftMonth(period: string, months: number): string {
	return shiftPeriod(period, months);
}

/**
 * Horizontal position of today inside the window as a percentage (centered on
 * its own day column), or null when today lies outside the window.
 */
export function todayPct(window: TimelineWindow, today: string): number | null {
	if (today < window.from || today > window.to) return null;
	const total = daysInclusive(window.from, window.to);
	return ((daysInclusive(window.from, today) - 0.5) / total) * 100;
}

/** Inclusive overlap between the stay and the window; an open end stays open. */
export function overlapsWindow(
	contract: { start_date: string; end_date: string | null },
	from: string,
	to: string,
): boolean {
	return contract.start_date <= to && (contract.end_date === null || contract.end_date >= from);
}

/** Days between two YYYY-MM-DD dates, inclusive. */
function daysInclusive(from: string, to: string): number {
	const a = Date.parse(`${from}T00:00:00`);
	const b = Date.parse(`${to}T00:00:00`);
	return Math.round((b - a) / 86_400_000) + 1;
}

/**
 * Bar position as percentages of the window width, clamped to the window.
 * Returns null when the stay does not overlap the window at all.
 */
export function barGeometry(
	contract: { start_date: string; end_date: string | null },
	window: TimelineWindow,
): { left_pct: number; width_pct: number } | null {
	if (!overlapsWindow(contract, window.from, window.to)) return null;
	const total = daysInclusive(window.from, window.to);
	const start = contract.start_date < window.from ? window.from : contract.start_date;
	const end = contract.end_date === null || contract.end_date > window.to ? window.to : contract.end_date;
	const left_pct = (daysInclusive(window.from, start) - 1) / total;
	const width_pct = daysInclusive(start, end) / total;
	return { left_pct: left_pct * 100, width_pct: width_pct * 100 };
}

/** Visual state of a bar relative to today: upcoming, currently occupied, or over. */
export function barState(
	contract: { start_date: string; end_date: string | null; active: boolean },
	today: string,
): TimelineBarState {
	if (contract.start_date > today) return "upcoming";
	if (!contract.active || (contract.end_date !== null && contract.end_date < today)) return "ended";
	return "active";
}

export type TimelineBar = {
	contract_id: string;
	renter_name: string;
	monthly_rent: number;
	/** Stay clamped to the window — what the bar actually shows. */
	start: string;
	end: string;
	left_pct: number;
	width_pct: number;
	state: TimelineBarState;
};

export type TimelineRow = {
	room_id: string;
	room_name: string;
	building_name: string;
	location_name: string;
	bars: TimelineBar[];
};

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
			bars: room.contracts
				.filter((c) => overlapsWindow(c, window.from, window.to))
				.map((c) => {
					const geometry = barGeometry(c, window);
					const start = c.start_date < window.from ? window.from : c.start_date;
					const end = c.end_date === null || c.end_date > window.to ? window.to : c.end_date;
					return {
						contract_id: c.id,
						renter_name: c.renter_name,
						monthly_rent: c.monthly_rent,
						start,
						end,
						left_pct: geometry?.left_pct ?? 0,
						width_pct: geometry?.width_pct ?? 0,
						state: barState(c, today),
					};
				})
				.toSorted((a, b) => a.left_pct - b.left_pct),
		}))
		.toSorted(
			(a, b) =>
				a.location_name.localeCompare(b.location_name) ||
				a.building_name.localeCompare(b.building_name) ||
				a.room_name.localeCompare(b.room_name),
		);
}
