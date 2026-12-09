// Unit coverage for the e2e tenant reset: FK delete order, error propagation,
// residue detection, and the ownership rule that keeps it from touching another
// owner's tenant. Runs in `npm test` (no network, no Playwright).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
	TENANT_TABLES,
	assertTenantEmpty,
	resetTenant,
	resolveTenant,
	totalRows,
	wipeTenant,
} from "../support/tenant-reset";

type State = Partial<Record<string, number>>;
type Membership = { tenant_id: string; role: "owner" | "admin" };

/**
 * Minimal stand-in for the Supabase client: only the chains the reset uses
 * (`from().select(cols, { count, head }).eq()`, `from().select().limit().maybeSingle()`,
 * `from().delete().eq()`), with the same RLS-free behaviour the anon client has
 * inside one tenant.
 */
function fakeClient(opts: { state?: State; memberships?: Membership[]; failOn?: string; residue?: string }): {
	client: SupabaseClient;
	deletes: [string, string, string][];
} {
	const state: State = { ...opts.state };
	const memberships = opts.memberships ?? [{ tenant_id: "T1", role: "owner" }];
	const deletes: [string, string, string][] = [];

	const client = {
		from(table: string) {
			return {
				select(_cols?: string, selectOpts?: { count?: string; head?: boolean }) {
					if (selectOpts?.head) {
						return {
							eq: async (col: string, val: string) => {
								const residue = opts.residue === table ? 2 : 0;
								return { count: residue || state[table] || 0, error: null, col, val };
							},
						};
					}
					if (table === "memberships") {
						return { data: memberships, error: null, limit: () => ({ maybeSingle: async () => ({ data: null }) }) };
					}
					return {
						data: [],
						error: null,
						eq: () => ({ maybeSingle: async () => ({ data: { name: "Tenant One" }, error: null }) }),
					};
				},
				delete() {
					return {
						eq: async (col: string, val: string) => {
							deletes.push([table, col, val]);
							if (opts.failOn === table) return { error: { message: "boom" } };
							state[table] = 0;
							return { error: null };
						},
					};
				},
			};
		},
	} as unknown as SupabaseClient;

	return { client, deletes };
}

const fullState: State = {
	payments: 3,
	bills: 4,
	contracts: 2,
	rooms: 2,
	buildings: 1,
	locations: 1,
	expenses: 5,
	renters: 2,
};

describe("resolveTenant", () => {
	it("returns the owned tenant and its name", async () => {
		const { client } = fakeClient({});
		expect(await resolveTenant(client)).toEqual({ id: "T1", name: "Tenant One" });
	});

	it("ignores tenants the account only administers", async () => {
		const { client } = fakeClient({
			memberships: [
				{ tenant_id: "OTHER-CUSTOMER", role: "admin" },
				{ tenant_id: "T1", role: "owner" },
			],
		});
		expect((await resolveTenant(client)).id).toBe("T1");
	});

	it("refuses instead of guessing when the account owns no tenant", async () => {
		const { client } = fakeClient({ memberships: [{ tenant_id: "OTHER", role: "admin" }] });
		await expect(resolveTenant(client)).rejects.toThrow(/expected exactly one owned tenant, found 0/);
	});

	it("refuses when ownership is ambiguous", async () => {
		const { client } = fakeClient({
			memberships: [
				{ tenant_id: "T1", role: "owner" },
				{ tenant_id: "T2", role: "owner" },
			],
		});
		await expect(resolveTenant(client)).rejects.toThrow(/found 2/);
	});
});

describe("wipeTenant", () => {
	it("deletes in FK order, always scoped to the tenant", async () => {
		const { client, deletes } = fakeClient({ state: fullState });
		await wipeTenant(client, "T1");
		expect(deletes.map(([table]) => table)).toEqual([...TENANT_TABLES]);
		expect(deletes.every(([, col, val]) => col === "tenant_id" && val === "T1")).toBe(true);
	});

	it("propagates a delete error instead of swallowing it", async () => {
		const { client } = fakeClient({ state: fullState, failOn: "contracts" });
		await expect(wipeTenant(client, "T1")).rejects.toThrow(/delete contracts: boom/);
	});
});

describe("assertTenantEmpty", () => {
	it("passes on an empty tenant and reports the row total", async () => {
		const { client } = fakeClient({});
		await expect(assertTenantEmpty(client, "T1")).resolves.toBeUndefined();
	});

	it("fails and names the tables that still hold rows", async () => {
		const { client } = fakeClient({ residue: "rooms" });
		await expect(assertTenantEmpty(client, "T1")).rejects.toThrow(/residue left in rooms=2/);
	});
});

describe("resetTenant", () => {
	it("reports the counts before and after the wipe", async () => {
		const { client } = fakeClient({ state: fullState });
		const { tenant, before, after } = await resetTenant(client);
		expect(tenant.id).toBe("T1");
		expect(totalRows(before)).toBe(Object.values(fullState).reduce((a, b) => a + b, 0));
		expect(totalRows(after)).toBe(0);
	});
});

// The residue check can only be as complete as TENANT_TABLES, so fail loudly
// when a migration adds another tenant-scoped table that the reset would skip.
describe("tenant table coverage", () => {
	const dir = "supabase/migrations";
	const migrations = readdirSync(dir)
		.filter((f) => f.endsWith(".sql"))
		.map((f) => readFileSync(join(dir, f), "utf8"))
		.join("\n");

	/**
	 * Carries a `tenant_id` but is kept on purpose. `memberships` links the account to
	 * its tenant. `money_events` is append-only (#393): the reset leaves it alone and
	 * the tenant delete takes it, which is the one delete the guard allows.
	 */
	const kept = new Set(["memberships", "money_events"]);

	const declared = [...migrations.matchAll(/create table public\.(\w+)\s*\(([\s\S]*?)\n\);/g)]
		.filter(([, , body]) => body.includes("tenant_id"))
		.map(([, table]) => table)
		.filter((table) => !kept.has(table));

	it("knows every table that carries a tenant_id", () => {
		expect(declared.length).toBeGreaterThan(0);
		expect(declared.filter((t) => !(TENANT_TABLES as readonly string[]).includes(t))).toEqual([]);
	});

	it("lists no table that does not exist", () => {
		for (const table of TENANT_TABLES) expect(migrations).toContain(`public.${table}`);
	});
});
