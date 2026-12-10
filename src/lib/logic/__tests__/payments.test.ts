import { describe, expect, it } from "vitest";
import {
	applyPaymentFifo,
	applyPaymentToBill,
	closedContractIds,
	contractOutstanding,
	oldestOpenBill,
	payableBills,
	statusFor,
	type BillBalance,
	type ContractBill,
	type PayableBill,
} from "../payments";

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

const pay = (id: string, period: string, balance: number, due_stage: PayableBill["due_stage"]): PayableBill => ({
	id,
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

describe("applyPaymentToBill", () => {
	it("allocates the whole payment to the chosen bill, not the oldest one", () => {
		const bills = [bill("a", "2026-01", 100), bill("b", "2026-02", 100)];
		const { bills: out, overpayment } = applyPaymentToBill(bills, "b", 60);
		expect(out[0]).toMatchObject({ id: "a", paid: 0, status: "unpaid" });
		expect(out[1]).toMatchObject({ id: "b", paid: 60, status: "partial" });
		expect(overpayment).toBe(0);
	});

	it("uses the remaining balance of a partially paid bill", () => {
		const bills = [bill("a", "2026-01", 100, 70)];
		const { bills: out } = applyPaymentToBill(bills, "a", 30);
		expect(out[0]).toMatchObject({ paid: 100, status: "paid" });
	});

	it("reports the leftover above that bill's balance", () => {
		const bills = [bill("a", "2026-01", 100), bill("b", "2026-02", 100)];
		const { bills: out, overpayment } = applyPaymentToBill(bills, "a", 140);
		expect(out[0]).toMatchObject({ paid: 100, status: "paid" });
		expect(out[1].paid).toBe(0);
		expect(overpayment).toBe(40);
	});

	it("preserves the original bill order", () => {
		const bills = [bill("b", "2026-02", 100), bill("a", "2026-01", 100)];
		const { bills: out } = applyPaymentToBill(bills, "a", 50);
		expect(out.map((b) => b.id)).toEqual(["b", "a"]);
	});

	it("throws on a non-positive amount, an unknown bill or an already paid bill", () => {
		expect(() => applyPaymentToBill([bill("a", "2026-01", 100)], "a", 0)).toThrow();
		expect(() => applyPaymentToBill([bill("a", "2026-01", 100)], "missing", 10)).toThrow("bill not found");
		expect(() => applyPaymentToBill([bill("a", "2026-01", 100, 100)], "a", 10)).toThrow("already paid");
	});
});

describe("payableBills", () => {
	it("lists open bills newest period first", () => {
		const out = payableBills([
			pay("jan", "2026-01", 400_000, "arrears"),
			pay("mar", "2026-03", 1_000_000, "upcoming"),
			pay("feb", "2026-02", 1_000_000, "incoming"),
		]);
		expect(out.map((b) => b.period)).toEqual(["2026-03", "2026-02", "2026-01"]);
	});

	it("drops paid and zero-balance bills", () => {
		const out = payableBills([
			pay("jan", "2026-01", 0, "arrears"),
			pay("feb", "2026-02", 100, "paid"),
			pay("mar", "2026-03", 50, "incoming"),
		]);
		expect(out.map((b) => b.id)).toEqual(["mar"]);
	});
});

describe("oldestOpenBill (#413)", () => {
	it("picks the oldest open bill, never a later one", () => {
		const bills = [
			pay("dec", "2026-12", 500_000, "incoming"),
			pay("oct", "2026-10", 500_000, "arrears"),
			pay("nov", "2026-11", 500_000, "arrears"),
		];
		expect(oldestOpenBill(bills)?.id).toBe("oct");
	});

	it("skips a paid bill in front of the open ones", () => {
		const bills = [pay("sep", "2026-09", 0, "paid"), pay("oct", "2026-10", 500_000, "arrears")];
		expect(oldestOpenBill(bills)?.id).toBe("oct");
	});

	it("returns null when nothing is open", () => {
		expect(oldestOpenBill([pay("sep", "2026-09", 0, "paid")])).toBeNull();
		expect(oldestOpenBill([])).toBeNull();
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

describe("closedContractIds", () => {
	it("adds a closed contract that still owes money", () => {
		expect(closedContractIds(["a"], ["a", "b"])).toEqual(["b"]);
	});

	it("keeps the active contracts out of the list", () => {
		expect(closedContractIds(["a", "b"], ["a", "b"])).toEqual([]);
	});

	it("names one contract once, however many open bills it has", () => {
		expect(closedContractIds([], ["c", "c", "c"])).toEqual(["c"]);
	});

	it("keeps the order of the open bills", () => {
		expect(closedContractIds(["a"], ["b", "a", "d", "c"])).toEqual(["b", "d", "c"]);
	});

	it("returns nothing when there is no open bill", () => {
		expect(closedContractIds(["a", "b"], [])).toEqual([]);
		expect(closedContractIds([], [])).toEqual([]);
	});
});
