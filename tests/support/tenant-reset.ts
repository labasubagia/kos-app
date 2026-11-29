// Deterministic reset for the e2e tenant. Pure TS — no vitest/playwright imports.
//
// The account in `.env` is a normal authenticated member, so every statement here
// goes through RLS (`business_delete ... using (is_member(tenant_id))`). Two
// guards make a leak into another owner's data impossible: RLS scopes the rows to
// the signed-in account, and every statement also filters on `tenant_id`.
//
// The tenant, its membership and the auth user are kept: `tenants` has select +
// update policies only, and the account stays reusable across runs.
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Every tenant-scoped table, in FK-safe delete order.
 *
 * `contracts.room_id`/`contracts.renter_id` and `rooms.building_id` are
 * ON DELETE RESTRICT, so children must go first; a single `delete ... tenants`
 * cascade would hit those edges. `tests/unit/tenant-reset.test.ts` fails when a
 * migration adds a tenant table that is missing here.
 */
export const TENANT_TABLES = [
	"payments",
	"bills",
	"contracts",
	"rooms",
	"buildings",
	"locations",
	"expenses",
	"renters",
] as const;

export type TenantTable = (typeof TENANT_TABLES)[number];

export type TenantRowCounts = Record<TenantTable, number>;

/**
 * The tenant this account *owns*.
 *
 * Deliberately not `memberships.limit(1)`: an account can also be invited as an
 * admin into someone else's tenant (`invite_member`), and picking that row would
 * wipe another owner's data. Exactly one owned tenant is required; anything else
 * stops the reset instead of guessing.
 */
export async function resolveTenant(c: SupabaseClient): Promise<{ id: string; name: string }> {
	const { data, error } = await c.from("memberships").select("tenant_id, role");
	if (error) throw new Error(`tenant reset: cannot read membership: ${error.message}`);
	const owned = (data ?? []).filter((m) => m.role === "owner");
	if (owned.length !== 1) {
		throw new Error(
			`tenant reset: expected exactly one owned tenant, found ${owned.length} (of ${data?.length ?? 0} memberships) — refusing to guess`,
		);
	}
	const id = owned[0].tenant_id as string;
	const { data: tenant } = await c.from("tenants").select("name").eq("id", id).maybeSingle();
	return { id, name: (tenant?.name as string | undefined) ?? "unnamed" };
}

/** Row counts per tenant-scoped table (read-only). */
export async function tenantRowCounts(c: SupabaseClient, tenantId: string): Promise<TenantRowCounts> {
	const counts = {} as TenantRowCounts;
	for (const table of TENANT_TABLES) {
		const { count, error } = await c.from(table).select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
		if (error) throw new Error(`tenant reset: count ${table}: ${error.message}`);
		if (count === null) throw new Error(`tenant reset: count ${table}: no count returned`);
		counts[table] = count;
	}
	return counts;
}

/** Total rows across the tenant; 0 means the account holds no business data. */
export function totalRows(counts: TenantRowCounts): number {
	return TENANT_TABLES.reduce((sum, t) => sum + counts[t], 0);
}

/** `payments=3, bills=0, …` — one line for logs. */
export function formatCounts(counts: TenantRowCounts): string {
	return TENANT_TABLES.map((t) => `${t}=${counts[t]}`).join(", ");
}

/**
 * Delete every row of `tenantId` in FK order. Throws on the first failing table —
 * the previous best-effort cleanup dropped Supabase errors and hid residue.
 */
export async function wipeTenant(c: SupabaseClient, tenantId: string): Promise<void> {
	for (const table of TENANT_TABLES) {
		const { error } = await c.from(table).delete().eq("tenant_id", tenantId);
		if (error) throw new Error(`tenant reset: delete ${table}: ${error.message}`);
	}
}

/** Throw unless the tenant holds zero rows in every tenant-scoped table. */
export async function assertTenantEmpty(c: SupabaseClient, tenantId: string): Promise<void> {
	const left = await tenantRowCounts(c, tenantId);
	const dirty = TENANT_TABLES.filter((t) => left[t] > 0);
	if (dirty.length) {
		throw new Error(`tenant reset: residue left in ${dirty.map((t) => `${t}=${left[t]}`).join(", ")}`);
	}
}

/** Wipe the owned tenant and verify it is empty. */
export async function resetTenant(c: SupabaseClient): Promise<{
	tenant: { id: string; name: string };
	before: TenantRowCounts;
	after: TenantRowCounts;
}> {
	const tenant = await resolveTenant(c);
	const before = await tenantRowCounts(c, tenant.id);
	await wipeTenant(c, tenant.id);
	await assertTenantEmpty(c, tenant.id);
	return { tenant, before, after: await tenantRowCounts(c, tenant.id) };
}
