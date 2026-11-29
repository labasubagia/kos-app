import { describe, expect, it } from "vitest";
import {
	billsDueBy,
	contractCoversPeriod,
	contractsForPeriod,
	expiryFlag,
	expiryWeight,
	occupiedRoomIds,
	periodEndDate,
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

describe("billsDueBy", () => {
	const bills = [{ period: "2026-01" }, { period: "2026-03" }, { period: "2026-05" }];
	it("keeps bills due up to the selected month", () => {
		expect(billsDueBy(bills, "2026-03").map((b) => b.period)).toEqual(["2026-01", "2026-03"]);
	});
	it("keeps everything for all months", () => {
		expect(billsDueBy(bills, "")).toHaveLength(3);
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
