// Unit coverage for `dateKey` (issue #180 follow-up): the payment dialog dates a
// payment with today, and the app runs in Asia/Jakarta (UTC+7). `toISOString()`
// would hand back the previous day for every payment booked before 07:00, so the
// helper must read the local calendar fields - the same fields `periodKey` reads.
import { describe, expect, it } from "vitest";
import { dateKey, periodKey } from "$lib/logic/bills";

const pad = (n: number) => String(n).padStart(2, "0");

describe("dateKey", () => {
	it("formats a local date as YYYY-MM-DD with zero padding", () => {
		expect(dateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
		expect(dateKey(new Date(2026, 11, 31))).toBe("2026-12-31");
	});

	it("keeps the local day at both edges of the day", () => {
		expect(dateKey(new Date(2026, 11, 3, 0, 0, 0))).toBe("2026-12-03");
		expect(dateKey(new Date(2026, 11, 3, 23, 59, 59))).toBe("2026-12-03");
	});

	it("agrees with the local calendar fields the app renders", () => {
		const d = new Date(2026, 6, 9, 6, 30);
		expect(dateKey(d)).toBe(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
	});

	it("shares its month prefix with periodKey, so a payment lands in the month it is listed under", () => {
		for (const d of [new Date(2026, 0, 1), new Date(2026, 5, 17), new Date(2027, 11, 31, 23, 59)]) {
			expect(dateKey(d).slice(0, 7)).toBe(periodKey(d));
		}
	});
});
