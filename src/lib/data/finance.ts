// Money aggregates for the dashboard and the Finance page.
//
// Every sum that would otherwise load historical rows is computed in Postgres;
// the client only reads one row per call.
import { supabase } from "$lib/supabase";
import { optionalFilter, paged, type ListSortColumn, type PageArgs } from "$lib/data/list";
import { periodRange } from "$lib/logic/bills";

// Sum payments in a YYYY-MM period; omit the period for all time.
export const sumPaymentsForPeriod = (period?: string) => {
	const base = supabase.from("payments").select("amount");
	if (!period) return base;
	const { start, endExclusive } = periodRange(period);
	return base.gte("date", start).lt("date", endExclusive);
};

// Sum expenses in a YYYY-MM period; omit the period for all time.
export const sumExpensesForPeriod = (period?: string) => {
	const base = supabase.from("expenses").select("amount");
	if (!period) return base;
	const { start, endExclusive } = periodRange(period);
	return base.gte("date", start).lt("date", endExclusive);
};

// Sum balance adjustments in a YYYY-MM period; omit the period for all time.
export const sumAdjustmentsForPeriod = (period?: string) => {
	const base = supabase.from("balance_adjustments").select("amount");
	if (!period) return base;
	const { start, endExclusive } = periodRange(period);
	return base.gte("date", start).lt("date", endExclusive);
};

export interface CashflowBefore {
	income_before: number;
	expenses_before: number;
	adjustments_before: number;
}

// Income, expenses and balance adjustments booked before a YYYY-MM period,
// aggregated in Postgres: the dashboard shows the balance carried into the
// month, and loading every historical row to add it up is not an option.
export const getCashflowBefore = (period: string) =>
	supabase.rpc("cashflow_before", { p_period: period }).maybeSingle<CashflowBefore>();

export interface MonthlyCashflowRow {
	month: string;
	income: number;
	expenses: number;
	adjustments: number;
}

// Income, expenses and balance adjustments grouped by month over an inclusive
// month range, aggregated in Postgres for the Finance page lifetime tiles.
// Months without activity are omitted.
export const getMonthlyCashflow = (from: string, to: string) =>
	supabase.rpc("monthly_cashflow", { p_from: from, p_to: to }).returns<MonthlyCashflowRow[]>();

export interface DailyCashflowRow {
	day: string;
	income: number;
	expenses: number;
	adjustments: number;
}

// Income, expenses and balance adjustments grouped by day over an inclusive
// date range, aggregated in Postgres for the Finance balance chart. Days
// without activity are omitted; the page zero-fills them with `fillDailyGaps`
// from $lib/logic/finance.
export const getDailyCashflow = (from: string, to: string) =>
	supabase.rpc("daily_cashflow", { p_from: from, p_to: to }).returns<DailyCashflowRow[]>();

export interface CashflowBeforeDate {
	income_before: number;
	expenses_before: number;
	adjustments_before: number;
}

// Income, expenses and balance adjustments booked before a day, aggregated in
// Postgres: their sum is the balance the Finance chart starts from.
export const getCashflowBeforeDate = (date: string) =>
	supabase.rpc("cashflow_before_date", { p_date: date }).maybeSingle<CashflowBeforeDate>();

/** One ledger row: a payment (income), an expense (expense) or a balance adjustment. */
export interface CashflowEntry {
	id: string;
	kind: "income" | "expense" | "adjustment";
	/** YYYY-MM-DD */
	date: string;
	/** Income and expense amounts are positive; an adjustment keeps its sign. */
	amount: number;
	/** Renter name for income; note, category or `Expense` for an expense; reason for an adjustment. */
	description: string;
	/** Bill period for income; location name for an expense; null for an adjustment. */
	detail: string | null;
}

const LEDGER_SORTS: Record<string, ListSortColumn> = {
	date: { column: "date" },
	kind: { column: "kind" },
	amount: { column: "amount" },
	description: { column: "description" },
};

// One page of the payments and expenses inside a date range, newest first, for
// the Finance ledger under the balance chart. Paged and sorted in PostgREST so a
// long history never loads in full.
export const listCashflowEntriesPage = (args: PageArgs & { from: string; to: string; kind?: string }) =>
	paged(
		"v_cashflow_entries",
		{
			...args,
			filters: [
				{ column: "date", op: "gte", value: args.from },
				{ column: "date", op: "lte", value: args.to },
				...optionalFilter("kind", "eq", args.kind),
			],
		},
		LEDGER_SORTS,
		[{ key: "date", dir: "desc" }],
	);
