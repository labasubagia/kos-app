// Monthly cash flow for the Finance page (issue #124).
//
// The page's tiles and chart both read `monthly_cashflow`, so a wrong month
// boundary, a missing side of the ledger or a silently dropped empty month would
// show the owner a false trend. This suite is read-only on purpose: the other
// integration suites insert and delete expenses/payments on the shared tenant,
// and the window below stops two months before today so their writes can never
// race these assertions.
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

/** Group rows by YYYY-MM and sum a numeric column. */
function byMonth(rows: { date: string; amount: number }[] | null): Map<string, number> {
	const out = new Map<string, number>();
	for (const row of rows ?? []) {
		const month = row.date.slice(0, 7);
		out.set(month, (out.get(month) ?? 0) + Number(row.amount));
	}
	return out;
}

interface CashflowRow {
	month: string;
	income: number;
	expenses: number;
}

// Stable window: everything up to and including two months ago. The suites that
// mutate money rows touch the current and previous month only.
const STABLE_FROM = "1990-01-01";
const STABLE_TO = `${monthOffset(-2)}-01`;
const STABLE_END_EXCLUSIVE = `${monthOffset(-1)}-01`;

describe.skipIf(!hasCreds)("monthly_cashflow", () => {
	let c: SupabaseClient;

	beforeAll(async () => {
		c = await dbClient();
	}, 30_000);

	async function cashflow(from: string, to: string): Promise<CashflowRow[]> {
		const { data, error } = await c.rpc("monthly_cashflow", { p_from: from, p_to: to });
		expect(error).toBeNull();
		return (data ?? []) as CashflowRow[];
	}

	it("matches the payments and expenses tables month by month", async () => {
		const [payments, expenses, rows] = await Promise.all([
			c.from("payments").select("date, amount").gte("date", STABLE_FROM).lt("date", STABLE_END_EXCLUSIVE),
			c.from("expenses").select("date, amount").gte("date", STABLE_FROM).lt("date", STABLE_END_EXCLUSIVE),
			cashflow(STABLE_FROM, STABLE_TO),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();

		const income = byMonth(payments.data);
		const spent = byMonth(expenses.data);
		const active = new Set([...income.keys(), ...spent.keys()]);

		// One row per month with activity, in calendar order, and no other month.
		expect(rows.map((r) => r.month)).toEqual([...active].toSorted());
		for (const row of rows) {
			expect(Number(row.income)).toBe(income.get(row.month) ?? 0);
			expect(Number(row.expenses)).toBe(spent.get(row.month) ?? 0);
		}
	});

	it("omits empty months instead of returning a zero row", async () => {
		// Intersect the window with the months that carry data, and pin one
		// neighbouring month that has none: it must not appear.
		const rows = await cashflow(STABLE_FROM, STABLE_TO);
		const active = new Set(rows.map((r) => r.month));
		for (const month of active) {
			const prev = monthOffsetTo(month, -1);
			if (prev < "1990-01" || prev >= STABLE_TO.slice(0, 7)) continue;
			if (!active.has(prev)) {
				expect(await cashflow(`${prev}-01`, `${prev}-01`)).toEqual([]);
			}
		}
		// A window far in the past has no rows at all.
		expect(await cashflow("1990-01-01", "1990-12-01")).toEqual([]);
	});

	it("rejects a reversed range", async () => {
		const { error } = await c.rpc("monthly_cashflow", { p_from: "2026-03-01", p_to: "2026-01-01" });
		expect(error).not.toBeNull();
	});
});

/** Shift a single YYYY-MM key by whole months. */
function monthOffsetTo(month: string, delta: number): string {
	const [year, m] = month.split("-").map(Number);
	return new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7);
}
