// Unit coverage for the renter detail split (issue #125): the dialog's Arrears
// and Current period tabs must partition a renter's bills, so the two totals
// never count the same bill twice.
import { describe, expect, it } from "vitest";
import { splitRenterBills, type RenterBill } from "$lib/logic/renters";

function bill(over: Partial<RenterBill> & Pick<RenterBill, "id" | "period" | "due_date">): RenterBill {
	return {
		amount: 1_000_000,
		paid: 0,
		balance: 1_000_000,
		status: "unpaid",
		due_stage: "upcoming",
		...over,
	};
}

const CURRENT = "2026-03";

describe("splitRenterBills", () => {
	it("puts past-due balances in arrears and totals them", () => {
		const split = splitRenterBills(
			[
				bill({ id: "a", period: "2026-01", due_date: "2026-01-10", due_stage: "arrears", balance: 900_000 }),
				bill({ id: "b", period: "2026-02", due_date: "2026-02-10", due_stage: "arrears", balance: 1_000_000 }),
				bill({ id: "c", period: CURRENT, due_date: "2026-03-10", due_stage: "incoming" }),
			],
			CURRENT,
		);
		expect(split.arrears.map((b) => b.id)).toEqual(["a", "b"]);
		expect(split.arrearsTotal).toBe(1_900_000);
		expect(split.current.map((b) => b.id)).toEqual(["c"]);
		expect(split.currentTotal).toBe(1_000_000);
	});

	it("orders arrears by due date, oldest first, whatever the input order", () => {
		const split = splitRenterBills(
			[
				bill({ id: "new", period: "2026-02", due_date: "2026-02-28", due_stage: "arrears" }),
				bill({ id: "old", period: "2026-01", due_date: "2026-01-05", due_stage: "arrears" }),
			],
			CURRENT,
		);
		expect(split.arrears.map((b) => b.id)).toEqual(["old", "new"]);
	});

	it("moves a late current-period bill to arrears instead of counting it twice", () => {
		const split = splitRenterBills(
			[
				bill({ id: "late", period: CURRENT, due_date: "2026-03-10", due_stage: "arrears", balance: 400_000 }),
				bill({ id: "next", period: "2026-04", due_date: "2026-04-10", due_stage: "upcoming" }),
			],
			CURRENT,
		);
		expect(split.arrears.map((b) => b.id)).toEqual(["late"]);
		expect(split.current).toEqual([]);
		expect(split.currentTotal).toBe(0);
		expect(split.arrearsTotal).toBe(400_000);
	});

	it("keeps a fully paid current-period bill in the current tab at zero balance", () => {
		const split = splitRenterBills(
			[
				bill({
					id: "paid",
					period: CURRENT,
					due_date: "2026-03-10",
					due_stage: "paid",
					status: "paid",
					paid: 1_000_000,
					balance: 0,
				}),
			],
			CURRENT,
		);
		expect(split.current.map((b) => b.id)).toEqual(["paid"]);
		expect(split.currentTotal).toBe(0);
		expect(split.arrears).toEqual([]);
	});

	it("counts a partial payment as the remaining balance", () => {
		const split = splitRenterBills(
			[
				bill({
					id: "part",
					period: "2026-02",
					due_date: "2026-02-10",
					due_stage: "arrears",
					paid: 250_000,
					balance: 750_000,
					status: "partial",
				}),
			],
			CURRENT,
		);
		expect(split.arrearsTotal).toBe(750_000);
	});

	it("keeps a later period that is not due yet out of both tabs", () => {
		const split = splitRenterBills(
			[bill({ id: "ahead", period: "2026-05", due_date: "2026-05-10", due_stage: "upcoming" })],
			CURRENT,
		);
		expect(split.arrears).toEqual([]);
		expect(split.current).toEqual([]);
		expect(split.upcoming.map((b) => b.id)).toEqual(["ahead"]);
		expect(split.upcoming.length).toBe(1);
	});

	it("is empty for a renter with no bills", () => {
		expect(splitRenterBills([], CURRENT)).toEqual({
			arrears: [],
			current: [],
			upcoming: [],
			arrearsTotal: 0,
			currentTotal: 0,
		});
	});
});
