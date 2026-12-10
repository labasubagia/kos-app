import { describe, expect, it } from "vitest";
import {
	barEndDate,
	barGeometry,
	barSegments,
	barState,
	billingSummary,
	dateLabel,
	isPastEnd,
	isVacantNow,
	monthLabel,
	monthWindow,
	nameColumnPx,
	occupancy,
	segmentZones,
	paymentState,
	roomStatus,
	overlapsBar,
	shiftMonth,
	timelineRows,
	todayPct,
	type TimelineBar,
	type TimelineBill,
	type TimelineRoom,
	type TimelineRow,
} from "$lib/logic/timeline";

// December 2026 has 31 days; used as the fixed test window throughout.
const DEC = monthWindow("2026-12", 0, 0);

describe("monthWindow", () => {
	it("builds a symmetric window around the anchor month", () => {
		const w = monthWindow("2026-12", 3, 3);
		expect(w.months).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
		expect(w.from).toBe("2026-09-01");
		expect(w.to).toBe("2027-03-31");
	});

	it("rolls over the year boundary", () => {
		const w = monthWindow("2027-01", 1, 1);
		expect(w.months).toEqual(["2026-12", "2027-01", "2027-02"]);
		expect(w.from).toBe("2026-12-01");
		expect(w.to).toBe("2027-02-28");
	});

	it("handles a single-month window including leap years", () => {
		expect(monthWindow("2026-12", 0, 0).to).toBe("2026-12-31");
		expect(monthWindow("2028-02", 0, 0).to).toBe("2028-02-29");
	});
});

// Module-scope helpers (unicorn/consistent-function-scoping): they capture
// nothing from their describe block.
const contract = (start_date: string, end_date: string | null, active = false) => ({
	start_date,
	end_date,
	active,
});

const vacantRoom = (id: string, name: string, building: string, location: string): TimelineRoom => ({
	id,
	name,
	building_name: building,
	location_name: location,
	contracts: [],
});

describe("overlapsBar", () => {
	const today = "2026-12-05";

	it("matches a stay fully inside the window", () => {
		expect(overlapsBar(contract("2026-12-05", "2026-12-20"), DEC, today)).toBe(true);
	});

	it("matches a stay that started before and ends inside", () => {
		expect(overlapsBar(contract("2026-10-01", "2026-12-10"), DEC, today)).toBe(true);
	});

	it("matches an open-ended stay that started before the window", () => {
		expect(overlapsBar(contract("2026-06-01", null), DEC, today)).toBe(true);
	});

	it("matches a stay that starts inside and ends after the window", () => {
		expect(overlapsBar(contract("2026-12-20", "2027-06-30"), DEC, today)).toBe(true);
	});

	it("rejects a closed stay that ended before the window", () => {
		expect(overlapsBar(contract("2026-01-01", "2026-11-30"), DEC, today)).toBe(false);
	});

	it("keeps an open stay past its plan in a window that starts after it (#397)", () => {
		expect(overlapsBar(contract("2026-01-01", "2026-11-30", true), DEC, today)).toBe(true);
	});

	it("rejects a stay that starts after the window", () => {
		expect(overlapsBar(contract("2027-01-01", null), DEC, today)).toBe(false);
	});

	it("treats the window bounds as inclusive", () => {
		expect(overlapsBar(contract("2026-01-01", "2026-12-01"), DEC, today)).toBe(true);
		expect(overlapsBar(contract("2026-12-31", "2027-03-01"), DEC, today)).toBe(true);
	});
});

