// Monthly cash flow for the Finance page (issue #124).
//
// The page's tiles and chart both read `monthly_cashflow`, so a wrong month
// boundary, a missing side of the ledger or a silently dropped empty month would
// show the owner a false trend.
//
// This file owns its tenant and its data (#194). It used to sign in as the shared
// demo account and compare the RPC against whole-table sums, which meant any other
// integration file writing a payment in the same second changed the expected
// numbers - the suite failed once on exactly that. Fixed dates in a past year, in a
// tenant nobody else can reach, make every number below a constant.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, insertOne, ownTenantClient, type OwnTenant } from "../support/own-tenant";

const SKIP = !hasOwnTenantCreds();

interface CashflowRow {
	month: string;
	income: number;
	expenses: number;
	adjustments: number;
}

/** Sum a `{ date, amount }` list by the YYYY-MM prefix of its date. */
function byMonth(rows: { date: string; amount: number }[] | null): Map<string, number> {
	const out = new Map<string, number>();
	for (const row of rows ?? []) {
		const month = row.date.slice(0, 7);
		out.set(month, (out.get(month) ?? 0) + Number(row.amount));
	}
	return out;
}

// Everything below happens in 2020, in a tenant created by this file. March 2020
// is deliberately empty: the gap month is the case the Finance page gap-fills.
const FROM = "2020-01-01";
const TO = "2020-04-01";

describe.skipIf(SKIP)("monthly_cashflow", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("cashflow");
		c = own.client;

		const locationId = await insertOne(c, "locations", { tenant_id: own.tenantId, name: "Cashflow location" });
		const buildingId = await insertOne(c, "buildings", {
			tenant_id: own.tenantId,
			location_id: locationId,
			name: "Cashflow building",
		});
		const roomId = await insertOne(c, "rooms", {
			tenant_id: own.tenantId,
			building_id: buildingId,
			name: "Cashflow room",
			capacity: 1,
			monthly_rent: 500000,
		});
		const renterId = await insertOne(c, "renters", { tenant_id: own.tenantId, name: "Cashflow renter", phone: "0812" });
		const contractId = await insertOne(c, "contracts", {
			tenant_id: own.tenantId,
			renter_id: renterId,
			room_id: roomId,
			start_date: "2019-12-01",
			monthly_rent: 500000,
		});
		const billId = await insertOne(c, "bills", {
			tenant_id: own.tenantId,
			contract_id: contractId,
			period: "2020-01",
			amount: 750000,
			due_date: "2020-01-01",
		});

		// January carries two payments on the first and the last day of the month,
		// so the boundary is inside the sum on both ends.
		await insertOne(c, "payments", {
			tenant_id: own.tenantId,
			bill_id: billId,
			date: "2020-01-01",
			amount: 100000,
		});
		await insertOne(c, "payments", {
			tenant_id: own.tenantId,
			bill_id: billId,
			date: "2020-01-31",
			amount: 650000,
		});
		// February is an expense-only month, and 2020 is a leap year: the 29th must
		// stay in February.
		await insertOne(c, "expenses", {
			tenant_id: own.tenantId,
			category: "maintenance",
			amount: 120000,
			date: "2020-02-29",
		});
		await insertOne(c, "payments", {
			tenant_id: own.tenantId,
			bill_id: billId,
			date: "2020-04-10",
			amount: 700000,
		});
		await insertOne(c, "expenses", {
			tenant_id: own.tenantId,
			category: "electricity",
			amount: 80000,
			date: "2020-04-15",
		});
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function cashflow(from: string, to: string): Promise<CashflowRow[]> {
		const { data, error } = await c.rpc("monthly_cashflow", { p_from: from, p_to: to });
		expect(error).toBeNull();
		return (data ?? []) as CashflowRow[];
	}

	it("sums each month of the window, in calendar order, with March omitted", async () => {
		const rows = await cashflow(FROM, TO);
		expect(rows.map((r) => r.month)).toEqual(["2020-01", "2020-02", "2020-04"]);
		expect(rows.map((r) => Number(r.income))).toEqual([750000, 0, 700000]);
		expect(rows.map((r) => Number(r.expenses))).toEqual([0, 120000, 80000]);
	});

	it("agrees with the tables it aggregates", async () => {
		const [payments, expenses, rows] = await Promise.all([
			c.from("payments").select("date, amount").gte("date", FROM).lte("date", "2020-04-30"),
			c.from("expenses").select("date, amount").gte("date", FROM).lte("date", "2020-04-30"),
			cashflow(FROM, TO),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();

		const income = byMonth(payments.data);
		const spent = byMonth(expenses.data);
		const active = new Set([...income.keys(), ...spent.keys()]);

		expect(rows.map((r) => r.month)).toEqual([...active].toSorted());
		for (const row of rows) {
			expect(Number(row.income)).toBe(income.get(row.month) ?? 0);
			expect(Number(row.expenses)).toBe(spent.get(row.month) ?? 0);
		}
	});

	it("includes both endpoint months", async () => {
		// One month at a time: the range is inclusive, so January alone must still
		// return January's 750.000 rather than an empty window.
		expect(await cashflow("2020-01-01", "2020-01-01")).toEqual([
			{ month: "2020-01", income: 750000, expenses: 0, adjustments: 0 },
		]);
		expect(await cashflow("2020-04-01", "2020-04-01")).toEqual([
			{ month: "2020-04", income: 700000, expenses: 80000, adjustments: 0 },
		]);
	});

	it("omits months without activity instead of returning a zero row", async () => {
		// March sits between two busy months and holds nothing.
		expect(await cashflow("2020-03-01", "2020-03-01")).toEqual([]);
		// A window entirely before the data returns no rows, not zeroes.
		expect(await cashflow("1990-01-01", "1990-12-01")).toEqual([]);
	});

	it("rejects a reversed range", async () => {
		const { error } = await c.rpc("monthly_cashflow", { p_from: "2020-03-01", p_to: "2020-01-01" });
		expect(error).not.toBeNull();
	});
});
