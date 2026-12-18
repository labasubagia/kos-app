import { describe, expect, it } from "vitest";
import {
	arrearsByContract,
	balanceAfter,
	badgeFor,
	contractCoversPeriod,
	contractsForPeriod,
	effectiveEndDate,
	holdsRoomPastEnd,
	expiryFlag,
	expiryWeight,
	occupiedRoomIds,
	overflowRowCount,
	periodEndDate,
	rowsForMonth,
	previousBalance,
	sortContractRows,
	sortDueRows,
	summarizeOccupancy,
	type OverviewRoom,
} from "../overview";

describe("periodEndDate", () => {
	it("returns the last day of the month", () => {
		expect(periodEndDate("2026-01")).toBe("2026-01-31");
		expect(periodEndDate("2026-04")).toBe("2026-04-30");
		expect(periodEndDate("2026-12")).toBe("2026-12-31");
	});
	it("handles leap and non-leap Februaries", () => {
		expect(periodEndDate("2024-02")).toBe("2024-02-29");
		expect(periodEndDate("2026-02")).toBe("2026-02-28");
	});
});

describe("contractCoversPeriod", () => {
	const period = "2026-05";
	it("includes a contract starting inside the month", () => {
		expect(contractCoversPeriod({ start_date: "2026-05-20", end_date: null }, period)).toBe(true);
	});
	it("includes a contract ending inside the month", () => {
		expect(contractCoversPeriod({ start_date: "2026-01-10", end_date: "2026-05-03" }, period)).toBe(true);
	});
	it("includes a contract spanning the whole month", () => {
		expect(contractCoversPeriod({ start_date: "2025-12-01", end_date: "2026-08-31" }, period)).toBe(true);
	});
	it("excludes a contract that ended before the month", () => {
		expect(contractCoversPeriod({ start_date: "2026-01-01", end_date: "2026-04-30" }, period)).toBe(false);
	});
	it("excludes a contract starting after the month", () => {
		expect(contractCoversPeriod({ start_date: "2026-06-01", end_date: null }, period)).toBe(false);
	});
	it("counts boundaries: check-in on the last day and check-out on the first", () => {
		expect(contractCoversPeriod({ start_date: "2026-05-31", end_date: null }, period)).toBe(true);
		expect(contractCoversPeriod({ start_date: "2025-01-01", end_date: "2026-05-01" }, period)).toBe(true);
	});
});

describe("effectiveEndDate", () => {
	it("uses the plan while the stay runs", () => {
		expect(effectiveEndDate({ end_date: "2027-01-28", checked_out_on: null })).toBe("2027-01-28");
		expect(effectiveEndDate({ end_date: null })).toBeNull();
	});
	it("uses the recorded close after it, whatever the plan says", () => {
		expect(effectiveEndDate({ end_date: "2027-01-28", checked_out_on: "2026-12-09" })).toBe("2026-12-09");
		expect(effectiveEndDate({ end_date: null, checked_out_on: "2026-12-09" })).toBe("2026-12-09");
	});
	it("keeps a close after the plan, because that stay ran long", () => {
		expect(effectiveEndDate({ end_date: "2026-11-09", checked_out_on: "2026-11-20" })).toBe("2026-11-20");
	});
});

describe("contractCoversPeriod with a recorded close (#390)", () => {
	const contract = { start_date: "2026-10-11", end_date: "2027-01-28", checked_out_on: "2026-12-09" };
	it("counts the month the renter left", () => {
		expect(contractCoversPeriod(contract, "2026-12")).toBe(true);
	});
	it("does not count a month after the close, although the plan reaches it", () => {
		expect(contractCoversPeriod(contract, "2027-01")).toBe(false);
		expect(contractCoversPeriod(contract, "2027-02")).toBe(false);
	});
	it("still counts a month before the start as empty", () => {
		expect(contractCoversPeriod(contract, "2026-09")).toBe(false);
	});
	it("filters a list through the same rule", () => {
		const rows = [contract, { start_date: "2026-01-01", end_date: null, checked_out_on: null }];
		expect(contractsForPeriod(rows, "2027-01")).toHaveLength(1);
	});
	it("counts the room once when a new contract follows the closed one", () => {
		const rows = [
			{ room_id: "r1", start_date: "2026-10-11", end_date: "2027-01-28", checked_out_on: "2026-12-09", active: false },
			{ room_id: "r1", start_date: "2026-12-20", end_date: null, checked_out_on: null, active: true },
		];
		expect(occupiedRoomIds(rows, "2027-01")).toEqual(["r1"]);
		expect(occupiedRoomIds(rows, "2027-03")).toEqual(["r1"]);
	});
	it("drops the room in a month the closed stay alone covered", () => {
		const rows = [
			{ room_id: "r1", start_date: "2026-10-11", end_date: "2027-01-28", checked_out_on: "2026-12-09", active: false },
		];
		expect(occupiedRoomIds(rows, "2027-01")).toEqual([]);
	});
});

