import { describe, expect, it } from "vitest";
import {
	axisScale,
	clampDayWindow,
	dayKey,
	dayRange,
	daySpan,
	fillDailyGaps,
	fillMonthlyGaps,
	financeTotals,
	formatCompactIDR,
	isDay,
	MAX_BALANCE_DAYS,
	isEmptyCashflow,
	monthKey,
	monthRange,
	runningBalance,
	shiftDay,
	signPieces,
	signRuns,
	signTone,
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
		expect(points[1]).toEqual({ month: "2026-02", income: 0, expenses: 0, adjustments: 0, net: 0 });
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
		expect(points[0]).toEqual({
			month: "2026-01",
			income: 150_000,
			expenses: 15_000,
			adjustments: 0,
			net: 135_000,
		});
	});

	it("keeps adjustments out of the operating net", () => {
		const points = fillMonthlyGaps(
			[{ month: "2026-01", income: 100_000, expenses: 40_000, adjustments: 500_000 }],
			"2026-01",
			"2026-01",
		);
		expect(points[0].adjustments).toBe(500_000);
		expect(points[0].net).toBe(60_000);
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
		expect(totals).toEqual({
			income: 1_500_000,
			expenses: 950_000,
			net: 550_000,
			adjustments: 0,
			balance: 550_000,
			months: 2,
		});
	});

	it("adds adjustments to the cash balance only", () => {
		const totals = financeTotals([
			{ month: "2026-01", income: 1_000_000, expenses: 250_000, adjustments: 300_000 },
			{ month: "2026-02", income: 0, expenses: 0, adjustments: -100_000 },
		]);
		expect(totals.income).toBe(1_000_000);
		expect(totals.expenses).toBe(250_000);
		expect(totals.net).toBe(750_000);
		expect(totals.adjustments).toBe(200_000);
		expect(totals.balance).toBe(950_000);
		expect(totals.months).toBe(2);
	});

	it("is empty for no rows", () => {
		expect(financeTotals([])).toEqual({
			income: 0,
			expenses: 0,
			net: 0,
			adjustments: 0,
			balance: 0,
			months: 0,
		});
		expect(isEmptyCashflow([])).toBe(true);
		expect(isEmptyCashflow([{ month: "2026-01", income: 10, expenses: 0 }])).toBe(false);
		expect(isEmptyCashflow([{ month: "2026-01", income: 0, expenses: 0, adjustments: 500_000 }])).toBe(false);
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

describe("dayKey / shiftDay / dayRange", () => {
	it("formats a local date as YYYY-MM-DD", () => {
		expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
		expect(dayKey(new Date(2026, 11, 31))).toBe("2026-12-31");
	});

	it("shifts across month, year and leap-day boundaries both ways", () => {
		expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
		expect(shiftDay("2024-02-28", 1)).toBe("2024-02-29");
		expect(shiftDay("2025-12-31", 1)).toBe("2026-01-01");
		expect(shiftDay("2026-01-01", -1)).toBe("2025-12-31");
	});

	it("counts whole days between two dates", () => {
		expect(daySpan("2026-01-01", "2026-01-01")).toBe(0);
		expect(daySpan("2026-01-01", "2026-03-01")).toBe(59);
	});

	it("lists an inclusive range, one point per day", () => {
		expect(dayRange("2026-01-30", "2026-02-02")).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
	});

	it("returns nothing for a reversed or malformed range", () => {
		expect(dayRange("2026-02-02", "2026-01-30")).toEqual([]);
		expect(dayRange("", "2026-01-30")).toEqual([]);
		expect(isDay("2026-1-3")).toBe(false);
		expect(isDay("2026-01-03")).toBe(true);
	});
});

describe("fillDailyGaps", () => {
	const rows = [
		{ day: "2026-01-01", income: 1_000_000, expenses: 250_000 },
		{ day: "2026-01-03", income: 0, expenses: 500_000 },
	];

	it("returns one point per day in calendar order", () => {
		const points = fillDailyGaps(rows, "2026-01-01", "2026-01-03");
		expect(points.map((p) => p.day)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
	});

	it("fills a day without a row with zeros", () => {
		const points = fillDailyGaps(rows, "2026-01-01", "2026-01-03");
		expect(points[1]).toEqual({ day: "2026-01-02", income: 0, expenses: 0, adjustments: 0, net: 0 });
	});

	it("computes net per day and ignores rows outside the window", () => {
		const points = fillDailyGaps(
			[...rows, { day: "2025-12-31", income: 9_000_000, expenses: 0 }],
			"2026-01-01",
			"2026-01-03",
		);
		expect(points).toHaveLength(3);
		expect(points[0].net).toBe(750_000);
		expect(points[2].net).toBe(-500_000);
	});

	it("sums duplicate rows for the same day", () => {
		const points = fillDailyGaps(
			[
				{ day: "2026-01-01", income: 100_000, expenses: 10_000 },
				{ day: "2026-01-01", income: 50_000, expenses: 5_000 },
			],
			"2026-01-01",
			"2026-01-01",
		);
		expect(points[0]).toEqual({
			day: "2026-01-01",
			income: 150_000,
			expenses: 15_000,
			adjustments: 0,
			net: 135_000,
		});
	});

	it("keeps a day adjustment in its own field", () => {
		const points = fillDailyGaps(
			[{ day: "2026-01-01", income: 100_000, expenses: 10_000, adjustments: 500_000 }],
			"2026-01-01",
			"2026-01-01",
		);
		expect(points[0].adjustments).toBe(500_000);
		expect(points[0].net).toBe(90_000);
	});
});

describe("runningBalance", () => {
	const points = fillDailyGaps(
		[
			{ day: "2026-01-01", income: 1_000_000, expenses: 250_000 },
			{ day: "2026-01-03", income: 0, expenses: 500_000 },
		],
		"2026-01-01",
		"2026-01-03",
	);

	it("starts from the opening balance and accumulates every day", () => {
		const series = runningBalance(points, 200_000);
		expect(series.map((p) => p.balance)).toEqual([950_000, 950_000, 450_000]);
	});

	it("keeps a flat day at the previous balance", () => {
		const series = runningBalance(points, 0);
		expect(series[1].balance).toBe(series[0].balance);
	});

	it("goes negative when the opening balance cannot cover the expenses", () => {
		const series = runningBalance(points, -2_000_000);
		expect(series[0].balance).toBe(-1_250_000);
	});

	it("adds a day's balance adjustment to the running balance", () => {
		const withAdjustment = fillDailyGaps(
			[
				{ day: "2026-01-01", income: 0, expenses: 0, adjustments: 500_000 },
				{ day: "2026-01-02", income: 0, expenses: 0, adjustments: -200_000 },
			],
			"2026-01-01",
			"2026-01-02",
		);
		const series = runningBalance(withAdjustment, 100_000);
		expect(series.map((p) => p.balance)).toEqual([600_000, 400_000]);
	});
});

describe("signTone / signPieces", () => {
	it("maps a value to its tone", () => {
		expect(signTone(150)).toBe("positive");
		expect(signTone(-1)).toBe("negative");
		expect(signTone(0)).toBe("zero");
	});

	it("keeps a segment on one side of zero as one piece", () => {
		expect(signPieces([100, 250])).toEqual([{ a: { index: 0, t: 0 }, b: { index: 0, t: 1 }, tone: "positive" }]);
		expect(signPieces([-100, -250])).toEqual([{ a: { index: 0, t: 0 }, b: { index: 0, t: 1 }, tone: "negative" }]);
	});

	it("cuts a segment that crosses zero at the crossing", () => {
		const pieces = signPieces([100, -100]);
		expect(pieces).toEqual([
			{ a: { index: 0, t: 0 }, b: { index: 0, t: 0.5 }, tone: "positive" },
			{ a: { index: 0, t: 0.5 }, b: { index: 0, t: 1 }, tone: "negative" },
		]);
	});

	it("puts the crossing at the right fraction of an uneven segment", () => {
		const [, second] = signPieces([300, -100]);
		expect(second.a.t).toBeCloseTo(0.75, 6);
	});

	it("keeps a flat zero stretch grey", () => {
		expect(signPieces([0, 0]).map((p) => p.tone)).toEqual(["zero"]);
	});

	it("colours a segment leaving zero by the side it moves to", () => {
		expect(signPieces([0, 100])[0].tone).toBe("positive");
		expect(signPieces([0, -100])[0].tone).toBe("negative");
		expect(signPieces([100, 0])[0].tone).toBe("positive");
		expect(signPieces([-100, 0])[0].tone).toBe("negative");
	});

	it("returns one piece per segment for a flat series", () => {
		expect(signPieces([50, 50, 50])).toHaveLength(2);
	});
});

describe("signRuns", () => {
	it("groups a same-sign stretch into one run with every point", () => {
		const runs = signRuns([10, 30, 20]);
		expect(runs).toHaveLength(1);
		expect(runs[0].tone).toBe("positive");
		expect(runs[0].points.map((p) => p.index)).toEqual([0, 0, 1]);
	});

	it("splits at a zero crossing into a positive and a negative run", () => {
		const runs = signRuns([100, -100]);
		expect(runs.map((r) => r.tone)).toEqual(["positive", "negative"]);
		expect(runs[0].points.at(-1)).toEqual({ index: 0, t: 0.5 });
		expect(runs[1].points[0]).toEqual({ index: 0, t: 0.5 });
	});

	it("keeps a flat zero stretch as its own zero run", () => {
		const runs = signRuns([0, 0, 0]);
		expect(runs).toHaveLength(1);
		expect(runs[0].tone).toBe("zero");
	});

	it("separates a flat zero run from the runs on either side", () => {
		const runs = signRuns([10, 0, 0, -10]);
		expect(runs.map((r) => r.tone)).toEqual(["positive", "zero", "negative"]);
	});
});

describe("clampDayWindow", () => {
	it("keeps a window inside the limit and orders it", () => {
		expect(clampDayWindow("2026-01-01", "2026-01-31")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
		expect(clampDayWindow("2026-01-31", "2026-01-01")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
	});

	it("caps a long window at the latest day", () => {
		const out = clampDayWindow("1900-01-01", "2026-01-31");
		expect(out.to).toBe("2026-01-31");
		expect(daySpan(out.from, out.to) + 1).toBe(MAX_BALANCE_DAYS);
	});

	it("accepts a window exactly at the limit", () => {
		const from = shiftDay("2026-01-31", -(MAX_BALANCE_DAYS - 1));
		expect(clampDayWindow(from, "2026-01-31")).toEqual({ from, to: "2026-01-31" });
	});

	it("leaves malformed input alone", () => {
		expect(clampDayWindow("", "2026-01-31")).toEqual({ from: "", to: "2026-01-31" });
		expect(clampDayWindow("2026-02-30x", "2026-01-31")).toEqual({ from: "2026-02-30x", to: "2026-01-31" });
	});
});
