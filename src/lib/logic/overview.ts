// Pure dashboard logic — no Supabase I/O. Keeps the "as of a month" rules in
// one testable place: occupancy, arrears and contracts can be evaluated for the
// selected period instead of only the live state.

export type RoomStatus = "available" | "upcoming" | "occupied" | "maintenance";

export interface OverviewRoom {
	id: string;
	status: RoomStatus;
	location: string | null;
	building: string | null;
}

export interface OverviewContract {
	room_id: string;
	start_date: string;
	end_date: string | null;
	/** The day the stay really ended. Null while it runs (#390). */
	checked_out_on?: string | null;
	active: boolean;
}

/** Last calendar day of a YYYY-MM period, as YYYY-MM-DD. */
export function periodEndDate(period: string): string {
	const [y, m] = period.split("-").map(Number);
	const lastDay = new Date(y, m, 0).getDate(); // day 0 of next month
	return `${period}-${String(lastDay).padStart(2, "0")}`;
}

/**
 * The last day the stay really covers: the recorded close, else the plan (#390).
 * A stay closed before its planned end date therefore stops counting in the month
 * it left, and the plan stays readable on the row.
 */
export function effectiveEndDate(c: { end_date: string | null; checked_out_on?: string | null }): string | null {
	return c.checked_out_on ?? c.end_date;
}

/** A contract counts for a month when it covers at least one day of it. */
export function contractCoversPeriod(
	c: { start_date: string; end_date: string | null; checked_out_on?: string | null },
	period: string,
): boolean {
	const end = effectiveEndDate(c);
	return c.start_date <= periodEndDate(period) && (end === null || end >= `${period}-01`);
}

export function contractsForPeriod<
	T extends { start_date: string; end_date: string | null; checked_out_on?: string | null },
>(contracts: T[], period: string): T[] {
	return contracts.filter((c) => contractCoversPeriod(c, period));
}

export function occupiedRoomIds(contracts: OverviewContract[], period: string): string[] {
	return [...new Set(contracts.filter((c) => contractCoversPeriod(c, period)).map((c) => c.room_id))];
}

type StayRow = { start_date: string; end_date: string | null; checked_out_on?: string | null; active: boolean };

/**
 * A stay that passed its end date and nobody closed: it holds a room now (#391).
 * The space it occupies is real, so it is not a matter of which month is on screen.
 */
export function holdsRoomPastEnd(c: { end_date: string | null; active: boolean }, asOf: string): boolean {
	return c.active && expiryFlag(c.end_date, asOf) === "ended";
}

/**
 * The rows a month shows. A month lists the stays that cover it, and it also lists a
 * stay that is still open past its end date: that row answers "this room cannot be let"
 * and it would be invisible in every month it does not cover (#391).
 */
export function rowsForMonth<T extends StayRow>(contracts: T[], period: string, asOf: string): T[] {
	return contracts.filter((c) => contractCoversPeriod(c, period) || holdsRoomPastEnd(c, asOf));
}

/**
 * The badge of a row. A closed stay needs nothing, so it carries none; an open stay
 * carries the days it has left, counted against today and not against the month on
 * screen (#391).
 */
export function badgeFor(c: { end_date: string | null; active: boolean }, asOf: string): ExpiryFlag | null {
	if (!c.active) return null;
	return expiryFlag(c.end_date, asOf);
}

export interface OccupancyGroup {
	name: string;
	occupied: number;
	total: number;
}

export interface OccupancySummary {
	total: number;
	occupied: number;
	pct: number;
	byLocation: OccupancyGroup[];
	byBuilding: OccupancyGroup[];
}

