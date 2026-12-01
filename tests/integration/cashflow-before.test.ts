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

	it("excludes the selected month's own rows", async () => {
		const period = monthOffset(-1); // a whole month of its own
		const start = `${period}-01`;
		const end = `${monthOffset(0)}-01`;
		const [payments, expenses] = await Promise.all([
			c.from("payments").select("amount").gte("date", start).lt("date", end),
			c.from("expenses").select("amount").gte("date", start).lt("date", end),
		]);
		const monthRows = sum(payments.data) - sum(expenses.data);

		// The next month carries in what this one did, and this month's own
		// figures are not part of its carried-in balance.
		const thisMonth = await cashflowBefore(period);
		const nextMonth = await cashflowBefore(monthOffset(0));
		expect(Number(nextMonth.income_before) - Number(nextMonth.expenses_before)).toBe(
			Number(thisMonth.income_before) - Number(thisMonth.expenses_before) + monthRows,
		);
	}, 30_000);

	it("rejects a malformed period", async () => {
		const { error } = await c.rpc("cashflow_before", { p_period: "2026-13" });
		expect(error).not.toBeNull();
	});
});
