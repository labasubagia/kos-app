// Manual balance adjustments (#439).
//
// An owner who moves from a manual ledger has no payment history. The remaining
// cash is a signed balance adjustment, never income or expense. Each change must
// write one line in the money log. The file owns its tenant, so no other test
// can move its numbers.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, OWN_TENANT_PASSWORD, type OwnTenant } from "../support/own-tenant";
import { hasServiceCreds, serviceClient } from "../support/service";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../support/db";

const SKIP = !(hasOwnTenantCreds() && hasServiceCreds());

type EventRow = {
	id: string;
	kind: string;
	amount: number;
	note: string | null;
	at: string;
};

describe.skipIf(SKIP)("balance_adjustments", () => {
	let own: OwnTenant;
	let c: SupabaseClient;

	beforeAll(async () => {
		own = await ownTenantClient("balance");
		c = own.client;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
	}, 60_000);

	async function events(kind?: string): Promise<EventRow[]> {
		let query = c.from("money_events").select("id, kind, amount, note, at").order("recorded_at");
		if (kind) query = query.eq("kind", kind);
		const { data, error } = await query;
		if (error) throw error;
		return (data ?? []) as EventRow[];
	}

	async function create(date: string, amount: number, reason: string): Promise<string> {
		const { data, error } = await c.rpc("create_balance_adjustment", {
			p_date: date,
			p_amount: amount,
			p_reason: reason,
		});
		if (error) throw new Error(`create_balance_adjustment: ${error.message}`);
		return data as string;
	}

	it("adds an opening balance and writes one money log line", async () => {
		const id = await create("2021-05-10", 750_000, "Opening balance");
		expect(id).toBeTruthy();

		const row = await c
			.from("balance_adjustments")
			.select("id, tenant_id, date, amount, reason, actor")
			.eq("id", id)
			.single();
		expect(row.error).toBeNull();
		expect(row.data?.tenant_id).toBe(own.tenantId);
		expect(row.data?.date).toBe("2021-05-10");
		expect(Number(row.data?.amount)).toBe(750_000);
		expect(row.data?.reason).toBe("Opening balance");
		expect(row.data?.actor).toBeTruthy();

		const [line] = await events("adjustment_added");
		expect(Number(line.amount)).toBe(750_000);
		expect(line.at).toBe("2021-05-10");
		expect(line.note).toBe("Opening balance");

		// The balance enters the aggregates, but not income or expenses.
		const monthly = await c.rpc("monthly_cashflow", { p_from: "2021-05-01", p_to: "2021-05-01" });
		expect(monthly.error).toBeNull();
		expect(monthly.data).toEqual([{ month: "2021-05", income: 0, expenses: 0, adjustments: 750_000 }]);

		const daily = await c.rpc("daily_cashflow", { p_from: "2021-05-10", p_to: "2021-05-10" });
		expect(daily.error).toBeNull();
		expect(daily.data).toEqual([{ day: "2021-05-10", income: 0, expenses: 0, adjustments: 750_000 }]);

		const before = await c.rpc("cashflow_before_date", { p_date: "2021-05-11" }).maybeSingle();
		expect(before.error).toBeNull();
		expect(Number(before.data?.income_before)).toBe(0);
		expect(Number(before.data?.expenses_before)).toBe(0);
		expect(Number(before.data?.adjustments_before)).toBe(750_000);

		const beforeMonth = await c.rpc("cashflow_before", { p_period: "2021-06" }).maybeSingle();
		expect(beforeMonth.error).toBeNull();
		expect(Number(beforeMonth.data?.adjustments_before)).toBe(750_000);

		const ledger = await c
			.from("v_cashflow_entries")
			.select("id, kind, date, amount, description, detail")
			.eq("date", "2021-05-10");
		expect(ledger.error).toBeNull();
		expect(ledger.data).toEqual([
			{
				id,
				kind: "adjustment",
				date: "2021-05-10",
				amount: 750_000,
				description: "Opening balance",
				detail: null,
			},
		]);
	});

	it("records a same-day edit as one line with the signed delta", async () => {
		const id = await create("2021-06-02", 500_000, "Opening balance");
		const beforeCount = (await events("adjustment_updated")).length;

		const { error } = await c.rpc("update_balance_adjustment", {
			p_id: id,
			p_date: "2021-06-02",
			p_amount: 650_000,
			p_reason: "Opening balance corrected",
		});
		expect(error).toBeNull();

		const updated = await c.from("balance_adjustments").select("amount, reason").eq("id", id).single();
		expect(Number(updated.data?.amount)).toBe(650_000);
		expect(updated.data?.reason).toBe("Opening balance corrected");

		const lines = await events("adjustment_updated");
		expect(lines.length).toBe(beforeCount + 1);
		const line = lines.at(-1) as EventRow;
		expect(Number(line.amount)).toBe(150_000);
		expect(line.at).toBe("2021-06-02");
		expect(line.note).toContain("500000");
		expect(line.note).toContain("650000");
		expect(line.note).toContain("Opening balance corrected");
	});

	it("records a date move with one reversal line and one new line", async () => {
		const id = await create("2021-07-05", 400_000, "Moved balance");
		const beforeCount = (await events("adjustment_updated")).length;

		const { error } = await c.rpc("update_balance_adjustment", {
			p_id: id,
			p_date: "2021-08-03",
			p_amount: 400_000,
			p_reason: "Moved balance",
		});
		expect(error).toBeNull();

		const lines = await events("adjustment_updated");
		expect(lines.length).toBe(beforeCount + 2);
		const moved = lines.slice(beforeCount);
		expect(moved.map((l) => l.at)).toEqual(["2021-07-05", "2021-08-03"]);
		expect(moved.map((l) => Number(l.amount))).toEqual([-400_000, 400_000]);

		const july = await c.rpc("monthly_cashflow", { p_from: "2021-07-01", p_to: "2021-07-01" });
		expect((july.data ?? []) as { month: string; adjustments: number }[]).toEqual([]);
		const august = await c.rpc("monthly_cashflow", { p_from: "2021-08-01", p_to: "2021-08-01" });
		expect(august.data).toEqual([{ month: "2021-08", income: 0, expenses: 0, adjustments: 400_000 }]);
	});

	it("deletes an adjustment and records the reverse cash effect", async () => {
		const id = await create("2021-09-09", 300_000, "Temporary balance");

		const { error } = await c.rpc("delete_balance_adjustment", { p_id: id });
		expect(error).toBeNull();

		const gone = await c.from("balance_adjustments").select("id").eq("id", id).maybeSingle();
		expect(gone.data).toBeNull();

		const lines = await events("adjustment_deleted");
		const line = lines.at(-1) as EventRow;
		expect(Number(line.amount)).toBe(-300_000);
		expect(line.at).toBe("2021-09-09");
		expect(line.note).toContain("Temporary balance");

		const monthly = await c.rpc("monthly_cashflow", { p_from: "2021-09-01", p_to: "2021-09-01" });
		expect(monthly.data).toEqual([]);
	});

	it("refuses zero, empty reason and a future date, and writes nothing", async () => {
		const rowsBefore = await c.from("balance_adjustments").select("id");
		const eventsBefore = await events();

		const zero = await c.rpc("create_balance_adjustment", { p_date: "2021-10-01", p_amount: 0, p_reason: "x" });
		expect(zero.error?.message).toContain("amount cannot be zero");

		const noReason = await c.rpc("create_balance_adjustment", { p_date: "2021-10-01", p_amount: 100, p_reason: "   " });
		expect(noReason.error?.message).toContain("reason is required");

		const future = await c.rpc("create_balance_adjustment", { p_date: "2999-01-01", p_amount: 100, p_reason: "x" });
		expect(future.error?.message).toContain("after today");

		const rowsAfter = await c.from("balance_adjustments").select("id");
		expect(rowsAfter.data?.length).toBe(rowsBefore.data?.length);
		expect((await events()).length).toBe(eventsBefore.length);
	});

	it("lets a member read, but only the owner write", async () => {
		const admin = serviceClient();
		const email = `balance-admin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@test.dev`;
		const created = await admin.auth.admin.createUser({ email, password: OWN_TENANT_PASSWORD, email_confirm: true });
		expect(created.error).toBeNull();
		const userId = created.data?.user?.id as string;

		const membership = await admin
			.from("memberships")
			.insert({ user_id: userId, tenant_id: own.tenantId, role: "admin" });
		expect(membership.error).toBeNull();

		const adminClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
		const signedIn = await adminClient.auth.signInWithPassword({ email, password: OWN_TENANT_PASSWORD });
		expect(signedIn.error).toBeNull();

		try {
			const read = await adminClient.from("balance_adjustments").select("id, amount");
			expect(read.error).toBeNull();
			expect((read.data ?? []).length).toBeGreaterThan(0);

			const write = await adminClient.rpc("create_balance_adjustment", {
				p_date: "2021-11-01",
				p_amount: 100_000,
				p_reason: "Admin attempt",
			});
			expect(write.error?.message).toContain("only the owner can change the balance");

			const id = await create("2021-11-02", 50_000, "Owner row");
			const update = await adminClient.rpc("update_balance_adjustment", {
				p_id: id,
				p_date: "2021-11-02",
				p_amount: 60_000,
				p_reason: "Admin update",
			});
			expect(update.error?.message).toContain("only the owner can change the balance");
			const remove = await adminClient.rpc("delete_balance_adjustment", { p_id: id });
			expect(remove.error?.message).toContain("only the owner can change the balance");
		} finally {
			await admin.auth.admin.deleteUser(userId);
		}
	});

	it("hides the rows of a workspace from another owner", async () => {
		const id = await create("2021-12-01", 80_000, "Private balance");
		const other = await ownTenantClient("balance-other");
		try {
			const read = await other.client.from("balance_adjustments").select("id");
			expect(read.error).toBeNull();
			expect(read.data ?? []).toHaveLength(0);

			const update = await other.client.rpc("update_balance_adjustment", {
				p_id: id,
				p_date: "2021-12-01",
				p_amount: 1,
				p_reason: "Other owner",
			});
			expect(update.error?.message).toContain("not a member of this tenant");
			const remove = await other.client.rpc("delete_balance_adjustment", { p_id: id });
			expect(remove.error?.message).toContain("not a member of this tenant");
		} finally {
			await other.dispose();
		}
	});
});
