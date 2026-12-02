// Daily cash flow, the opening balance and the ledger view behind the Finance
// page's balance chart.
//
// The chart plots a running balance over a picked date range and the ledger lists
// the payments and expenses inside it, so a wrong day boundary, a missing side of
// the ledger or a day aggregated twice would show the owner a false balance. This
// suite is read-only on purpose: the other integration suites insert and delete
// expenses/payments on the shared tenant, and the window below stops two months
// before today so their writes can never race these assertions.
import { beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

/** Shift a YYYY-MM period by `months` (negative goes back). */
function monthOffset(months: number): string {
	const d = new Date();
	const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
	return shifted.toISOString().slice(0, 7);
}

/** Group rows by YYYY-MM-DD and sum a numeric column. */
function byDay(rows: { date: string; amount: number }[] | null): Map<string, number> {
	const out = new Map<string, number>();
	for (const row of rows ?? []) {
		const day = row.date.slice(0, 10);
		out.set(day, (out.get(day) ?? 0) + Number(row.amount));
	}
	return out;
}

interface DailyRow {
	day: string;
	income: number;
	expenses: number;
}

// Stable window: everything up to and including two months ago. The suites that
// mutate money rows touch the current and previous month only.
const STABLE_FROM = "1990-01-01";
const STABLE_TO = `${monthOffset(-2)}-01`;

describe.skipIf(!hasCreds)("daily_cashflow", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	async function cashflow(from: string, to: string): Promise<DailyRow[]> {
		const { data, error } = await c.rpc("daily_cashflow", { p_from: from, p_to: to });
		expect(error).toBeNull();
		return (data ?? []) as DailyRow[];
	}

	it("matches the payments and expenses tables day by day", async () => {
		const [payments, expenses, rows] = await Promise.all([
			c.from("payments").select("date, amount").gte("date", STABLE_FROM).lte("date", STABLE_TO),
			c.from("expenses").select("date, amount").gte("date", STABLE_FROM).lte("date", STABLE_TO),
			cashflow(STABLE_FROM, STABLE_TO),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();

		const income = byDay(payments.data);
		const spent = byDay(expenses.data);
		const active = new Set([...income.keys(), ...spent.keys()]);

		// One row per day with activity, in calendar order, and no other day.
		expect(rows.map((r) => String(r.day).slice(0, 10))).toEqual([...active].toSorted());
		for (const row of rows) {
			const day = String(row.day).slice(0, 10);
			expect(Number(row.income)).toBe(income.get(day) ?? 0);
			expect(Number(row.expenses)).toBe(spent.get(day) ?? 0);
		}
	});

	it("omits empty days instead of returning a zero row", async () => {
		const rows = await cashflow(STABLE_TO, STABLE_TO);
		expect(rows).toHaveLength(0);
	});

	it("rejects a reversed range", async () => {
		const { error } = await c.rpc("daily_cashflow", { p_from: STABLE_TO, p_to: STABLE_FROM });
		expect(error).not.toBeNull();
	});
});

describe.skipIf(!hasCreds)("cashflow_before_date", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	it("sums the ledgers strictly before the day", async () => {
		const [payments, expenses, before] = await Promise.all([
			c.from("payments").select("date, amount").lt("date", STABLE_TO),
			c.from("expenses").select("date, amount").lt("date", STABLE_TO),
			c.rpc("cashflow_before_date", { p_date: STABLE_TO }),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();
		expect(before.error).toBeNull();

		const income = (payments.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
		const spent = (expenses.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
		const row = (before.data as { income_before: number; expenses_before: number }[])[0];
		expect(Number(row.income_before)).toBe(income);
		expect(Number(row.expenses_before)).toBe(spent);
	});
});

describe.skipIf(!hasCreds)("v_cashflow_entries", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	it("holds one row per payment and per expense in the range", async () => {
		const [payments, expenses, entries] = await Promise.all([
			c.from("payments").select("id, date, amount").gte("date", STABLE_FROM).lte("date", STABLE_TO),
			c.from("expenses").select("id, date, amount").gte("date", STABLE_FROM).lte("date", STABLE_TO),
			c.from("v_cashflow_entries").select("id, kind, date, amount").gte("date", STABLE_FROM).lte("date", STABLE_TO),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();
		expect(entries.error).toBeNull();

		const ledger = (entries.data ?? []) as { id: string; kind: string; date: string; amount: number }[];
		const income = ledger.filter((row) => row.kind === "income");
		const spent = ledger.filter((row) => row.kind === "expense");

		expect(new Set(income.map((row) => row.id))).toEqual(new Set((payments.data ?? []).map((row) => row.id)));
		expect(new Set(spent.map((row) => row.id))).toEqual(new Set((expenses.data ?? []).map((row) => row.id)));

		// The ledger total per side is the chart's income/expenses for the range.
		const ledgerIncome = income.reduce((sum, row) => sum + Number(row.amount), 0);
		const ledgerSpent = spent.reduce((sum, row) => sum + Number(row.amount), 0);
		expect(ledgerIncome).toBe((payments.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0));
		expect(ledgerSpent).toBe((expenses.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0));
	});
});