function group(rooms: OverviewRoom[], occupied: Set<string>, key: "location" | "building"): OccupancyGroup[] {
	const map = new Map<string, OccupancyGroup>();
	for (const room of rooms) {
		const name = room[key];
		if (!name) continue;
		const entry = map.get(name) ?? { name, occupied: 0, total: 0 };
		entry.total += 1;
		if (occupied.has(room.id)) entry.occupied += 1;
		map.set(name, entry);
	}
	return [...map.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

/**
 * Occupancy for a set of occupied room ids (derived from contracts for a month,
 * or from the live room status for all time).
 */
export function summarizeOccupancy(rooms: OverviewRoom[], occupiedIds: string[]): OccupancySummary {
	const occupied = new Set(occupiedIds);
	const occupiedCount = rooms.filter((r) => occupied.has(r.id)).length;
	return {
		total: rooms.length,
		occupied: occupiedCount,
		pct: rooms.length === 0 ? 0 : Math.round((occupiedCount / rooms.length) * 100),
		byLocation: group(rooms, occupied, "location"),
		byBuilding: group(rooms, occupied, "building"),
	};
}

export type ExpiryFlag = 30 | 60 | "ended" | "indefinite";

/**
 * Expiry flag measured from the end of the selected period: already over by
 * then ("ended"), ends within 30/60 days, indefinite, or no flag.
 */
export function expiryFlag(endDate: string | null, asOf: string): ExpiryFlag | null {
	if (!endDate) return "indefinite";
	const days = Math.ceil((new Date(endDate).getTime() - new Date(asOf).getTime()) / 86400000);
	if (days < 0) return "ended";
	if (days <= 30) return 30;
	if (days <= 60) return 60;
	return null;
}

/** Sort key: ended first (needs action), then soonest end date, indefinite last. */
export function expiryWeight(flag: ExpiryFlag | null): number {
	if (flag === "ended") return 0;
	if (flag === 30) return 1;
	if (flag === 60) return 2;
	if (flag === null) return 3;
	return 4;
}

/**
 * Cash carried into the selected month: every payment minus every expense booked
 * strictly before it, plus every balance adjustment before it. Negative when
 * the months before it spent more than they took in.
 */
export function previousBalance(incomeBefore: number, expensesBefore: number, adjustmentsBefore = 0): number {
	return incomeBefore - expensesBefore + adjustmentsBefore;
}

/** Cash position at the end of the month: what was carried in plus the month's net. */
export function balanceAfter(previous: number, net: number): number {
	return previous + net;
}

/** Dashboard cards show this many rows before the list scrolls inside the card. */
export const DASHBOARD_LIST_ROWS = 5;

/** Row height used by the dashboard list cards, in rem (h-14); the scroll cap is this × DASHBOARD_LIST_ROWS. */
export const DASHBOARD_ROW_REM = 3.5;

/** Rows hidden behind the scroll cap; 0 when the whole list fits. */
export function overflowRowCount(total: number, cap: number = DASHBOARD_LIST_ROWS): number {
	return Math.max(0, total - cap);
}

/**
 * Arrears card order: oldest due date first, so the longest overdue debt is at
 * the top, then renter name to keep rows stable.
 */
export function sortDueRows<T extends { due_date: string; renter: string }>(rows: T[]): T[] {
	return rows.toSorted((a, b) => a.due_date.localeCompare(b.due_date) || a.renter.localeCompare(b.renter));
}

/**
 * Sum of past-due balances per contract. Only `arrears` bills count: a bill
 * inside the incoming window is not overdue yet and never inflates a contract's
 * arrears figure.
 */
export function arrearsByContract(
	bills: { contract_id: string | null; due_stage: string; balance: number }[],
): Map<string, number> {
	const totals = new Map<string, number>();
	for (const bill of bills) {
		if (bill.due_stage !== "arrears" || !bill.contract_id) continue;
		totals.set(bill.contract_id, (totals.get(bill.contract_id) ?? 0) + Number(bill.balance));
	}
	return totals;
}

/**
 * Contracts card order: highest arrears first (who owes most), then the expiry
 * flag so the 30d / 60d / ended badges still surface the contracts that need
 * action.
 */
export function sortContractRows<T extends { arrears: number; flag: ExpiryFlag | null; end_date: string | null }>(
	rows: T[],
): T[] {
	return rows.toSorted(
		(a, b) =>
			b.arrears - a.arrears ||
			expiryWeight(a.flag) - expiryWeight(b.flag) ||
			(a.end_date ?? "9999-12-31").localeCompare(b.end_date ?? "9999-12-31"),
	);
}