describe("contractsForPeriod / occupiedRoomIds", () => {
	const contracts = [
		{ room_id: "r1", start_date: "2026-01-01", end_date: null, active: true },
		{ room_id: "r2", start_date: "2026-01-01", end_date: "2026-03-31", active: false },
		{ room_id: "r2", start_date: "2026-04-01", end_date: null, active: true },
	];
	it("keeps only overlapping contracts", () => {
		expect(contractsForPeriod(contracts, "2026-02").map((c) => c.room_id)).toEqual(["r1", "r2"]);
		expect(contractsForPeriod(contracts, "2026-06").map((c) => c.room_id)).toEqual(["r1", "r2"]);
	});
	it("dedupes rooms when a contract was renewed mid-month", () => {
		expect(occupiedRoomIds(contracts, "2026-04").toSorted()).toEqual(["r1", "r2"]);
	});
	it("excludes rooms with no contract in the month", () => {
		const onlyEarly = [{ room_id: "r9", start_date: "2025-01-01", end_date: "2025-12-31", active: false }];
		expect(occupiedRoomIds(onlyEarly, "2026-01")).toEqual([]);
	});
});

describe("summarizeOccupancy", () => {
	const rooms: OverviewRoom[] = [
		{ id: "r1", status: "occupied", location: "Kos A", building: "A1" },
		{ id: "r2", status: "available", location: "Kos A", building: "A1" },
		{ id: "r3", status: "available", location: "Kos A", building: "A2" },
		{ id: "r4", status: "occupied", location: "Kos B", building: "B1" },
	];
	it("computes totals and percentage", () => {
		const s = summarizeOccupancy(rooms, ["r1", "r4"]);
		expect(s.total).toBe(4);
		expect(s.occupied).toBe(2);
		expect(s.pct).toBe(50);
	});
	it("groups by location and building", () => {
		const s = summarizeOccupancy(rooms, ["r2"]);
		expect(s.byLocation).toEqual([
			{ name: "Kos A", occupied: 1, total: 3 },
			{ name: "Kos B", occupied: 0, total: 1 },
		]);
		expect(s.byBuilding).toEqual([
			{ name: "A1", occupied: 1, total: 2 },
			{ name: "A2", occupied: 0, total: 1 },
			{ name: "B1", occupied: 0, total: 1 },
		]);
	});
	it("survives an empty room list", () => {
		expect(summarizeOccupancy([], []).pct).toBe(0);
	});
});

describe("expiryFlag", () => {
	const asOf = "2026-05-31";
	it("flags contracts already ended by the month end", () => {
		expect(expiryFlag("2026-05-01", asOf)).toBe("ended");
	});
	it("flags ends within 30 and 60 days", () => {
		expect(expiryFlag("2026-06-15", asOf)).toBe(30);
		expect(expiryFlag("2026-07-20", asOf)).toBe(60);
	});
	it("returns null for a later end and indefinite for open-ended", () => {
		expect(expiryFlag("2026-12-31", asOf)).toBe(null);
		expect(expiryFlag(null, asOf)).toBe("indefinite");
	});
	it("orders ended before soon before indefinite", () => {
		expect(expiryWeight("ended")).toBeLessThan(expiryWeight(30));
		expect(expiryWeight(30)).toBeLessThan(expiryWeight(60));
		expect(expiryWeight(null)).toBeLessThan(expiryWeight("indefinite"));
	});
});