describe("barGeometry", () => {
	it("spans the full window for a stay covering the whole month", () => {
		const bar = barGeometry({ start_date: "2026-12-01", end_date: "2026-12-31", active: true }, DEC, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("positions a mid-month stay by day offsets", () => {
		const bar = barGeometry({ start_date: "2026-12-10", end_date: "2026-12-19", active: true }, DEC, "2026-12-05");
		expect(bar?.left_pct).toBeCloseTo((9 / 31) * 100, 6);
		expect(bar?.width_pct).toBeCloseTo((10 / 31) * 100, 6);
	});

	it("continues an indefinite stay to the window end (user decision, round five)", () => {
		const bar = barGeometry({ start_date: "2026-11-01", end_date: null, active: true }, DEC, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("draws a not-yet-started indefinite stay from its start date", () => {
		const bar = barGeometry({ start_date: "2026-12-15", end_date: null, active: true }, DEC, "2026-12-05");
		expect(bar?.left_pct).toBeCloseTo((14 / 31) * 100, 6);
		expect(bar?.width_pct).toBeCloseTo((17 / 31) * 100, 6);
	});

	it("clamps a bounded stay that started before the window", () => {
		const bar = barGeometry({ start_date: "2026-10-01", end_date: "2026-12-10", active: true }, DEC, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: (10 / 31) * 100 });
	});

	it("ignores today for a bounded stay that ends after it", () => {
		const bar = barGeometry({ start_date: "2026-12-01", end_date: "2027-02-28", active: true }, DEC, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("returns null for a stay entirely outside the window", () => {
		// Closed, so the bar stops at its end date and the window is past it. An open stay
		// past its end date still runs today: the cases of #397 below read that shape.
		expect(
			barGeometry({ start_date: "2026-01-01", end_date: "2026-11-30", active: false }, DEC, "2026-12-05"),
		).toBeNull();
		expect(barGeometry({ start_date: "2027-02-01", end_date: null, active: true }, DEC, "2026-12-05")).toBeNull();
	});
});

describe("a closed stay ends on its leaving day (#417)", () => {
	// `end_date` is the plan and `checked_out_on` is the day the stay really ended. The
	// days between them belong to no stay, so no bill can cover them and the bar must
	// not draw them.
	const PLAN = "2027-01-28";

	it("ends the bar on the leaving day, not on the plan", () => {
		const left = { start_date: "2026-12-01", end_date: PLAN, checked_out_on: "2026-12-05", active: false };
		expect(barEndDate(left, DEC, "2026-12-10")).toBe("2026-12-05");
		const bar = barGeometry(left, DEC, "2026-12-10");
		expect(bar).toEqual({ left_pct: 0, width_pct: (5 / 31) * 100 });
	});

	it("follows the plan when the stay ended on it", () => {
		const onPlan = { start_date: "2026-12-01", end_date: "2026-12-05", checked_out_on: "2026-12-05", active: false };
		expect(barEndDate(onPlan, DEC, "2026-12-10")).toBe("2026-12-05");
	});

	it("leaves no empty slot after the leaving day", () => {
		const stay = { start_date: "2026-11-25", end_date: PLAN, checked_out_on: "2026-12-05", active: false };
		const bar = timelineRows(
			[
				{
					id: "r1",
					name: "E-104",
					building_name: "Gedung E",
					location_name: "Demo Pusat",
					contracts: [{ id: "c1", renter_name: "Yuliana Sari", monthly_rent: 750000, ...stay }],
				},
			],
			DEC,
			"2026-12-10",
		)[0].bars[0];
		expect(bar.end).toBe("2026-12-05");
		const segments = barSegments(
			bar,
			[bill({ period: "2026-11", amount: 750000, balance: 0, status: "paid", due_date: "2026-11-25" })],
			"2026-12-10",
		);
		expect(segments.map((s) => s.bill === null)).toEqual([false]);
		expect(segments.reduce((sum, seg) => sum + seg.width_pct, 0)).toBeCloseTo(100, 6);
	});
});

describe("barGeometry — indefinite stays continue", () => {
	// User decision (round five): an open-ended contract continues through the
	// window in both directions — no today cap, no vacancy gap when navigating.
	const FEB = monthWindow("2027-02", 0, 0);

	it("projects an indefinite stay across a fully-future window", () => {
		const bar = barGeometry({ start_date: "2026-11-01", end_date: null, active: true }, FEB, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("spans the whole window when it contains today", () => {
		const bar = barGeometry({ start_date: "2026-11-01", end_date: null, active: true }, DEC, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("renders a checked-out indefinite stay across the window as history", () => {
		const bar = barGeometry({ start_date: "2026-11-01", end_date: null, active: false }, FEB, "2026-12-05");
		expect(bar).toEqual({ left_pct: 0, width_pct: 100 });
	});

	it("renders a future indefinite booking from its start date", () => {
		const bar = barGeometry({ start_date: "2027-02-10", end_date: null, active: true }, FEB, "2026-12-05");
		expect(bar?.left_pct).toBeCloseTo((9 / 28) * 100, 6);
		expect(bar?.width_pct).toBeCloseTo((19 / 28) * 100, 6);
	});
});

describe("barState", () => {
	const today = "2026-12-05";

	it("is active when today falls inside the stay", () => {
		expect(barState({ start_date: "2026-11-01", end_date: null, active: true }, today)).toBe("active");
		expect(barState({ start_date: "2026-12-01", end_date: "2026-12-20", active: true }, today)).toBe("active");
	});

	it("is upcoming when the stay starts after today", () => {
		expect(barState({ start_date: "2027-01-01", end_date: null, active: true }, today)).toBe("upcoming");
	});

	it("stays active past its end date while the contract is open (#397)", () => {
		// The renter is still in the room: the plan ran out, the stay did not.
		expect(barState({ start_date: "2026-10-01", end_date: "2026-11-30", active: true }, today)).toBe("active");
	});

	it("is ended only when the contract is closed", () => {
		expect(barState({ start_date: "2026-10-01", end_date: "2026-11-30", active: false }, today)).toBe("ended");
	});

	it("is ended when the contract was checked out, even with a future end_date", () => {
		expect(barState({ start_date: "2026-11-01", end_date: "2026-12-10", active: false }, today)).toBe("ended");
	});
});

describe("isPastEnd (#397)", () => {
	const today = "2026-12-05";
	it("is true for an open stay whose agreed end date passed", () => {
		expect(isPastEnd({ end_date: "2026-11-30", active: true }, today)).toBe(true);
	});
	it("is false for a closed stay, because the bar says Checked out", () => {
		expect(isPastEnd({ end_date: "2026-11-30", active: false }, today)).toBe(false);
	});
	it("is false while the plan still runs, and for an open-ended stay", () => {
		expect(isPastEnd({ end_date: "2026-12-05", active: true }, today)).toBe(false);
		expect(isPastEnd({ end_date: null, active: true }, today)).toBe(false);
	});
});

describe("the bar of an open stay past its end date (#397)", () => {
	const today = "2026-12-05";
	const held = { start_date: "2026-10-01", end_date: "2026-11-30", active: true };

	it("runs to today, so the current month is not blank", () => {
		const bar = barGeometry(held, DEC, today);
		expect(bar, "the bar covers the window").not.toBeNull();
		// From the first day of the window to today: five days of December.
		expect(bar?.left_pct).toBe(0);
		expect(bar?.width_pct).toBeCloseTo((5 / 31) * 100, 6);
	});
	it("keeps the room out of the vacant list", () => {
		const row = {
			room_id: "r1",
			room_name: "F-106",
			building_name: "F",
			location_name: "L",
			bars: [
				{
					contract_id: "c1",
					renter_name: "Bambang",
					monthly_rent: 750000,
					start: "2026-10-01",
					end: today,
					contract_start: "2026-10-01",
					left_pct: 0,
					width_pct: 16,
					state: barState(held, today) as "active",
					indefinite: false,
					past_end: true,
					continues_start: false,
					continues_end: false,
				},
			],
		};
		expect(isVacantNow(row)).toBe(false);
	});
	it("stops a closed stay at its end date", () => {
		const closed = { ...held, active: false };
		const bar = barGeometry(closed, DEC, today);
		expect(bar, "a closed stay that ended before the window has no bar").toBeNull();
	});
});

describe("monthLabel", () => {
	it("formats Indonesian short month labels", () => {
		expect(monthLabel("2026-12")).toBe("Des 2026");
		expect(monthLabel("2027-01")).toBe("Jan 2027");
		expect(monthLabel("2027-03")).toBe("Mar 2027");
	});
});

describe("dateLabel", () => {
	it("formats a date as day + Indonesian short month + year", () => {
		expect(dateLabel("2026-12-05")).toBe("5 Des 2026");
		expect(dateLabel("2027-01-28")).toBe("28 Jan 2027");
	});
});

describe("shiftMonth", () => {
	it("steps a period forward and backward across the year boundary", () => {
		expect(shiftMonth("2026-12", 1)).toBe("2027-01");
		expect(shiftMonth("2027-01", -1)).toBe("2026-12");
		expect(shiftMonth("2026-12", -12)).toBe("2025-12");
	});
});

describe("todayPct", () => {
	const win = monthWindow("2026-12", 0, 0);

	it("places today at its day offset inside the window", () => {
		// Day 5 of 31, centered on its own column.
		expect(todayPct(win, "2026-12-05")).toBeCloseTo((4.5 / 31) * 100, 6);
	});

	it("returns null when today is outside the window", () => {
		expect(todayPct(win, "2026-11-30")).toBeNull();
		expect(todayPct(win, "2027-01-01")).toBeNull();
	});
});

const bill = (
	over: Partial<TimelineBill> & Pick<TimelineBill, "period" | "amount" | "balance" | "status">,
): TimelineBill => ({
	contract_id: "c1",
	due_date: "2026-01-01",
	...over,
});

describe("billingSummary", () => {
	it("sums open bills as arrears and picks the current period's bill", () => {
		const bills = [
			bill({ contract_id: "c1", period: "2026-10", amount: 500000, balance: 500000, status: "unpaid" }),
			bill({ contract_id: "c1", period: "2026-11", amount: 500000, balance: 200000, status: "partial" }),
			bill({ contract_id: "c1", period: "2026-12", amount: 500000, balance: 500000, status: "unpaid" }),
			bill({ contract_id: "c2", period: "2026-12", amount: 800000, balance: 0, status: "paid" }),
		];
		const s = billingSummary(bills, "c1", "2026-12");
		expect(s.arrears_total).toBe(700000);
		expect(s.arrears_count).toBe(2);
		expect(s.paid_count).toBe(0);
		expect(s.paid_through).toBeNull();
		expect(s.current_bill).toMatchObject({ period: "2026-12", amount: 500000, balance: 500000, status: "unpaid" });
		expect(billingSummary(bills, "c2", "2026-12").arrears_total).toBe(0);
	});

	it("reports no current bill when the period has none yet", () => {
		const s = billingSummary(
			[bill({ contract_id: "c1", period: "2026-10", amount: 500000, balance: 500000, status: "unpaid" })],
			"c1",
			"2026-12",
		);
		expect(s.current_bill).toBeNull();
		expect(s.arrears_count).toBe(1);
	});

	it("counts a paid current bill as neither arrears nor outstanding", () => {
		const s = billingSummary(
			[bill({ contract_id: "c1", period: "2026-12", amount: 500000, balance: 0, status: "paid" })],
			"c1",
			"2026-12",
		);
		expect(s.arrears_total).toBe(0);
		expect(s.current_bill).toMatchObject({ status: "paid", balance: 0 });
	});
});

// Module-scope helper (unicorn/consistent-function-scoping).
const row = (bars: TimelineBar[]): TimelineRow => ({
	room_id: "r1",
	room_name: "A-1",
	building_name: "B",
	location_name: "L",
	bars,
});

describe("isVacantNow", () => {
	it("is true for a room with no bars or only ended/upcoming ones", () => {
		expect(isVacantNow(row([]))).toBe(true);
		expect(isVacantNow(row([{ state: "ended" } as TimelineBar]))).toBe(true);
		expect(isVacantNow(row([{ state: "upcoming" } as TimelineBar]))).toBe(true);
		expect(isVacantNow(row([{ state: "ended" } as TimelineBar, { state: "upcoming" } as TimelineBar]))).toBe(true);
	});

	it("is false while an active stay covers today", () => {
		expect(isVacantNow(row([{ state: "active" } as TimelineBar]))).toBe(false);
		expect(isVacantNow(row([{ state: "ended" } as TimelineBar, { state: "active" } as TimelineBar]))).toBe(false);
	});
});

describe("barSegments", () => {
	// Window Oct 2026 – Feb 2027 (the mockup example): one indefinite bar spans
	// the whole window and each billing cycle paints its own slice — a cycle
	// runs from the previous boundary (check-in for the first) to the due date.
	const BAR = { start: "2026-10-01", end: "2027-02-28" };
	const today = "2026-12-05";

	it("paints the mockup example: paid Oct, 60%-paid Nov, then one white stretch", () => {
		const segments = barSegments(
			BAR,
			[
				bill({ period: "2026-10", amount: 500000, balance: 0, status: "paid", due_date: "2026-10-01" }),
				bill({ period: "2026-11", amount: 500000, balance: 200000, status: "partial", due_date: "2026-11-01" }),
				bill({ period: "2027-01", amount: 500000, balance: 500000, status: "unpaid", due_date: "2027-01-01" }),
			],
			today,
		);
		// Pieces stay per bill (hovers name the cycle's own bill): October's
		// paid cycle, November's paid opening + tunggakan (60% of 30 days puts
		// the boundary on Nov 19), the unbilled December gap, January's pending
		// cycle and the unbilled Feb tail.
		expect(segments).toHaveLength(6);
		expect(segments[0]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			cycle_start: "2026-10-01",
			cycle_end: "2026-11-01",
			bill: { period: "2026-10", status: "paid", amount: 500000, balance: 0 },
		});
		expect(segments[0].width_pct).toBeCloseTo((31 / 151) * 100, 6);
		expect(segments[1]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			cycle_start: "2026-11-01",
			cycle_end: "2026-12-01",
			bill: { period: "2026-11", status: "partial" },
		});
		expect(segments[1].width_pct).toBeCloseTo((18 / 151) * 100, 6); // Nov 1 – 19
		expect(segments[2]).toMatchObject({ kind: "overdue", paid_pct: 0, bill: { period: "2026-11" } });
		expect(segments[2].width_pct).toBeCloseTo((12 / 151) * 100, 6); // Nov 19 – Dec 1
		expect(segments[3]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2026-12-01",
			cycle_end: "2027-01-01",
			bill: null,
		});
		expect(segments[3].width_pct).toBeCloseTo((31 / 151) * 100, 6);
		expect(segments[4]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2027-01-01",
			cycle_end: "2027-02-01",
			bill: { period: "2027-01" },
		});
		expect(segments[4].width_pct).toBeCloseTo((31 / 151) * 100, 6);
		expect(segments[5]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2027-02-01",
			cycle_end: "2027-03-01",
			bill: null,
		});
		expect(segments[5].width_pct).toBeCloseTo((28 / 151) * 100, 6);
		const total = segments.reduce((sum, seg) => sum + seg.width_pct, 0);
		expect(total).toBeCloseTo(100, 6);
	});

	it("follows the billing cycle: a payment covers its billing date to the next one", () => {
		// The stated expectation: check in Nov 10, pay in full — the November bill
		// (due Nov 10) covers Nov 10 – Dec 10, the December bill Dec 10 – Jan 10,
		// the January bill Jan 10 onward.
		const segments = barSegments(
			{ start: "2026-11-10", end: "2027-01-31" },
			[
				bill({ period: "2026-11", amount: 700000, balance: 0, status: "paid", due_date: "2026-11-10" }),
				bill({ period: "2026-12", amount: 700000, balance: 700000, status: "unpaid", due_date: "2026-12-10" }),
				bill({ period: "2027-01", amount: 700000, balance: 700000, status: "unpaid", due_date: "2027-01-10" }),
			],
			today,
		);
		expect(segments).toHaveLength(3);
		const total = segments.reduce((sum, seg) => sum + seg.width_pct, 0);
		expect(total).toBeCloseTo(100, 6);
		// Paid cycle: check-in Nov 10 to the next billing date, Dec 10.
		expect(segments[0]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			left_pct: 0,
			cycle_start: "2026-11-10",
			cycle_end: "2026-12-10",
			bill: { period: "2026-11", status: "paid", amount: 700000, balance: 0, due_date: "2026-11-10" },
		});
		expect(segments[0].width_pct).toBeCloseTo((30 / 83) * 100, 6);
		// The December and January bills are not due yet (Dec 10 / Jan 10 are
		// after Dec 5): white cycles, each naming its own bill.
		expect(segments[1]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2026-12-10",
			cycle_end: "2027-01-10",
			bill: { period: "2026-12", status: "unpaid", due_date: "2026-12-10" },
		});
		expect(segments[1].width_pct).toBeCloseTo((31 / 83) * 100, 6);
		expect(segments[2]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2027-01-10",
			cycle_end: "2027-02-10",
			bill: { period: "2027-01" },
		});
		expect(segments[2].width_pct).toBeCloseTo((22 / 83) * 100, 6); // Jan 10 – 31
	});

	it("starts the first cycle at the check-in when the first due date is later", () => {
		// Budi: check-in Nov 29, November bill paid (due Nov 30), December bill
		// 200k of 700k paid (due Dec 29, not yet due on Dec 5).
		const segments = barSegments(
			{ start: "2026-11-29", end: "2027-01-31" },
			[
				bill({ period: "2026-11", amount: 700000, balance: 0, status: "paid", due_date: "2026-11-30" }),
				bill({ period: "2026-12", amount: 700000, balance: 500000, status: "partial", due_date: "2026-12-29" }),
			],
			today,
		);
		expect(segments).toHaveLength(4);
		const total = segments.reduce((sum, seg) => sum + seg.width_pct, 0);
		expect(total).toBeCloseTo(100, 6);
		// The paid November cycle runs from the check-in (Nov 29) to the next
		// billing date (Dec 29) — no white sliver before it.
		expect(segments[0]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			left_pct: 0,
			cycle_start: "2026-11-29",
			cycle_end: "2026-12-29",
			bill: { period: "2026-11" },
		});
		expect(segments[0].width_pct).toBeCloseTo((30 / 64) * 100, 6);
		// The December cycle's paid share: 200k of 700k = 28.57% of 31 days
		// ≈ 9 days from the cycle start (Dec 29 – Jan 7).
		expect(segments[1]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			cycle_start: "2026-12-29",
			cycle_end: "2027-01-29",
			bill: { period: "2026-12", balance: 500000 },
		});
		expect(segments[1].width_pct).toBeCloseTo((9 / 64) * 100, 6);
		// The rest of the December cycle is unpaid but not due yet: white…
		expect(segments[2]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			bill: { period: "2026-12" },
		});
		expect(segments[2].width_pct).toBeCloseTo((22 / 64) * 100, 6); // Jan 7 – 29
		// —and beyond the last cycle the stay is unbilled: pending without a bill.
		expect(segments[3]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2027-01-29",
			cycle_end: "2027-02-01",
			bill: null,
		});
		expect(segments[3].width_pct).toBeCloseTo((3 / 64) * 100, 6);
	});

	it("paints a cycle's paid share past the window edge instead of cutting it", () => {
		// The default last-3-months window (Okt–Des): the December cycle runs
		// Dec 29 – Jan 29, but only Dec 29–31 are visible — all inside the paid
		// share (200k of 700k ≈ the first 9 days). The bar must stay green to
		// the chart edge, not turn white and read as cut off.
		const segments = barSegments(
			{ start: "2026-11-29", end: "2026-12-31" },
			[
				bill({ period: "2026-11", amount: 700000, balance: 0, status: "paid", due_date: "2026-11-30" }),
				bill({ period: "2026-12", amount: 700000, balance: 500000, status: "partial", due_date: "2026-12-29" }),
			],
			today,
		);
		expect(segments).toHaveLength(2);
		// Both visible pieces are paid: the November cycle in full, and the
		// December cycle's first days (its paid share reaches past the edge).
		expect(segments[0]).toMatchObject({ kind: "paid", paid_pct: 100, left_pct: 0, bill: { period: "2026-11" } });
		expect(segments[0].width_pct).toBeCloseTo((30 / 33) * 100, 6);
		expect(segments[1]).toMatchObject({
			kind: "paid",
			paid_pct: 100,
			cycle_start: "2026-12-29",
			cycle_end: "2027-01-29",
			bill: { period: "2026-12" },
		});
		expect(segments[1].width_pct).toBeCloseTo((3 / 33) * 100, 6);
	});

	it("keeps an unpaid not-yet-due bill white, unlike a partially paid one", () => {
		const segments = barSegments(
			{ start: "2026-12-01", end: "2027-01-31" },
			[bill({ period: "2026-12", amount: 700000, balance: 700000, status: "unpaid", due_date: "2026-12-29" })],
			today,
		);
		// Nothing paid toward the running month: it waits (white) until due.
		expect(segments).toHaveLength(2);
		expect(segments[0]).toMatchObject({
			kind: "pending",
			paid_pct: 0,
			cycle_start: "2026-12-01",
			cycle_end: "2027-01-29",
			bill: { period: "2026-12" },
		});
		expect(segments[0].width_pct).toBeCloseTo((59 / 62) * 100, 6);
		expect(segments[1]).toMatchObject({ kind: "pending", paid_pct: 0, bill: null });
		expect(segments[1].width_pct).toBeCloseTo((3 / 62) * 100, 6);
	});

	it("clips cycles to the bar's span and paints a prior bill's tail inside the window", () => {
		const segments = barSegments(
			{ start: "2026-10-15", end: "2026-11-20" },
			[
				bill({ period: "2026-10", amount: 500000, balance: 0, status: "paid", due_date: "2026-10-10" }),
				bill({ period: "2026-11", amount: 500000, balance: 500000, status: "unpaid", due_date: "2026-11-10" }),
			],
			today,
		);
		expect(segments).toHaveLength(2);
		const total = segments.reduce((sum, seg) => sum + seg.width_pct, 0);
		expect(total).toBeCloseTo(100, 6);
		// Cycles chain on due dates: the October bill runs from the bar start to
		// the November due date (Oct 15 – Nov 10); November's bill is unpaid and
		// already due, so its cycle reads red to the bar end.
		expect(segments[0]).toMatchObject({ kind: "paid", paid_pct: 100, bill: { period: "2026-10" } });
		expect(segments[0].width_pct).toBeCloseTo((26 / 37) * 100, 6); // Oct 15 – Nov 10
		expect(segments[1]).toMatchObject({ kind: "overdue", paid_pct: 0, bill: { period: "2026-11" } });
		expect(segments[1].width_pct).toBeCloseTo((11 / 37) * 100, 6); // Nov 10–20
	});

	it("treats a fully-settled balance as paid and unbilled stretches as pending", () => {
		const segments = barSegments(
			{ start: "2026-10-01", end: "2026-12-29" },
			[
				bill({ period: "2026-10", amount: 0, balance: 0, status: "unpaid", due_date: "2026-10-01" }),
				bill({ period: "2026-11", amount: 500000, balance: 500000, status: "unpaid", due_date: "2026-11-30" }),
			],
			today,
		);
		expect(segments).toHaveLength(2);
		const total = segments.reduce((sum, seg) => sum + seg.width_pct, 0);
		expect(total).toBeCloseTo(100, 6);
		// The zero-amount October bill is settled and its cycle runs from the
		// check-in to the next billing date (Nov 30).
		expect(segments[0]).toMatchObject({ kind: "paid", paid_pct: 100, bill: { period: "2026-10" } });
		expect(segments[0].width_pct).toBeCloseTo((60 / 90) * 100, 6); // Oct 1 – Nov 30
		// The November bill, due Nov 30 (before today), is fully overdue for its
		// own cycle (Nov 30 – Dec 30, clipped to the bar).
		expect(segments[1]).toMatchObject({ kind: "overdue", paid_pct: 0, bill: { period: "2026-11" } });
		expect(segments[1].width_pct).toBeCloseTo((30 / 90) * 100, 6); // Nov 30 – Dec 29
	});

	it("anchors the first cycle on the real check-in when the bar is cut on the left", () => {
		// Jonan's regression: an 80%-paid bill for the Dec 5 – Jan 5 cycle, seen
		// through a Jan – Mar window. The visible bar starts Jan 1, but the cycle
		// still runs from the Dec 5 check-in — its paid share (Dec 5 – Dec 29)
		// lies entirely before the window, so the visible remainder is all red.
		// Anchoring on the clipped bar start would instead compute 80% of the
		// four visible days and paint three of them green.
		const segments = barSegments(
			{ start: "2027-01-01", end: "2027-01-05", contract_start: "2026-12-05" },
			[bill({ period: "2026-12", amount: 500000, balance: 100000, status: "partial", due_date: "2026-12-05" })],
			"2027-01-10",
		);
		// The paid share never reaches the window: all red. The bar ends on the
		// leaving day, so the cycle keeps that day and opens no empty slot (#411).
		expect(segments.map((s) => s.kind)).toEqual(["overdue"]);
		expect(segments[0]).toMatchObject({
			kind: "overdue",
			paid_pct: 0,
			left_pct: 0,
			cycle_start: "2026-12-05",
			cycle_end: "2027-01-05",
			bill: { period: "2026-12", balance: 100000 },
		});
		expect(segments[0].width_pct).toBeCloseTo(100, 6);
	});

	it("keeps the paid share off the window when only the cycle's tail is visible", () => {
		// Same bill, but the stay continues past the clipped cycle: the visible
		// remainder of the Dec cycle is red, and the unbilled rest stays white —
		// no green anywhere in the window.
		const segments = barSegments(
			{ start: "2027-01-01", end: "2027-03-31", contract_start: "2026-12-05" },
			[bill({ period: "2026-12", amount: 500000, balance: 100000, status: "partial", due_date: "2026-12-05" })],
			"2027-01-10",
		);
		expect(segments.map((s) => s.kind)).toEqual(["overdue", "pending"]);
		// Dec cycle remainder: Jan 1 – 5 of the 90-day bar.
		expect(segments[0].width_pct).toBeCloseTo((4 / 90) * 100, 6);
		expect(segments.reduce((sum, seg) => sum + seg.width_pct, 0)).toBeCloseTo(100, 6);
	});
});

describe("roomStatus", () => {
	it("classifies the room row for the left-border strip", () => {
		expect(roomStatus(row([]))).toBe("vacant");
		expect(roomStatus(row([{ state: "upcoming" } as TimelineBar]))).toBe("vacant");
		// A stay that already checked out leaves the room empty today (the
		// reported bug: room 106/L2B1 read "ended" instead of vacant).
		expect(roomStatus(row([{ state: "ended" } as TimelineBar]))).toBe("vacant");
		expect(roomStatus(row([{ state: "active" } as TimelineBar]))).toBe("active");
		expect(roomStatus(row([{ state: "ended" } as TimelineBar, { state: "active" } as TimelineBar]))).toBe("active");
	});
});

describe("occupancy", () => {
	it("counts occupied rooms over the group's rooms", () => {
		expect(occupancy([])).toEqual({ occupied: 0, total: 0, pct: 0 });
		expect(occupancy([row([{ state: "active" } as TimelineBar])])).toEqual({
			occupied: 1,
			total: 1,
			pct: 100,
		});
		expect(
			occupancy([
				row([{ state: "active" } as TimelineBar]),
				row([{ state: "ended" } as TimelineBar]), // checked out = empty today
				row([]),
				row([{ state: "upcoming" } as TimelineBar]),
			]),
		).toEqual({ occupied: 1, total: 4, pct: 25 });
	});
});

describe("segmentZones", () => {
	// The mockup example: 6 pieces (Oct paid, Nov paid + tunggakan, the
	// unbilled December gap, Jan pending, the unbilled Feb tail).
	const BAR = { start: "2026-10-01", end: "2027-02-28" };
	const pieces = barSegments(
		BAR,
		[
			bill({ period: "2026-10", amount: 500000, balance: 0, status: "paid", due_date: "2026-10-01" }),
			bill({ period: "2026-11", amount: 500000, balance: 200000, status: "partial", due_date: "2026-11-01" }),
			bill({ period: "2027-01", amount: 500000, balance: 500000, status: "unpaid", due_date: "2027-01-01" }),
		],
		"2026-12-05",
	);

	it("merges a bill's color slices into one hover zone", () => {
		const zones = segmentZones(pieces);
		expect(zones).toHaveLength(5);
		expect(zones[1]).toMatchObject({
			kind: "paid",
			cycle_start: "2026-11-01",
			cycle_end: "2026-12-01",
			bill: { period: "2026-11" },
		});
		expect(zones[1].pieces[0]).toMatchObject({ kind: "paid", left: 0 });
		expect(zones[1].pieces[0].width).toBeCloseTo(60, 6);
		expect(zones[1].pieces[1]).toEqual({ kind: "overdue", left: 60, width: 40 });
		// The single-bill zones keep their slice as the only piece.
		expect(zones[0].pieces).toEqual([{ kind: "paid", left: 0, width: 100 }]);
		expect(zones[4]).toMatchObject({ kind: "pending", bill: null });
	});
});

describe("billingSummary — paid history", () => {
	it("tracks how many bills are paid and the last paid period", () => {
		const bills = [
			bill({ contract_id: "c1", period: "2026-10", amount: 500000, balance: 0, status: "paid" }),
			bill({ contract_id: "c1", period: "2026-11", amount: 500000, balance: 200000, status: "partial" }),
		];
		const s = billingSummary(bills, "c1", "2026-12");
		expect(s.paid_count).toBe(1);
		expect(s.paid_through).toBe("2026-10");
		expect(s.arrears_total).toBe(200000);
	});
});

describe("paymentState", () => {
	it("is paid when nothing is open, partial after some payments, unpaid when never paid", () => {
		expect(
			paymentState({ arrears_total: 0, arrears_count: 0, paid_count: 3, paid_through: "2026-11", current_bill: null }),
		).toBe("paid");
		expect(
			paymentState({
				arrears_total: 500000,
				arrears_count: 1,
				paid_count: 2,
				paid_through: "2026-10",
				current_bill: null,
			}),
		).toBe("partial");
		expect(
			paymentState({ arrears_total: 500000, arrears_count: 2, paid_count: 0, paid_through: null, current_bill: null }),
		).toBe("unpaid");
		// An unpaid bill for the running month also breaks the paid state.
		expect(
			paymentState({
				arrears_total: 0,
				arrears_count: 0,
				paid_count: 3,
				paid_through: "2026-11",
				current_bill: { period: "2026-12", amount: 500000, balance: 500000, status: "unpaid" },
			}),
		).toBe("partial");
		expect(
			paymentState({
				arrears_total: 0,
				arrears_count: 0,
				paid_count: 3,
				paid_through: "2026-11",
				current_bill: { period: "2026-12", amount: 500000, balance: 0, status: "paid" },
			}),
		).toBe("paid");
	});
});

describe("nameColumnPx", () => {
	it("grows with the longest label and shrinks for short ones", () => {
		const wide = nameColumnPx(["A-".repeat(40)]);
		const narrow = nameColumnPx(["A-1", "B-1"]);
		expect(wide).toBeGreaterThan(narrow);
		expect(narrow).toBeGreaterThanOrEqual(140);
	});

	it("clamps at both ends", () => {
		expect(nameColumnPx(["A"])).toBeLessThanOrEqual(140);
		expect(nameColumnPx(["x".repeat(200)])).toBeGreaterThanOrEqual(280);
	});
});

describe("timelineRows", () => {
	it("sorts rows by location, building then room name", () => {
		const rows = timelineRows(
			[
				vacantRoom("r2", "B-2", "Gedung B", "Lokasi A"),
				vacantRoom("r1", "A-1", "Gedung B", "Lokasi A"),
				vacantRoom("r3", "A-1", "Gedung A", "Lokasi A"),
				vacantRoom("r4", "A-1", "Gedung A", "Lokasi B"),
			],
			DEC,
			"2026-12-05",
		);
		expect(rows.map((r) => [r.location_name, r.building_name, r.room_name])).toEqual([
			["Lokasi A", "Gedung A", "A-1"],
			["Lokasi A", "Gedung B", "A-1"],
			["Lokasi A", "Gedung B", "B-2"],
			["Lokasi B", "Gedung A", "A-1"],
		]);
	});

	it("keeps vacant rooms with an empty bar list", () => {
		const rows = timelineRows([vacantRoom("r1", "A-1", "Gedung A", "Lokasi A")], DEC, "2026-12-05");
		expect(rows).toHaveLength(1);
		expect(rows[0].bars).toEqual([]);
	});

	it("continues an indefinite contract's bar to the window end", () => {
		const rows = timelineRows(
			[
				{
					id: "r1",
					name: "A-1",
					building_name: "Gedung A",
					location_name: "Lokasi A",
					contracts: [
						{
							id: "c1",
							renter_name: "Andi",
							start_date: "2026-11-01",
							end_date: null,
							active: true,
							monthly_rent: 1000000,
						},
					],
				},
			],
			DEC,
			"2026-12-05",
		);
		expect(rows[0].bars).toHaveLength(1);
		expect(rows[0].bars[0]).toMatchObject({
			state: "active",
			indefinite: true,
			start: "2026-12-01",
			end: "2026-12-31",
			// The stay began before the visible window and never ends: the bar is
			// cut on both sides, so its outer borders must not read as an edge.
			continues_start: true,
			continues_end: true,
		});
		expect(rows[0].bars[0].width_pct).toBeCloseTo(100, 6);
	});

	it("marks whether a bar's stay really starts and ends inside the window", () => {
		const rows = timelineRows(
			[
				{
					id: "r1",
					name: "A-1",
					building_name: "Gedung A",
					location_name: "Lokasi A",
					contracts: [
						{
							id: "c-in",
							renter_name: "Inside",
							start_date: "2026-12-10",
							end_date: "2026-12-20",
							active: true,
							monthly_rent: 1000000,
						},
						{
							id: "c-out",
							renter_name: "Ended",
							start_date: "2026-10-01",
							end_date: "2026-12-15",
							active: false,
							monthly_rent: 1000000,
						},
					],
				},
			],
			DEC,
			"2026-12-05",
		);
		expect(rows[0].bars).toHaveLength(2);
		// Started and ended inside Des: both borders are real edges.
		const inside = rows[0].bars.find((b) => b.renter_name === "Inside");
		expect(inside).toMatchObject({ continues_start: false, continues_end: false });
		// Started before the window and ended inside it: only the left is a cut.
		const ended = rows[0].bars.find((b) => b.renter_name === "Ended");
		expect(ended).toMatchObject({ continues_start: true, continues_end: false });
	});

	it("computes bar geometry and state per contract, sorted by start date", () => {
		const rows = timelineRows(
			[
				{
					id: "r1",
					name: "A-1",
					building_name: "Gedung A",
					location_name: "Lokasi A",
					contracts: [
						{
							id: "c2",
							renter_name: "Andi",
							start_date: "2026-12-10",
							end_date: "2027-02-28",
							active: true,
							monthly_rent: 1000000,
						},
						{
							id: "c1",
							renter_name: "Rudi",
							start_date: "2026-11-01",
							end_date: "2026-12-05",
							active: false,
							monthly_rent: 900000,
						},
					],
				},
			],
			DEC,
			"2026-12-05",
		);
		expect(rows[0].bars.map((b) => b.renter_name)).toEqual(["Rudi", "Andi"]);
		expect(rows[0].bars[0]).toMatchObject({
			state: "ended",
			left_pct: 0,
			indefinite: false,
			// Clamped to the window: the stay began in November.
			start: "2026-12-01",
			end: "2026-12-05",
		});
		// Starts after today, so it renders as an upcoming booking.
		expect(rows[0].bars[1]).toMatchObject({ state: "upcoming", start: "2026-12-10", end: "2026-12-31" });
		expect(rows[0].bars[1].width_pct).toBeCloseTo((22 / 31) * 100, 6);
	});

	it("drops contracts that do not overlap the window", () => {
		const rows = timelineRows(
			[
				{
					id: "r1",
					name: "A-1",
					building_name: "Gedung A",
					location_name: "Lokasi A",
					contracts: [
						{
							id: "c1",
							renter_name: "Old",
							start_date: "2026-01-01",
							end_date: "2026-06-30",
							active: false,
							monthly_rent: 800000,
						},
					],
				},
			],
			DEC,
			"2026-12-05",
		);
		expect(rows[0].bars).toEqual([]);
	});
});

describe("the last cycle of a stay that ended (#411)", () => {
	// A stay leaves on the day its next cycle would start: the bar draws through
	// that day, and no bill can fall due on it. The cycle holds the day.
	it("draws no empty slot between the last bill and the leaving day", () => {
		const segments = barSegments(
			{ start: "2026-08-20", end: "2026-11-20", contract_start: "2026-08-20" },
			[
				bill({ period: "2026-08", amount: 650000, balance: 0, status: "paid", due_date: "2026-08-20" }),
				bill({ period: "2026-09", amount: 700000, balance: 0, status: "paid", due_date: "2026-09-20" }),
				bill({ period: "2026-10", amount: 700000, balance: 0, status: "paid", due_date: "2026-10-20" }),
			],
			"2026-12-10",
		);
		expect(segments.map((s) => s.kind)).toEqual(["paid", "paid", "paid"]);
		expect(segments.every((s) => s.bill !== null)).toBe(true);
		expect(segments.reduce((sum, seg) => sum + seg.width_pct, 0)).toBeCloseTo(100, 6);
	});

	it("keeps every cycle whole when the paid share is at the end", () => {
		// One bill for a one-month stay: the cycle keeps the leaving day too.
		const segments = barSegments(
			{ start: "2026-11-09", end: "2026-12-09", contract_start: "2026-11-09" },
			[bill({ period: "2026-11", amount: 750000, balance: 0, status: "paid", due_date: "2026-11-09" })],
			"2026-12-10",
		);
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({ kind: "paid", bill: { period: "2026-11" } });
		expect(segments[0].width_pct).toBeCloseTo(100, 6);
	});

	it("keeps the empty slot of a stay with no bill at all", () => {
		// A month the sweep has not billed yet: the whole bar is one empty slot.
		const segments = barSegments({ start: "2026-12-01", end: "2026-12-31" }, [], "2026-12-10");
		expect(segments).toHaveLength(1);
		expect(segments[0]).toMatchObject({ kind: "pending", bill: null });
		expect(segments[0].width_pct).toBeCloseTo(100, 6);
	});

	it("keeps the empty slot of an open stay that runs past its plan", () => {
		// The bar draws to today, past the last bill: the stretch is a real gap,
		// because the next bill is missing and not refused by the stay window.
		const segments = barSegments(
			{ start: "2026-10-01", end: "2026-12-10", contract_start: "2026-07-12" },
			[bill({ period: "2026-10", amount: 800000, balance: 800000, status: "unpaid", due_date: "2026-10-12" })],
			"2026-12-10",
		);
		expect(segments.map((s) => s.kind)).toEqual(["overdue", "pending"]);
		expect(segments[1].bill).toBeNull();
		expect(segments.reduce((sum, seg) => sum + seg.width_pct, 0)).toBeCloseTo(100, 6);
	});
});
