// Dates are formatted in the business timezone, not UTC.
//
// The regression these pin: at 03:00 Asia/Jakarta (20:00 UTC the day before)
// `new Date().toISOString().slice(0, 10)` names yesterday, while
// `business_today()` names today; on the 1st of a month the UTC slice asks for
// the previous period. A UTC CI runner never sees it.
import { describe, expect, it } from "vitest";
import { civilDate, businessFields, isoDate, isoPeriod, periodEnd, shiftPeriod } from "../support/dates";

describe("business dates", () => {
	it("names the Jakarta day, not the UTC day, at 03:00 WIB", () => {
		// 2026-05-01 03:00 Asia/Jakarta
		const earlyMorning = new Date("2026-04-30T20:00:00Z");
		expect(earlyMorning.toISOString().slice(0, 10), "UTC slice is yesterday").toBe("2026-04-30");
		expect(isoDate(earlyMorning)).toBe("2026-05-01");
		expect(isoPeriod(earlyMorning)).toBe("2026-05");
	});

	it("crosses the month boundary at Jakarta midnight, not UTC midnight", () => {
		// 2026-06-01 00:30 Asia/Jakarta — still May in UTC.
		const justAfterMidnight = new Date("2026-05-31T17:30:00Z");
		expect(isoDate(justAfterMidnight)).toBe("2026-06-01");
		expect(isoPeriod(justAfterMidnight)).toBe("2026-06");
	});

	it("names the Jakarta month for a displayed label at 03:00 WIB", () => {
		// 2026-05-01 03:00 Asia/Jakarta: a UTC runner's getMonth() is still April.
		expect(businessFields(new Date("2026-04-30T20:00:00Z"))).toEqual({ year: 2026, month: 5 });
	});

	it("keeps the calendar fields of a period shift in every machine timezone", () => {
		expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
		expect(shiftPeriod("2026-01", 1)).toBe("2026-02");
		expect(shiftPeriod("2026-12", 1)).toBe("2027-01");
		expect(shiftPeriod("2026-06", -2)).toBe("2026-04");
	});

	it("anchors a civil date at local noon so pickers keep their month", () => {
		const d = civilDate(2026, 5, 1);
		expect(d.getFullYear()).toBe(2026);
		expect(d.getMonth()).toBe(4);
		expect(d.getDate()).toBe(1);
		expect(d.getHours()).toBe(12);
		expect(isoDate(d)).toBe("2026-05-01");
	});

	it("clamps a period end to the month length", () => {
		expect(periodEnd("2026-02")).toBe("2026-02-28");
		expect(periodEnd("2028-02")).toBe("2028-02-29");
		expect(periodEnd("2026-04")).toBe("2026-04-30");
		expect(periodEnd("2026-12")).toBe("2026-12-31");
	});
});