const dueRow = (id: string, due_date: string, renter: string) => ({ id, due_date, renter });
const contractRow = (
	id: string,
	arrears: number,
	flag: Parameters<typeof expiryWeight>[0],
	end_date: string | null,
) => ({
	id,
	arrears,
	flag,
	end_date,
});

describe("overflowRowCount", () => {
	it("counts only the rows hidden behind the cap", () => {
		expect(overflowRowCount(9)).toBe(4);
		expect(overflowRowCount(6, 5)).toBe(1);
	});
	it("is zero when the list fits", () => {
		expect(overflowRowCount(5)).toBe(0);
		expect(overflowRowCount(0)).toBe(0);
	});
});

describe("sortDueRows", () => {
	it("puts the oldest due date first", () => {
		const rows = [
			dueRow("b", "2026-05-10", "Budi"),
			dueRow("a", "2026-03-10", "Ani"),
			dueRow("c", "2026-04-10", "Citra"),
		];
		expect(sortDueRows(rows).map((r) => r.id)).toEqual(["a", "c", "b"]);
	});
	it("breaks due-date ties by renter name", () => {
		const rows = [dueRow("z", "2026-05-10", "Zainal"), dueRow("a", "2026-05-10", "Ani")];
		expect(sortDueRows(rows).map((r) => r.id)).toEqual(["a", "z"]);
	});
	it("does not mutate its input", () => {
		const rows = [dueRow("b", "2026-05-10", "Budi"), dueRow("a", "2026-04-10", "Ani")];
		sortDueRows(rows);
		expect(rows.map((r) => r.id)).toEqual(["b", "a"]);
	});
});

describe("arrearsByContract", () => {
	it("sums past-due balances per contract", () => {
		const totals = arrearsByContract([
			{ contract_id: "c1", due_stage: "arrears", balance: 500 },
			{ contract_id: "c1", due_stage: "arrears", balance: 250 },
			{ contract_id: "c2", due_stage: "arrears", balance: 100 },
		]);
		expect(totals.get("c1")).toBe(750);
		expect(totals.get("c2")).toBe(100);
	});
	it("ignores incoming and upcoming bills — not overdue yet", () => {
		const totals = arrearsByContract([
			{ contract_id: "c1", due_stage: "incoming", balance: 900 },
			{ contract_id: "c1", due_stage: "upcoming", balance: 900 },
		]);
		expect(totals.has("c1")).toBe(false);
	});
	it("ignores bills without a contract id", () => {
		expect(arrearsByContract([{ contract_id: null, due_stage: "arrears", balance: 50 }]).size).toBe(0);
	});
});

describe("previousBalance / balanceAfter", () => {
	it("subtracts the expenses of the months before, not the selected month's", () => {
		expect(previousBalance(100_000, 300_000)).toBe(-200_000);
		expect(previousBalance(900_000 + 200_000, 300_000)).toBe(800_000);
	});
	it("is zero when nothing was booked before the month", () => {
		expect(previousBalance(0, 0)).toBe(0);
		expect(previousBalance(100_000, 300_000, 500_000)).toBe(300_000);
	});
	it("carries the previous balance plus the month's net forward", () => {
		expect(balanceAfter(900_000, -200_000)).toBe(700_000);
		expect(balanceAfter(-50_000, 10_000)).toBe(-40_000);
		expect(balanceAfter(0, 0)).toBe(0);
	});
	it("matches the documented example (previous 900k, net -200k → 700k)", () => {
		const previous = previousBalance(1_200_000, 300_000);
		expect(previous).toBe(900_000);
		expect(balanceAfter(previous, 100_000 - 300_000)).toBe(700_000);
	});
});

describe("sortContractRows", () => {
	it("puts the largest arrears first and zero-owed contracts last", () => {
		const rows = [
			contractRow("a", 0, null, null),
			contractRow("b", 900, null, null),
			contractRow("c", 300, null, null),
		];
		expect(sortContractRows(rows).map((r) => r.id)).toEqual(["b", "c", "a"]);
	});
	it("breaks arrears ties by expiry flag, ended first", () => {
		const rows = [
			contractRow("indef", 100, "indefinite", null),
			contractRow("ended", 100, "ended", "2026-01-31"),
			contractRow("soon", 100, 30, "2026-06-15"),
		];
		expect(sortContractRows(rows).map((r) => r.id)).toEqual(["ended", "soon", "indef"]);
	});
	it("breaks flag ties by the earliest end date", () => {
		const rows = [contractRow("late", 100, 60, "2026-07-20"), contractRow("early", 100, 60, "2026-07-01")];
		expect(sortContractRows(rows).map((r) => r.id)).toEqual(["early", "late"]);
	});
});

