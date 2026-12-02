// Money aggregates for the dashboard and the Finance page.
//
// Every sum that would otherwise load historical rows is computed in Postgres;
// the client only reads one row per call.
import { supabase } from "$lib/supabase";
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

export interface CashflowBefore {
	income_before: number;
	expenses_before: number;
}

// Income and expenses booked before a YYYY-MM period, aggregated in Postgres:
// the dashboard shows the balance carried into the month, and loading every
// historical row to add it up is not an option.
export const getCashflowBefore = (period: string) =>
	supabase.rpc("cashflow_before", { p_period: period }).maybeSingle<CashflowBefore>();

export interface MonthlyCashflowRow {
	month: string;
	income: number;
	expenses: number;
}

// Income and expenses grouped by month over an inclusive month range, aggregated
// in Postgres for the Finance page. Months without activity are omitted; the
// page zero-fills them with `fillMonthlyGaps` from $lib/logic/finance.
export const getMonthlyCashflow = (from: string, to: string) =>
	supabase.rpc("monthly_cashflow", { p_from: from, p_to: to }).returns<MonthlyCashflowRow[]>();
