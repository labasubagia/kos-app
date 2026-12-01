import { describe, expect, it } from "vitest";
import {
	axisScale,
	fillMonthlyGaps,
	financeTotals,
	formatCompactIDR,
	isEmptyCashflow,
	monthKey,
	monthRange,
	shiftMonth,
	trailingRange,
} from "../finance";

describe("monthKey / shiftMonth", () => {
	it("formats a local date as YYYY-MM", () => {
		expect(monthKey(new Date(2026, 0, 31))).toBe("2026-01");
		expect(monthKey(new Date(2026, 11, 1))).toBe("2026-12");
	});
	it("shifts across year boundaries in both directions", () => {
		expect(shiftMonth("2026-01", -1)).toBe("2025-12");
		expect(shiftMonth("2025-12", 1)).toBe("2026-01");
		expect(shiftMonth("2026-05", -17)).toBe("2024-12");
	});
});

describe("monthRange", () => {
	it("is inclusive of both ends", () => {
		expect(monthRange("2026-01", "2026-03")).toEqual(["2026-01", "2026-02", "2026-03"]);
	});
	it("returns a single month when from equals to", () => {
		expect(monthRange("2026-07", "2026-07")).toEqual(["2026-07"]);
	});
	it("returns nothing for a reversed or empty range", () => {
		expect(monthRange("2026-03", "2026-01")).toEqual([]);
		expect(monthRange("", "2026-01")).toEqual([]);
	});
});

describe("trailingRange", () => {
	it("covers the current month and the count - 1 before it", () => {
		expect(trailingRange(12, new Date(2026, 4, 15))).toEqual({ from: "2025-06", to: "2026-05" });
		expect(trailingRange(6, new Date(2026, 0, 2))).toEqual({ from: "2025-08", to: "2026-01" });
		expect(trailingRange(1, new Date(2026, 4, 15))).toEqual({ from: "2026-05", to: "2026-05" });
	});
});

describe("fillMonthlyGaps", () => {
	const rows = [
		{ month: "2026-01", income: 1_000_000, expenses: 250_000 },
		{ month: "2026-03", income: 0, expenses: 500_000 },
	];

	it("returns one point per month in calendar order", () => {
		const points = fillMonthlyGaps(rows, "2026-01", "2026-03");
		expect(points.map((p) => p.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
	});

	it("renders months without rows as zeros instead of skipping them", () => {
		const points = fillMonthlyGaps(rows, "2026-01", "2026-03");
		expect(points[1]).toEqual({ month: "2026-02", income: 0, expenses: 0, net: 0 });
	});

	it("computes net per month", () => {
		const points = fillMonthlyGaps(rows, "2026-01", "2026-03");
		expect(points[0].net).toBe(750_000);
		expect(points[2].net).toBe(-500_000);
	});

	it("ignores rows outside the window", () => {
		const points = fillMonthlyGaps(
			[...rows, { month: "2025-12", income: 9_000_000, expenses: 0 }],
			"2026-01",
			"2026-03",
		);
		expect(points).toHaveLength(3);
		expect(points[0].income).toBe(1_000_000);
	});

	it("sums duplicate rows for the same month", () => {
		const points = fillMonthlyGaps(
			[
				{ month: "2026-01", income: 100_000, expenses: 10_000 },
				{ month: "2026-01", income: 50_000, expenses: 5_000 },
			],
			"2026-01",
			"2026-01",
		);
		expect(points[0]).toEqual({ month: "2026-01", income: 150_000, expenses: 15_000, net: 135_000 });
	});

	it("returns nothing for a reversed range", () => {
		expect(fillMonthlyGaps(rows, "2026-03", "2026-01")).toEqual([]);
	});
});

describe("financeTotals", () => {
	it("sums every row and counts the months that carry data", () => {
		const totals = financeTotals([
			{ month: "2026-01", income: 1_000_000, expenses: 250_000 },
			{ month: "2026-02", income: 0, expenses: 0 },
			{ month: "2026-03", income: 500_000, expenses: 700_000 },
		]);
		expect(totals).toEqual({ income: 1_500_000, expenses: 950_000, net: 550_000, months: 2 });
	});

	it("is empty for no rows", () => {
		expect(financeTotals([])).toEqual({ income: 0, expenses: 0, net: 0, months: 0 });
		expect(isEmptyCashflow([])).toBe(true);
		expect(isEmptyCashflow([{ month: "2026-01", income: 10, expenses: 0 }])).toBe(false);
	});
});

describe("formatCompactIDR", () => {
	it("uses Indonesian short units", () => {
		expect(formatCompactIDR(1_200_000)).toBe("Rp 1,2 jt");
		expect(formatCompactIDR(250_000)).toBe("Rp 250 rb");
		expect(formatCompactIDR(2_000_000_000)).toBe("Rp 2 M");
		expect(formatCompactIDR(950)).toBe("Rp 950");
	});
	it("renders zero and negatives explicitly", () => {
		expect(formatCompactIDR(0)).toBe("Rp 0");
		expect(formatCompactIDR(-500_000)).toBe("-Rp 500 rb");
	});
});

describe("axisScale", () => {
	it("always covers zero and the data", () => {
		const scale = axisScale([1_200_000, 750_000, -300_000]);
		expect(scale.min).toBeLessThanOrEqual(-300_000);
		expect(scale.max).toBeGreaterThanOrEqual(1_200_000);
		expect(scale.ticks).toContain(0);
		expect(scale.ticks[0]).toBe(scale.min);
		expect(scale.ticks.at(-1)).toBe(scale.max);
	});

	it("gives an all-zero series a positive visible range", () => {
		const scale = axisScale([0, 0, 0]);
		expect(scale.min).toBe(0);
		expect(scale.max).toBeGreaterThan(0);
		expect(scale.ticks.length).toBeGreaterThan(1);
	});

	it("keeps ticks ascending and evenly spaced", () => {
		const { ticks } = axisScale([3_400_000, 120_000]);
		for (let i = 1; i < ticks.length; i++) {
			expect(ticks[i]).toBeGreaterThan(ticks[i - 1]);
		}
		const step = ticks[1] - ticks[0];
		for (let i = 2; i < ticks.length; i++) {
			expect(ticks[i] - ticks[i - 1]).toBeCloseTo(step, 6);
		}
	});
});
