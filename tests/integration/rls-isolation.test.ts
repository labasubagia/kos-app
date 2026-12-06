// Multi-tenant RLS isolation against a live Supabase (local Docker stack or the
// hosted test project). Creates two owners/tenants via the service-role key, then
// asserts each anon client sees only its own rows. Ported from the former
// supabase/tests/e2e.mjs; its generate_bills smoke-call (which only asserted "no
// error") became the scoped-call cases below.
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

/**
 * Run `run` over `items` with at most `limit` in flight.
 *
 * Cleanup deletes every tenant and account this file created. Unlimited
 * concurrency makes a remote endpoint drop requests ("fetch failed"), which is a
 * worse failure than being slow; sequential costs two minutes against a remote
 * database and trips the hook timeout after every test has already passed.
 */
async function pool<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
	const queue = [...items];
	const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
		for (let next = queue.shift(); next !== undefined; next = queue.shift()) await run(next);
	});
	await Promise.all(workers);
}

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

/**
 * One complete tenant graph (location → building → room, renter, active contract,
 * one bill) created with the service role, so a test about foreign keys is not
 * also a test about the owner's own RLS policies.
 */
async function seedGraph(
	admin: SupabaseClient,
	tenantId: string,
	label: string,
): Promise<{
	locationId: string;
	buildingId: string;
	roomId: string;
	renterId: string;
	contractId: string;
	billId: string;
}> {
	const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
		const { data, error } = await admin.from(table).insert(row).select("id").single();
		expect(error, `seed ${table} ${label}: ${error?.message}`).toBeNull();
		return data!.id as string;
	};

	const locationId = await insert("locations", { tenant_id: tenantId, name: `Location ${label}` });
	const buildingId = await insert("buildings", {
		tenant_id: tenantId,
		location_id: locationId,
		name: `Building ${label}`,
	});
	const roomId = await insert("rooms", {
		tenant_id: tenantId,
		building_id: buildingId,
		name: `Room ${label}`,
		capacity: 1,
		monthly_rent: 500000,
	});
	const renterId = await insert("renters", { tenant_id: tenantId, name: `Renter ${label}`, phone: "0812" });
	const contractId = await insert("contracts", {
		tenant_id: tenantId,
		renter_id: renterId,
		room_id: roomId,
		start_date: "2026-01-10",
		monthly_rent: 500000,
	});
	const billId = await insert("bills", {
		tenant_id: tenantId,
		contract_id: contractId,
		period: "2026-01",
		amount: 500000,
		due_date: "2026-01-10",
	});
	return { locationId, buildingId, roomId, renterId, contractId, billId };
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
		// Per tenant the deletes have to keep FK order, but tenants are independent of
		// each other. Cleaning them one after another cost eight sequential requests
		// per tenant - harmless against a local Supabase, two minutes against a remote
		// one, which is long enough to trip the hook timeout after every test passed.
		await pool(createdTenantIds, 3, async (tenantId) => {
			await wipeTenant(admin, tenantId).catch((e: Error) => failures.push(`wipe ${tenantId}: ${e.message}`));
			const { error } = await admin.from("tenants").delete().eq("id", tenantId);
			if (error) failures.push(`delete tenant ${tenantId}: ${error.message}`);
		});
		await pool(createdUserIds, 3, async (id) => {
			const { error } = await admin.auth.admin.deleteUser(id);
			if (error) failures.push(`delete user ${id}: ${error.message}`);
		});
		if (failures.length) throw new Error(`rls-isolation cleanup: ${failures.join("; ")}`);
		// Cleanup is not part of any assertion, and it deletes every tenant and account
		// this file made - sequentially, one request each. Against a remote database
		// (a local run pointed at staging) 60s is not enough and the whole suite goes
		// red with a hook timeout after every test has already passed.
	}, 120_000);

	async function makeUser(prefix: string): Promise<{ id: string; email: string }> {
		const email = `${prefix}-${Date.now()}@test.dev`;
		const { data, error } = await admin.auth.admin.createUser({
			email,
			password: "test-pass-123",
			email_confirm: true,
		});
		expect(error, `createUser ${email}: ${error?.message}`).toBeNull();
		createdUserIds.push(data.user.id);
		return { id: data.user.id, email };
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

	// Issue #138: RLS checks the row being written, so a foreign key alone used to
	// decide whether a cross-tenant reference was allowed. Every reference now
	// carries tenant_id, and Postgres rejects a mismatch before RLS or an RPC can
	// see it.
	it("A cannot reference tenant B's rows from its own", async () => {
		const a = await makeUser("fk-a");
		const b = await makeUser("fk-b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "FK Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "FK Tenant B");
		createdTenantIds.push(tenantB);

		const graphA = await seedGraph(admin, tenantA, "A");
		const graphB = await seedGraph(admin, tenantB, "B");

		// payments.bill_id → bills: A cannot pay B's bill.
		const { error: payErr } = await clientA.from("payments").insert({
			tenant_id: tenantA,
			bill_id: graphB.billId,
			amount: 100000,
		});
		expect(payErr, "A recording a payment on B's bill must be rejected").not.toBeNull();

		// contracts.renter_id → renters: A cannot contract B's renter in A's room.
		// A fresh room is used on purpose: graphA.roomId already holds an active
		// contract, so reusing it would be rejected by contracts_single_active_idx
		// and would prove nothing about the foreign key.
		const { data: spareRoom, error: spareErr } = await admin
			.from("rooms")
			.insert({ tenant_id: tenantA, building_id: graphA.buildingId, name: "Room A spare", monthly_rent: 500000 })
			.select("id")
			.single();
		expect(spareErr, `seed spare room: ${spareErr?.message}`).toBeNull();

		const { error: renterErr } = await clientA.from("contracts").insert({
			tenant_id: tenantA,
			renter_id: graphB.renterId,
			room_id: spareRoom!.id,
			start_date: "2026-02-01",
			monthly_rent: 500000,
		});
		expect(renterErr?.code, "A referencing B's renter must be rejected by the tenant-bound FK").toBe("23503");

		// contracts.room_id → rooms: B's room cannot be used by A either.
		const { error: roomErr } = await clientA.from("contracts").insert({
			tenant_id: tenantA,
			renter_id: graphA.renterId,
			room_id: graphB.roomId,
			start_date: "2026-02-01",
			monthly_rent: 500000,
		});
		expect(roomErr, "A referencing B's room must be rejected").not.toBeNull();

		// expenses.location_id → locations (nullable parent, still tenant-bound).
		const { error: expenseErr } = await clientA.from("expenses").insert({
			tenant_id: tenantA,
			location_id: graphB.locationId,
			amount: 50000,
			category: "other",
		});
		expect(expenseErr, "A referencing B's location must be rejected").not.toBeNull();

		// The privileged check-in RPC refuses the same reference with a readable error
		// instead of creating an unpayable contract (the old bypass).
		const { error: rpcErr } = await clientA.rpc("check_in_contract", {
			p_renter_id: graphB.renterId,
			p_room_id: graphA.roomId,
			p_start_date: "2026-02-01",
			p_end_date: null,
			p_monthly_rent: 500000,
			p_deposit: 0,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(rpcErr?.message ?? "", "check_in with B's renter must be rejected").toContain(
			"renter belongs to another tenant",
		);

		// Sanity: A can still reference its own rows, so the constraint is not just
		// blocking every write.
		const { error: ownErr } = await clientA.from("payments").insert({
			tenant_id: tenantA,
			bill_id: graphA.billId,
			amount: 100000,
		});
		expect(ownErr, "A paying its own bill: " + ownErr?.message).toBeNull();
	}, 60_000);

	// Issue #139: RLS asks "is the caller an owner?" but not "does an owner remain?",
	// so the last owner could delete or demote themselves and leave the tenant
	// permanently without member management or settings. The guard is a trigger,
	// so it also protects the service role and any future client.
	it("an owner cannot delete or demote the last owner", async () => {
		const a = await makeUser("owner-a");
		const b = await makeUser("owner-b");
		const clientA = await signIn(a.email);
		const tenantA = await createTenant(clientA, "Owner Tenant A");
		createdTenantIds.push(tenantA);

		const { error: demoteErr } = await clientA
			.from("memberships")
			.update({ role: "admin" })
			.eq("tenant_id", tenantA)
			.eq("user_id", a.id);
		expect(demoteErr?.message ?? "", "demoting the last owner must be rejected").toContain(
			"must keep at least one owner",
		);

		const { error: deleteErr } = await clientA
			.from("memberships")
			.delete()
			.eq("tenant_id", tenantA)
			.eq("user_id", a.id);
		expect(deleteErr?.message ?? "", "deleting the last owner must be rejected").toContain(
			"must keep at least one owner",
		);

		// The rejected writes left the tenant manageable: one owner, and the
		// owner-only RPC still works.
		const { data: members, error: membersErr } = await clientA.rpc("tenant_members", { p_tenant: tenantA });
		expect(membersErr, `tenant_members after the rejected writes: ${membersErr?.message}`).toBeNull();
		expect((members ?? []).filter((m) => m.role === "owner").length).toBe(1);

		// With a second owner the same removal is allowed: the rule protects the
		// last owner, not every owner.
		const { data: invitedId, error: inviteErr } = await clientA.rpc("invite_member", { p_email: b.email });
		expect(inviteErr, `invite ${b.email}: ${inviteErr?.message}`).toBeNull();
		const { error: promoteErr } = await clientA
			.from("memberships")
			.update({ role: "owner" })
			.eq("tenant_id", tenantA)
			.eq("user_id", invitedId as string);
		expect(promoteErr, `promote ${b.email}: ${promoteErr?.message}`).toBeNull();

		const { error: removeErr } = await clientA
			.from("memberships")
			.delete()
			.eq("tenant_id", tenantA)
			.eq("user_id", invitedId as string);
		expect(removeErr, `removing the second owner: ${removeErr?.message}`).toBeNull();
	}, 60_000);

	// Issue #143: the same proof for every business table, not just rooms/renters,
	// and for a member whose membership has been revoked.
	it("every business table hides tenant B from tenant A", async () => {
		const a = await makeUser("all-a");
		const b = await makeUser("all-b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "All Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "All Tenant B");
		createdTenantIds.push(tenantB);

		const graphA = await seedGraph(admin, tenantA, "All A");
		const graphB = await seedGraph(admin, tenantB, "All B");

		// payments/expenses have no rows in the seeded graph yet; give B one of each
		// so "nothing foreign is visible" is a real assertion, not a count of zero.
		const { error: paySeedErr } = await admin
			.from("payments")
			.insert({ tenant_id: tenantB, bill_id: graphB.billId, amount: 50000, method: "cash" });
		expect(paySeedErr, `seed B payment: ${paySeedErr?.message}`).toBeNull();
		const { error: expSeedErr } = await admin
			.from("expenses")
			.insert({ tenant_id: tenantB, location_id: graphB.locationId, amount: 10000, category: "water" });
		expect(expSeedErr, `seed B expense: ${expSeedErr?.message}`).toBeNull();

		const tables = ["locations", "buildings", "rooms", "renters", "contracts", "bills"];
		for (const table of tables) {
			const { data: own, error: ownErr } = await clientA.from(table).select("id");
			expect(ownErr, `A reads ${table}: ${ownErr?.message}`).toBeNull();
			expect(own?.length, `A must see its own ${table} rows`).toBeGreaterThan(0);

			const { data: foreign, error: foreignErr } = await clientA.from(table).select("tenant_id");
			expect(foreignErr, `A reads ${table} tenant ids: ${foreignErr?.message}`).toBeNull();
			const foreignTenants = new Set((foreign ?? []).map((row) => (row as { tenant_id: string }).tenant_id));
			expect([...foreignTenants], `A must not see ${table} rows of tenant B`).not.toContain(tenantB);
		}

		for (const table of ["payments", "expenses"]) {
			const { data: foreign, error: foreignErr } = await clientA.from(table).select("tenant_id");
			expect(foreignErr, `A reads ${table}: ${foreignErr?.message}`).toBeNull();
			const foreignTenants = new Set((foreign ?? []).map((row) => (row as { tenant_id: string }).tenant_id));
			expect([...foreignTenants], `A must not see ${table} rows of tenant B`).not.toContain(tenantB);
		}

		// A row B knows the id of is still invisible, not just absent from a list.
		const { data: byId } = await clientA.from("bills").select("id").eq("id", graphB.billId);
		expect(byId ?? [], "A must not read B's bill by id").toHaveLength(0);
		// ... and a write naming it is rejected as well.
		const { error: writeErr } = await clientA.from("bills").delete().eq("id", graphB.billId);
		expect(writeErr, "A deleting B's bill: " + writeErr?.message).toBeNull();
		const { count: stillThere } = await admin
			.from("bills")
			.select("id", { count: "exact", head: true })
			.eq("id", graphB.billId);
		expect(stillThere, "B's bill must survive A's delete").toBe(1);

		// The service-role graph above is visible to its own owner.
		const { data: ownB } = await clientB.from("contracts").select("id").eq("id", graphB.contractId);
		expect(ownB ?? [], "B reads its own contract").toHaveLength(1);
		expect(graphA.contractId).not.toBe(graphB.contractId);
	}, 60_000);

	// Issue #143: a removed admin keeps a valid JWT but must lose the data with the
	// membership row — the token is not the authorization.
	it("a removed member immediately loses access", async () => {
		const owner = await makeUser("revoke-owner");
		const guest = await makeUser("revoke-guest");
		const clientOwner = await signIn(owner.email);
		const clientGuest = await signIn(guest.email);
		const tenant = await createTenant(clientOwner, "Revoke Tenant");
		createdTenantIds.push(tenant);

		await seedGraph(admin, tenant, "Revoke");

		const { error: inviteErr } = await clientOwner.rpc("invite_member", { p_email: guest.email });
		expect(inviteErr, `invite ${guest.email}: ${inviteErr?.message}`).toBeNull();

		const { data: before } = await clientGuest.from("rooms").select("id");
		expect(before?.length, "the invited admin sees the tenant's rooms").toBeGreaterThan(0);

		const { error: removeErr } = await clientOwner
			.from("memberships")
			.delete()
			.eq("tenant_id", tenant)
			.eq("user_id", guest.id);
		expect(removeErr, `remove ${guest.email}: ${removeErr?.message}`).toBeNull();

		for (const table of ["rooms", "renters", "contracts", "bills", "locations", "buildings", "expenses"]) {
			const { data } = await clientGuest.from(table).select("id");
			expect(data ?? [], `a removed member must not read ${table}`).toHaveLength(0);
		}

		// The removed admin cannot invite anyone back in either.
		const { error: inviteAgain } = await clientGuest.rpc("invite_member", { p_email: guest.email });
		expect(inviteAgain, "a removed member must not use the members RPC").not.toBeNull();
	}, 60_000);

	// Confirmed invariant (`docs/02-business-rules.md`, Workspace model): a user
	// holds exactly one membership — one tenant, owner xor admin. Before the unique
	// user_id index, inviting an owner as an admin elsewhere left them with two
	// rows, `loadTenant`'s maybeSingle() errored, and the invitee lost access to
	// both workspaces.
	it("a user cannot belong to a second tenant", async () => {
		const a = await makeUser("one-a");
		const b = await makeUser("one-b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "One Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "One Tenant B");
		createdTenantIds.push(tenantB);

		// The RPC names the workspace the invitee already belongs to, so the owner
		// sees why instead of a constraint string.
		const { error: inviteErr } = await clientA.rpc("invite_member", { p_email: b.email });
		expect(inviteErr, "inviting an owner into another tenant must be rejected").not.toBeNull();
		expect(inviteErr?.message ?? "").toContain("already belongs to a tenant");
		expect(inviteErr?.message ?? "").toContain("One Tenant B");

		// The index, not the guard, is the boundary: even the service role cannot
		// insert the row behind the RPC.
		const { error: directErr } = await admin
			.from("memberships")
			.insert({ user_id: b.id, tenant_id: tenantA, role: "admin" });
		expect(directErr?.message ?? "", "a second membership row must be refused").toContain(
			"memberships_one_per_user_idx",
		);

		// The rejected write left B exactly as they were: one tenant, still owner.
		const { data: memberships } = await admin.from("memberships").select("tenant_id, role").eq("user_id", b.id);
		expect(memberships).toEqual([{ tenant_id: tenantB, role: "owner" }]);
		const { data: ownRooms, error: ownErr } = await clientB.from("rooms").select("id");
		expect(ownErr, `owner B still reads their own tenant: ${ownErr?.message}`).toBeNull();
		expect(ownRooms ?? []).toHaveLength(0);
	}, 60_000);

	// Issue #143: a tenant-A caller must not be able to move B's money through the
	// privileged RPCs, even with B's contract id in hand.
	it("A cannot generate bills or record payments for tenant B", async () => {
		const a = await makeUser("money-a");
		const b = await makeUser("money-b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "Money Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "Money Tenant B");
		createdTenantIds.push(tenantB);

		await seedGraph(admin, tenantA, "Money A");
		const graphB = await seedGraph(admin, tenantB, "Money B");

		const { error: payErr } = await clientA.rpc("record_payment", {
			p_contract_id: graphB.contractId,
			p_amount: 100000,
			p_method: "cash",
		});
		expect(payErr?.message ?? "", "A recording a payment on B's contract must be rejected").toContain(
			"not a member of this tenant",
		);

		const { error: billErr } = await clientA.rpc("generate_bills_for_contract", {
			p_period: "2026-01",
			p_contract_id: graphB.contractId,
		});
		expect(billErr?.message ?? "", "A generating bills for B's contract must be rejected").toContain(
			"not a member of this tenant",
		);

		const { error: tenantErr } = await clientA.rpc("generate_bills_for_tenant", {
			p_period: "2026-02",
			p_tenant_id: tenantB,
		});
		expect(tenantErr?.message ?? "", "A generating bills for B's workspace must be rejected").toContain(
			"not a member of this tenant",
		);

		// The legacy entry point (#157/#159, hardened in #161) keeps an unscoped
		// branch for the monthly cron, so no signed-in caller may execute it at all.
		const { error: legacyErr } = await clientA.rpc("generate_bills", {
			p_period: "2026-01",
			p_contract_id: graphB.contractId,
		});
		expect(legacyErr?.message ?? "", "generate_bills must not be executable by a signed-in user").toMatch(
			/permission denied/,
		);

		// The internal helper is what actually writes; no HTTP role may reach it.
		const { error: helperErr } = await clientA.rpc("generate_bills_in_scope", {
			p_period: "2026-01",
			p_contract_id: null,
			p_tenant_ids: [tenantB],
		});
		expect(helperErr?.message ?? "", "generate_bills_in_scope must not be executable by a signed-in user").toMatch(
			/permission denied/,
		);

		// What a signed-in user *can* do: bill their own memberships.
		const { error: ownErr } = await clientA.rpc("generate_bills_for_tenant", { p_period: "2026-03" });
		expect(ownErr, `A generating bills for its own tenants: ${ownErr?.message}`).toBeNull();

		// Nothing was written into B by any of the rejected calls.
		const { count: bBills } = await admin
			.from("bills")
			.select("id", { count: "exact", head: true })
			.eq("tenant_id", tenantB);
		expect(bBills, "B must still have only its seeded bill").toBe(1);
	}, 60_000);

	// The monthly cron runs `select public.generate_bills()` with no JWT, so the
	// caller check must be skipped for the service role instead of made stricter.
	// (#161 revoked the grant from `authenticated`; the service role keeps it.)
	it("the service role still generates bills without a caller", async () => {
		const a = await makeUser("cron-a");
		const b = await makeUser("cron-b");
		const clientA = await signIn(a.email);
		const clientB = await signIn(b.email);
		const tenantA = await createTenant(clientA, "Cron Tenant A");
		createdTenantIds.push(tenantA);
		const tenantB = await createTenant(clientB, "Cron Tenant B");
		createdTenantIds.push(tenantB);
		await seedGraph(admin, tenantA, "Cron A");
		const graphB = await seedGraph(admin, tenantB, "Cron B");

		const { data, error } = await admin.rpc("generate_bills", {
			p_period: "2026-05",
			p_contract_id: graphB.contractId,
		});
		expect(error, `service-role generate_bills: ${error?.message}`).toBeNull();
		expect(data, "one bill for the targeted contract").toBe(1);

		// Count the targeted period, not the tenant. The unscoped cron branch this test
		// exercises is global by design, so a second cron test running at the same
		// moment bills this tenant for its own month: a tenant-wide count then reads 3
		// and the failure points at scoping it has nothing to do with (#194).
		const countIn = async (tenantId: string, period: string): Promise<number> => {
			const { count } = await admin
				.from("bills")
				.select("id", { count: "exact", head: true })
				.eq("tenant_id", tenantId)
				.eq("period", period);
			return count ?? 0;
		};

		expect(await countIn(tenantB, "2026-05"), "the cron path billed the targeted contract's period").toBe(1);
		expect(await countIn(tenantB, "2026-01"), "the seeded bill is untouched").toBe(1);
		expect(await countIn(tenantA, "2026-05"), "the cron path bills only the contract it was given").toBe(0);
	}, 60_000);
});
