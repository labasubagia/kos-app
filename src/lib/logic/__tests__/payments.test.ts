import { describe, expect, it } from "vitest";
import { applyPaymentFifo, contractOutstanding, statusFor, type BillBalance, type ContractBill } from "../payments";

const bill = (id: string, period: string, amount: number, paid = 0): BillBalance => ({
	id,
	period,
	amount,
	paid,
	status: statusFor(amount, paid),
});

const openBill = (period: string, balance: number, due_stage: ContractBill["due_stage"]): ContractBill => ({
	period,
	balance,
	due_stage,
});

describe("applyPaymentFifo", () => {
	it("applies to oldest unpaid bill first", () => {
		const bills = [bill("a", "2026-01", 100), bill("b", "2026-02", 100)];
		const { bills: out } = applyPaymentFifo(bills, 120);
		expect(out[0]).toMatchObject({ id: "a", paid: 100, status: "paid" });
		expect(out[1]).toMatchObject({ id: "b", paid: 20, status: "partial" });
	});

	it("carries to next bill when prior is fully paid", () => {
		const bills = [bill("a", "2026-01", 100), bill("b", "2026-02", 100), bill("c", "2026-03", 50)];
		const { bills: out } = applyPaymentFifo(bills, 250);
		expect(out.map((b) => b.status)).toEqual(["paid", "paid", "paid"]);
	});

	it("reports overpayment beyond total outstanding", () => {
		const bills = [bill("a", "2026-01", 100)];
		const { bills: out, overpayment } = applyPaymentFifo(bills, 140);
		expect(out[0]).toMatchObject({ paid: 100, status: "paid" });
		expect(overpayment).toBe(40);
	});

	it("skips already-paid bills", () => {
		const bills = [bill("a", "2026-01", 100, 100), bill("b", "2026-02", 100)];
		const { bills: out } = applyPaymentFifo(bills, 80);
		expect(out[0].paid).toBe(100);
		expect(out[1]).toMatchObject({ paid: 80, status: "partial" });
	});

	it("throws on non-positive amount", () => {
		expect(() => applyPaymentFifo([bill("a", "2026-01", 100)], 0)).toThrow();
		expect(() => applyPaymentFifo([bill("a", "2026-01", 100)], -5)).toThrow();
	});
});

describe("statusFor", () => {
	it("maps unpaid/partial/paid", () => {
		expect(statusFor(100, 0)).toBe("unpaid");
		expect(statusFor(100, 50)).toBe("partial");
		expect(statusFor(100, 100)).toBe("paid");
		expect(statusFor(100, 120)).toBe("paid");
	});
});

describe("contractOutstanding", () => {
	it("counts a passed due date as arrears and this period as current", () => {
		const out = contractOutstanding(
			[openBill("2026-01", 400_000, "arrears"), openBill("2026-02", 1_000_000, "upcoming")],
			"2026-02",
		);
		expect(out).toEqual({
			arrears: 400_000,
			incoming: 0,
			current: 1_000_000,
			currentStage: "upcoming",
			upcoming: 0,
			payable: 1_400_000,
			total: 1_400_000,
		});
	});

	it("uses the remaining balance of a partially paid bill, not its amount", () => {
		const out = contractOutstanding([openBill("2026-01", 100_000, "arrears")], "2026-02");
		expect(out.arrears).toBe(100_000);
	});

	it("labels a current-period bill inside the window as incoming", () => {
		const out = contractOutstanding([openBill("2026-02", 1_000_000, "incoming")], "2026-02");
		expect(out.current).toBe(1_000_000);
		expect(out.currentStage).toBe("incoming");
		expect(out.incoming).toBe(0);
	});

	it("keeps earlier-period incoming bills separate from arrears", () => {
		const out = contractOutstanding([openBill("2026-01", 250_000, "incoming")], "2026-02");
		expect(out.arrears).toBe(0);
		expect(out.incoming).toBe(250_000);
		expect(out.total).toBe(250_000);
	});

	it("keeps a later-period upcoming bill out of arrears and out of what is payable", () => {
		const out = contractOutstanding(
			[openBill("2026-03", 1_000_000, "upcoming"), openBill("2026-02", 0, "paid"), openBill("2026-01", 0, "arrears")],
			"2026-02",
		);
		expect(out).toEqual({
			arrears: 0,
			incoming: 0,
			current: 0,
			currentStage: null,
			upcoming: 1_000_000,
			payable: 0,
			total: 1_000_000,
		});
	});

	it("counts every open balance in the total, so a contract billed ahead is not dropped", () => {
		const out = contractOutstanding(
			[openBill("2026-01", 300_000, "arrears"), openBill("2026-03", 900_000, "upcoming")],
			"2026-02",
		);
		expect(out.arrears).toBe(300_000);
		expect(out.upcoming).toBe(900_000);
		// The card only adds up what can be collected now; the picker keeps the rest.
		expect(out.payable).toBe(300_000);
		expect(out.total).toBe(1_200_000);
	});

	it("returns zeroes for a contract with no bills", () => {
		expect(contractOutstanding([], "2026-02")).toEqual({
			arrears: 0,
			incoming: 0,
			current: 0,
			currentStage: null,
			upcoming: 0,
			payable: 0,
			total: 0,
		});
	});
});