describe("holdsRoomPastEnd", () => {
	const asOf = "2026-12-09";
	it("is true for an open stay whose plan has passed", () => {
		expect(holdsRoomPastEnd({ end_date: "2026-11-09", active: true }, asOf)).toBe(true);
	});
	it("is false for a closed stay, because nothing is left to do", () => {
		expect(holdsRoomPastEnd({ end_date: "2026-11-09", active: false }, asOf)).toBe(false);
	});
	it("is false while the plan is ahead", () => {
		expect(holdsRoomPastEnd({ end_date: "2027-01-28", active: true }, asOf)).toBe(false);
	});
	it("is false for an open-ended stay", () => {
		expect(holdsRoomPastEnd({ end_date: null, active: true }, asOf)).toBe(false);
	});
});

describe("rowsForMonth (#391)", () => {
	const asOf = "2026-12-09";
	const ended = { id: "ended", start_date: "2026-07-09", end_date: "2026-11-09", active: true };
	const closedEnded = { id: "closed", start_date: "2026-07-09", end_date: "2026-11-09", active: false };
	const running = { id: "running", start_date: "2026-10-01", end_date: null, active: true };
	const futurePlan = { id: "future", start_date: "2026-10-11", end_date: "2027-01-28", active: true };
	const rows = [ended, closedEnded, running, futurePlan];

	it("keeps an open stay past its end date in a month it does not cover", () => {
		expect(rowsForMonth(rows, "2026-12", asOf).map((r) => r.id)).toContain("ended");
	});
	it("drops a closed stay from a month it does not cover", () => {
		expect(rowsForMonth(rows, "2026-12", asOf).map((r) => r.id)).not.toContain("closed");
	});
	it("keeps the stays that cover the month", () => {
		expect(rowsForMonth(rows, "2026-12", asOf).map((r) => r.id)).toEqual(expect.arrayContaining(["running", "future"]));
	});
	it("keeps the row in every month until it closes", () => {
		// Before the stay started, and after every other row ended: the row is still there,
		// because the room is still taken.
		expect(rowsForMonth(rows, "2026-03", asOf).map((r) => r.id)).toEqual(["ended"]);
		expect(rowsForMonth(rows, "2027-06", asOf).map((r) => r.id)).toEqual(["ended", "running"]);
	});
	it("drops the row once the stay is closed", () => {
		const closedNow = [{ ...ended, active: false, checked_out_on: "2026-11-09" }];
		expect(rowsForMonth(closedNow, "2026-12", asOf)).toHaveLength(0);
	});
});

describe("badgeFor (#391)", () => {
	const asOf = "2026-12-09";
	it("answers null for a closed stay, whatever the dates say", () => {
		expect(badgeFor({ end_date: "2026-11-09", active: false }, asOf)).toBeNull();
		expect(badgeFor({ end_date: "2027-03-01", active: false }, asOf)).toBeNull();
	});
	it("marks an open stay that passed its end date", () => {
		expect(badgeFor({ end_date: "2026-11-09", active: true }, asOf)).toBe("ended");
	});
	it("counts the days left of an open stay", () => {
		expect(badgeFor({ end_date: "2026-12-19", active: true }, asOf)).toBe(30);
		expect(badgeFor({ end_date: "2027-01-20", active: true }, asOf)).toBe(60);
	});
	it("reads an open-ended stay as indefinite", () => {
		expect(badgeFor({ end_date: null, active: true }, asOf)).toBe("indefinite");
	});
	it("does not measure against the month on screen", () => {
		const c = { end_date: "2026-12-24", active: true };
		expect(badgeFor(c, asOf)).toBe(30);
		expect(badgeFor(c, "2026-12-31")).toBe("ended");
	});
});
