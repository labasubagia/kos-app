// Cash carried into a month (issue #122).
//
// The dashboard cash-flow card shows the balance carried into the selected month
// and the balance carried out. Both depend on `cashflow_before` aggregating every
// payment and expense booked *before* that month in Postgres: a boundary that is
// a day off, a missing side of the ledger or a period typed wrongly would show an
// owner a wrong cash position.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SupabaseClient } from "@supabase/supabase-js";
import { dbClient, hasCreds, requireCreds } from "../support/db";

requireCreds();

/** Shift a YYYY-MM period by `months` (negative goes back). */
function monthOffset(months: number): string {
	const d = new Date();
	const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
	return shifted.toISOString().slice(0, 7);
}

const sum = (rows: { amount: number }[] | null) => (rows ?? []).reduce((s, r) => s + Number(r.amount), 0);

interface CashflowBefore {
	income_before: number;
	expenses_before: number;
}

describe.skipIf(!hasCreds)("cashflow_before", () => {
	let c: SupabaseClient;
	let tid: string;
	const createdExpenses: string[] = [];

	beforeAll(async () => {
		c = await dbClient();
		const { data: member } = await c.from("memberships").select("tenant_id").limit(1).single();
		if (!member) throw new Error("no membership for test account");
		tid = member.tenant_id as string;
	}, 30_000);

	afterAll(async () => {
		for (const id of createdExpenses) await c.from("expenses").delete().eq("id", id);
	}, 30_000);

	async function cashflowBefore(period: string): Promise<CashflowBefore> {
		const { data, error } = await c.rpc("cashflow_before", { p_period: period }).maybeSingle();
		expect(error).toBeNull();
		return data as CashflowBefore;
	}

	it("matches the payments and expenses booked before the month", async () => {
		const period = monthOffset(0); // the current month has history before it
		const start = `${period}-01`;
		const [payments, expenses] = await Promise.all([
			c.from("payments").select("amount").lt("date", start),
			c.from("expenses").select("amount").lt("date", start),
		]);
		expect(payments.error).toBeNull();
		expect(expenses.error).toBeNull();

		const row = await cashflowBefore(period);
		expect(Number(row.income_before)).toBe(sum(payments.data));
		expect(Number(row.expenses_before)).toBe(sum(expenses.data));
	}, 30_000);

	it("moves an expense booked in the previous month into the carried-in balance", async () => {
		const period = monthOffset(0);
		const before = await cashflowBefore(period);

		const inserted = await c
			.from("expenses")
			.insert({ tenant_id: tid, amount: 50_000, date: `${monthOffset(-1)}-15` })
			.select()
			.single();
		expect(inserted.error).toBeNull();
		createdExpenses.push(inserted.data.id);

		const after = await cashflowBefore(period);
		expect(Number(after.expenses_before) - Number(before.expenses_before)).toBe(50_000);
		expect(Number(after.income_before)).toBe(Number(before.income_before));
	}, 30_000);

	it("excludes a row dated on the first day of the month but counts the day before", async () => {
		// The boundary must be strict: an expense dated on the 1st belongs to the
		// month itself, one dated the day before is carried in. Read through the
		// RPC so a wrong comparison (<= instead of <, or a UTC/midnight slip) shows
		// up here. Deltas only: other suites post payments and expenses of their own.
		const period = monthOffset(-1);
		const before = await cashflowBefore(period);
		const beforeNext = await cashflowBefore(monthOffset(0));

		const onFirstDay = await c
			.from("expenses")
			.insert({ tenant_id: tid, amount: 40_000, date: `${period}-01` })
			.select("id")
			.single();
		expect(onFirstDay.error).toBeNull();
		createdExpenses.push(onFirstDay.data.id);

		const dayBefore = await c
			.from("expenses")
			.insert({ tenant_id: tid, amount: 10_000, date: `${monthOffset(-2)}-28` })
			.select("id")
			.single();
		expect(dayBefore.error).toBeNull();
		createdExpenses.push(dayBefore.data.id);

		const after = await cashflowBefore(period);
		const afterNext = await cashflowBefore(monthOffset(0));
		// The 1st is inside the month: not carried into it, but carried into the next.
		expect(Number(after.expenses_before) - Number(before.expenses_before)).toBe(10_000);
		expect(Number(afterNext.expenses_before) - Number(beforeNext.expenses_before)).toBe(50_000);
		// Income is untouched by expenses.
		expect(Number(after.income_before)).toBe(Number(before.income_before));
	}, 30_000);

	it("rejects a malformed period", async () => {
		const { error } = await c.rpc("cashflow_before", { p_period: "2026-13" });
		expect(error).not.toBeNull();
	});
});
