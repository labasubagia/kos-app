// Multi-tenant RLS isolation against a live Supabase (local Docker stack or the
// hosted test project). Creates two owners/tenants via the service-role key, then
// asserts each anon client sees only its own rows. Ported from the former
// supabase/tests/e2e.mjs (its generate_bills smoke-call, which asserted no error,
// was dropped).
//
// Runs in CI: `.github/workflows/e2e.yml` exports SERVICE_ROLE_KEY from the local
// stack. Locally it is skipped unless the same variable is in `.env`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../support/db";
import { hasServiceCreds, serviceClient } from "../support/service";
import { wipeTenant } from "../support/tenant-reset";

// Skip unless base Supabase endpoints + service-role key are configured (CI
// must inject SERVICE_ROLE_KEY; the anon gate fails loudly in CI via
// requireCreds() in billing-flow.test.ts).
const BASE_OK = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
const SKIP = !(BASE_OK && hasServiceCreds());

async function signIn(email: string): Promise<SupabaseClient> {
	const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
	const { error } = await client.auth.signInWithPassword({ email, password: "test-pass-123" });
	expect(error, `signIn ${email}: ${error?.message}`).toBeNull();
	return client;
}

/** Creates the owner's tenant and returns its id (the RPC yields the new uuid). */
async function createTenant(client: SupabaseClient, name: string): Promise<string> {
	const { data, error } = await client.rpc("create_tenant_as_owner", { tenant_name: name });
	expect(error, `create tenant ${name}: ${error?.message}`).toBeNull();
	expect(typeof data, `create tenant ${name}: returned id`).toBe("string");
	return data as string;
}

describe.skipIf(SKIP)("RLS cross-tenant isolation against live Supabase", () => {
	const createdUserIds: string[] = [];
	const createdTenantIds: string[] = [];
	let admin: SupabaseClient;

	beforeAll(() => {
		admin = serviceClient();
	}, 30_000);

	// Rows first (the tenant cascade would hit the RESTRICT edges), then the
	// tenant, then the account: deleting only the user leaves both behind. Errors
	// are collected so one bad table cannot strand the accounts.
	afterAll(async () => {
		const failures: string[] = [];
		for (const tenantId of createdTenantIds) {
			await wipeTenant(admin, tenantId).catch((e: Error) => failures.push(`wipe ${tenantId}: ${e.message}`));
			const { error } = await admin.from("tenants").delete().eq("id", tenantId);
			if (error) failures.push(`delete tenant ${tenantId}: ${error.message}`);
		}
		for (const id of createdUserIds) {
			const { error } = await admin.auth.admin.deleteUser(id);
			if (error) failures.push(`delete user ${id}: ${error.message}`);
		}
		if (failures.length) throw new Error(`rls-isolation cleanup: ${failures.join("; ")}`);
	}, 60_000);

	async function makeUser(prefix: string): Promise<{ email: string }> {
		const email = `${prefix}-${Date.now()}@test.dev`;
		const { data, error } = await admin.auth.admin.createUser({
			email,
			password: "test-pass-123",
			email_confirm: true,
		});
		expect(error, `createUser ${email}: ${error?.message}`).toBeNull();
		createdUserIds.push(data.user.id);
		return { email };
	}

	it("A sees its own rows; B sees zero of A's", async () => {
		const a = await makeUser("a");
		const b = await makeUser("b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "Tenant B");
		createdTenantIds.push(tenantB);

		// rooms.building_id is not null since the locations/buildings migration,
		// so a room needs its location + building and an explicit tenant_id.
		const { data: location, error: loErr } = await clientA
			.from("locations")
			.insert({ tenant_id: tenantA, name: "Location A" })
			.select("id")
			.single();
		expect(loErr, `insert location A: ${loErr?.message}`).toBeNull();

		const { data: building, error: buErr } = await clientA
			.from("buildings")
			.insert({ tenant_id: tenantA, location_id: location!.id, name: "Building A" })
			.select("id")
			.single();
		expect(buErr, `insert building A: ${buErr?.message}`).toBeNull();

		const { error: roomErr } = await clientA
			.from("rooms")
			.insert({
				tenant_id: tenantA,
				building_id: building!.id,
				name: "Room A1",
				capacity: 1,
				monthly_rent: 500000,
			})
			.select()
			.single();
		expect(roomErr, `insert room A: ${roomErr?.message}`).toBeNull();

		const { error: renterErr } = await clientA
			.from("renters")
			.insert({ tenant_id: tenantA, name: "Renter A", phone: "0812" });
		expect(renterErr, `insert renter A: ${renterErr?.message}`).toBeNull();

		const { data: seesA, error: ge } = await clientA.from("rooms").select("id");
		expect(ge, `A read rooms: ${ge?.message}`).toBeNull();
		expect(seesA.length).toBe(1);

		const { data: seesB, error: gb } = await clientB.from("rooms").select("id");
		expect(gb, `B read rooms: ${gb?.message}`).toBeNull();
		expect(seesB.length).toBe(0);

		const { data: rentersB } = await clientB.from("renters").select("id");
		expect(rentersB.length).toBe(0);

		// B must not be able to write into A's tenant either.
		const { error: crossErr } = await clientB
			.from("renters")
			.insert({ tenant_id: tenantA, name: "Sneaky", phone: "0813" });
		expect(crossErr, "B writing into tenant A must be rejected").not.toBeNull();
	}, 60_000);
});
