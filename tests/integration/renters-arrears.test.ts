// Renter arrears aggregation in Postgres (issue #125).
//
// v_renters_list carries the arrears / current-period figures the renters list
// sorts, filters and colours by, and renter_detail serves the same numbers to the
// detail dialog. Both are compared bill by bill against v_bills_list, so a wrong
// due-date comparison, a doubled bill or a missed contract turns red here.
import { beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

interface RenterRow {
	id: string;
	name: string;
	arrears_total: number;
	arrears_count: number;
	current_total: number;
	last_due_date: string | null;
	last_payment_date: string | null;
	arrears_status: string;
}

interface BillRow {
	id: string;
	contract_id: string;
	period: string;
	due_date: string;
	balance: number;
	due_stage: string;
}

describe.skipIf(!hasCreds)("renter arrears aggregation", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	async function readAll(): Promise<{
		renters: RenterRow[];
		bills: BillRow[];
		payments: { bill_id: string; date: string }[];
		contracts: { id: string; renter_id: string }[];
		currentPeriod: string;
	}> {
		const [renters, bills, payments, contracts, today] = await Promise.all([
			c
				.from("v_renters_list")
				.select(
					"id, name, arrears_total, arrears_count, current_total, last_due_date, last_payment_date, arrears_status",
				),
			c.from("v_bills_list").select("id, contract_id, period, due_date, balance, due_stage"),
			c.from("payments").select("bill_id, date"),
			c.from("contracts").select("id, renter_id"),
			c.rpc("business_today"),
		]);
		for (const result of [renters, bills, payments, contracts, today]) expect(result.error).toBeNull();
		return {
			renters: (renters.data ?? []) as RenterRow[],
			bills: (bills.data ?? []) as BillRow[],
			payments: (payments.data ?? []) as { bill_id: string; date: string }[],
			contracts: (contracts.data ?? []) as { id: string; renter_id: string }[],
			currentPeriod: String(today.data).slice(0, 7),
		};
	}

	/** What the view must say, computed from the rows it aggregates. */
	function expectedPerRenter(rows: Awaited<ReturnType<typeof readAll>>) {
		const renterOfContract = new Map(rows.contracts.map((row) => [row.id, row.renter_id]));
		const lastPayment = new Map<string, string>();
		for (const payment of rows.payments) {
			const renterId = renterOfContract.get(rows.bills.find((bill) => bill.id === payment.bill_id)?.contract_id ?? "");
			if (!renterId) continue;
			const seen = lastPayment.get(renterId);
			if (!seen || payment.date > seen) lastPayment.set(renterId, payment.date);
		}
		const expected = new Map<
			string,
			{
				arrearsTotal: number;
				arrearsCount: number;
				currentTotal: number;
				lastDueDate: string | null;
				billCount: number;
			}
		>();
		for (const bill of rows.bills) {
			const renterId = renterOfContract.get(bill.contract_id);
			if (!renterId) continue;
			const agg = expected.get(renterId) ?? {
				arrearsTotal: 0,
				arrearsCount: 0,
				currentTotal: 0,
				lastDueDate: null,
				billCount: 0,
			};
			agg.billCount += 1;
			if (bill.due_stage === "arrears") {
				agg.arrearsTotal += Number(bill.balance);
				agg.arrearsCount += 1;
				if (!agg.lastDueDate || bill.due_date > agg.lastDueDate) agg.lastDueDate = bill.due_date;
			} else if (bill.period === rows.currentPeriod) {
				agg.currentTotal += Number(bill.balance);
			}
			expected.set(renterId, agg);
		}
		return { expected, lastPayment };
	}

	it("lists each renter once", async () => {
		const { renters } = await readAll();
		const ids = renters.map((r) => r.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("matches the past-due bills of each renter", async () => {
		const rows = await readAll();
		const { expected } = expectedPerRenter(rows);
		for (const renter of rows.renters) {
			const agg = expected.get(renter.id) ?? {
				arrearsTotal: 0,
				arrearsCount: 0,
				currentTotal: 0,
				lastDueDate: null,
			};
			expect(Number(renter.arrears_total), `${renter.name} arrears_total`).toBeCloseTo(agg.arrearsTotal, 2);
			expect(renter.arrears_count, `${renter.name} arrears_count`).toBe(agg.arrearsCount);
			expect(renter.last_due_date, `${renter.name} last_due_date`).toBe(agg.lastDueDate);
			expect(renter.arrears_status).toBe(agg.arrearsTotal > 0 ? "arrears" : "clear");
		}
	});

	it("splits the current period out of arrears without double counting", async () => {
		const rows = await readAll();
		const { expected } = expectedPerRenter(rows);
		for (const renter of rows.renters) {
			const agg = expected.get(renter.id);
			expect(Number(renter.current_total), `${renter.name} current_total`).toBeCloseTo(agg?.currentTotal ?? 0, 2);
		}
	});

	it("reports the renter's latest payment date", async () => {
		const rows = await readAll();
		const { lastPayment } = expectedPerRenter(rows);
		for (const renter of rows.renters) {
			expect(renter.last_payment_date, `${renter.name} last_payment_date`).toBe(lastPayment.get(renter.id) ?? null);
		}
	});

	it("serves the detail dialog the same numbers and every bill of the renter", async () => {
		const rows = await readAll();
		const target =
			rows.renters.find((r) => Number(r.arrears_total) > 0 || Number(r.current_total) > 0) ?? rows.renters[0];
		expect(target, "no renter in the test tenant").toBeDefined();

		const { data, error } = await c.rpc("renter_detail", { p_renter_id: target!.id }).maybeSingle();
		expect(error).toBeNull();
		const detail = data as (RenterRow & { bills: BillRow[]; current_period: string }) | null;
		expect(detail).not.toBeNull();
		expect(detail!.current_period).toBe(rows.currentPeriod);
		expect(Number(detail!.arrears_total)).toBeCloseTo(Number(target!.arrears_total), 2);
		expect(detail!.arrears_count).toBe(target!.arrears_count);
		expect(Number(detail!.current_total)).toBeCloseTo(Number(target!.current_total), 2);

		const expectedBills = rows.bills.filter((bill) =>
			rows.contracts.some((contract) => contract.id === bill.contract_id && contract.renter_id === target!.id),
		);
		expect(detail!.bills.length).toBe(expectedBills.length);
		// The stage travels with each bill, so the dialog never re-derives it.
		for (const bill of detail!.bills) {
			expect(bill.due_stage).toBe(expectedBills.find((b) => b.id === bill.id)?.due_stage);
		}
	});
});
