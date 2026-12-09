import { describe, expect, it } from "vitest";
import { depositRefund, checkoutBalance, defaultLeavingDay, isValidContractDates } from "../contracts";

describe("depositRefund", () => {
	it("refunds deposit minus arrears and deductions", () => {
		expect(depositRefund(1000, 200, 50)).toBe(750);
	});
	it("floors at zero", () => {
		expect(depositRefund(1000, 1200, 0)).toBe(0);
	});
});

describe("checkoutBalance", () => {
	it("positive when renter owes", () => {
		expect(checkoutBalance(1000, 1200, 0)).toBe(200);
	});
	it("negative when refund due", () => {
		expect(checkoutBalance(1000, 200, 50)).toBe(-750);
	});
});

describe("isValidContractDates", () => {
	it("accepts open-ended", () => {
		expect(isValidContractDates("2026-01-01", null)).toBe(true);
	});
	it("rejects end before start", () => {
		expect(isValidContractDates("2026-05-01", "2026-04-01")).toBe(false);
	});
});

describe("defaultLeavingDay", () => {
	it("offers today for an open-ended stay", () => {
		expect(defaultLeavingDay(null, "2026-12-09")).toBe("2026-12-09");
	});
	it("offers today when the plan is still ahead", () => {
		expect(defaultLeavingDay("2027-01-28", "2026-12-09")).toBe("2026-12-09");
	});
	it("offers the plan when it has passed, because the stay ended then", () => {
		expect(defaultLeavingDay("2026-11-09", "2026-12-09")).toBe("2026-11-09");
	});
	it("offers the plan on the day it falls", () => {
		expect(defaultLeavingDay("2026-12-09", "2026-12-09")).toBe("2026-12-09");
	});
});
