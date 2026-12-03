// A throwaway tenant per test file.
//
// The integration suite used to sign every file in as the same seeded demo
// account. That made two kinds of assertion unsafe: one file's inserts moved
// another file's counts, and `monthly_cashflow` compared an RPC against
// whole-table sums that any concurrent writer could shift (#194). Renaming the
// seeded rows would not have helped - the fix is a separate data area, because
// RLS is scoped per tenant.
//
// A fresh auth user owns the tenant: `create_tenant_as_owner` needs a real
// caller, and the service role can only mint the account. So each file gets a
// unique identity (a counter plus a random tail, not a clock alone - two files
// starting in the same millisecond must not collide), and the tenant is created
// through the normal app path rather than by inserting rows behind RLS.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./db";
import { hasServiceCreds, serviceClient } from "./service";
import { wipeTenant } from "./tenant-reset";

/** The password every account made here gets. Exported so a spec signs in with the
 * password the account actually has, not the seeded demo one from `.env`. */
export const OWN_TENANT_PASSWORD = "test-pass-123";
const PASSWORD = OWN_TENANT_PASSWORD;
let seq = 0;

export function hasOwnTenantCreds(): boolean {
	return !!(SUPABASE_URL && SUPABASE_ANON_KEY && hasServiceCreds());
}

export type OwnTenant = {
	/** Signed in as the owner of `tenantId`; RLS scopes every query to it. */
	client: SupabaseClient;
	tenantId: string;
	email: string;
	/** Wipes the tenant, deletes it, then deletes the account. */
	dispose: () => Promise<void>;
};

/**
 * Create a user and its tenant, sign in, and hand back a client scoped to it.
 * Call `dispose()` in `afterAll` - the tenant and account do not clean up on
 * their own, and a leftover tenant keeps appearing in the cron's global sweep.
 */
export async function ownTenantClient(label: string): Promise<OwnTenant> {
	if (!hasOwnTenantCreds()) {
		throw new Error("ownTenantClient: Supabase URL + anon key + SERVICE_ROLE_KEY are required");
	}
	const admin = serviceClient();
	seq += 1;
	const email = `${label}-${Date.now().toString(36)}-${seq}-${Math.random().toString(36).slice(2, 8)}@test.dev`;

	const { data: created, error: userErr } = await admin.auth.admin.createUser({
		email,
		password: PASSWORD,
		email_confirm: true,
	});
	if (userErr || !created.user) throw new Error(`createUser ${email}: ${userErr?.message ?? "no user"}`);
	const userId = created.user.id;

	const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
	const { error: signInErr } = await client.auth.signInWithPassword({ email, password: PASSWORD });
	if (signInErr) {
		// Same leak as below: the account exists and no caller can dispose of it yet.
		await admin.auth.admin.deleteUser(userId);
		throw new Error(`signIn ${email}: ${signInErr.message}`);
	}

	const { data: tenantId, error: tenantErr } = await client.rpc("create_tenant_as_owner", {
		tenant_name: `Test ${label} ${seq}`,
	});
	if (tenantErr || typeof tenantId !== "string") {
		// The account exists by now and nobody holds a dispose() for it: drop it
		// before throwing, or a failing run leaves a user behind for good.
		await admin.auth.admin.deleteUser(userId);
		throw new Error(`create tenant for ${email}: ${tenantErr?.message ?? "no id"}`);
	}

	return {
		client,
		tenantId,
		email,
		dispose: async () => {
			const failures: string[] = [];
			await wipeTenant(admin, tenantId).catch((e: Error) => failures.push(`wipe: ${e.message}`));
			const { error: tenantDelErr } = await admin.from("tenants").delete().eq("id", tenantId);
			if (tenantDelErr) failures.push(`delete tenant: ${tenantDelErr.message}`);
			const { error: userDelErr } = await admin.auth.admin.deleteUser(userId);
			if (userDelErr) failures.push(`delete user: ${userDelErr.message}`);
			if (failures.length) throw new Error(`own-tenant cleanup (${label}): ${failures.join("; ")}`);
		},
	};
}

/** Insert one row with the owner's client and return its id, failing loudly. */
export async function insertOne(client: SupabaseClient, table: string, row: Record<string, unknown>): Promise<string> {
	const { data, error } = await client.from(table).insert(row).select("id").single();
	if (error || !data) throw new Error(`insert ${table}: ${error?.message ?? "no row"}`);
	return data.id as string;
}
