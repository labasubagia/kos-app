// Authorization regression for issue #137: bill generation must never write
// outside the caller's tenants, whether through the legacy signature or the
// scoped replacements. The no-JWT cron path may still bill every tenant.
//
// Runs in CI against the local Supabase stack (SERVICE_ROLE_KEY injected by
// e2e.yml). Skips locally without credentials. No hosted project is contacted.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "../support/db";
import { isoPeriod, shiftPeriod } from "../support/dates";
import { hasServiceCreds, serviceClient } from "../support/service";
import { wipeTenant } from "../support/tenant-reset";

const SKIP = !(SUPABASE_URL && SUPABASE_ANON_KEY && hasServiceCreds());
const PASSWORD = "test-pass-123";

/** A cron call result: the row count it wrote, or the Postgres error. */
type CronResult = { data: number | null; error: { code?: string; message: string } | null };
const period = isoPeriod();

/** The period `offset` months from this one, in the business timezone. */
const monthOffset = (offset: number) => shiftPeriod(isoPeriod(), offset);

async function seedContract(c: SupabaseClient, tenantId: string, tag: string): Promise<string> {
	const suffix = `${tag}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
	const loc = await c
		.from("locations")
		.insert({ tenant_id: tenantId, name: `Loc ${suffix}` })
		.select("id")
		.single();
	expect(loc.error, `location ${tag}: ${loc.error?.message}`).toBeNull();
	const bld = await c
		.from("buildings")
		.insert({ tenant_id: tenantId, location_id: loc.data.id, name: `Bld ${suffix}` })
		.select("id")
		.single();
	expect(bld.error, `building ${tag}: ${bld.error?.message}`).toBeNull();
	const room = await c
		.from("rooms")
		.insert({
			tenant_id: tenantId,
			building_id: bld.data.id,
			name: `Room ${suffix}`,
			monthly_rent: 100000,
		})
		.select("id")
		.single();
	expect(room.error, `room ${tag}: ${room.error?.message}`).toBeNull();
	const renter = await c
		.from("renters")
		.insert({ tenant_id: tenantId, name: `Renter ${suffix}`, phone: "081200000001" })
		.select("id")
		.single();
	expect(renter.error, `renter ${tag}: ${renter.error?.message}`).toBeNull();
	const contract = await c
		.from("contracts")
		.insert({
			tenant_id: tenantId,
			renter_id: renter.data.id,
			room_id: room.data.id,
			start_date: "2020-01-01",
			end_date: null,
			monthly_rent: 100000,
		})
		.select("id")
		.single();
	expect(contract.error, `contract ${tag}: ${contract.error?.message}`).toBeNull();
	return contract.data.id as string;
}

describe.skipIf(SKIP)("generate_bills tenant scoping", () => {
	const createdUsers: string[] = [];
	const createdTenants: string[] = [];
	let admin: SupabaseClient;

	beforeAll(() => {
		admin = serviceClient();
	}, 30_000);

	afterAll(async () => {
		const failures: string[] = [];
		for (const tenantId of createdTenants) {
			await wipeTenant(admin, tenantId).catch((e: Error) => failures.push(`wipe ${tenantId}: ${e.message}`));
			const { error } = await admin.from("tenants").delete().eq("id", tenantId);
			if (error) failures.push(`delete tenant ${tenantId}: ${error.message}`);
		}
		for (const id of createdUsers) {
			const { error } = await admin.auth.admin.deleteUser(id);
			if (error) failures.push(`delete user ${id}: ${error.message}`);
		}
		if (failures.length) throw new Error(`generate-bills authz cleanup: ${failures.join("; ")}`);
	}, 60_000);

	async function makeOwner(prefix: string): Promise<{ client: SupabaseClient; tenantId: string }> {
		const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
		const email = `${prefix}-${suffix}@test.dev`;
		const { data, error } = await admin.auth.admin.createUser({
			email,
			password: PASSWORD,
			email_confirm: true,
		});
		expect(error, `createUser ${email}: ${error?.message}`).toBeNull();
		const userId = data.user.id;
		createdUsers.push(userId);

		const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
		const { error: signErr } = await client.auth.signInWithPassword({ email, password: PASSWORD });
		expect(signErr, `signIn ${email}: ${signErr?.message}`).toBeNull();

		const { data: tenantId, error: tenantErr } = await client.rpc("create_tenant_as_owner", {
			tenant_name: `${prefix} ${suffix}`,
		});
		expect(tenantErr, `create tenant ${email}: ${tenantErr?.message}`).toBeNull();
		const tid = tenantId as string;
		createdTenants.push(tid);
		return { client, tenantId: tid };
	}

	async function billCount(contractId: string): Promise<number> {
		const { count, error } = await admin
			.from("bills")
			.select("id", { count: "exact", head: true })
			.eq("contract_id", contractId);
		expect(error, `count bills: ${error?.message}`).toBeNull();
		return count ?? 0;
	}

	// #161: the legacy signature keeps the cron's unscoped branch, so it is
	// service-role only. A signed-in caller cannot reach it at all — not even for
	// its own tenant.
	it("keeps the unscoped generate_bills signature to the service role", async () => {
		const a = await makeOwner("legacy-a");
		const b = await makeOwner("legacy-b");
		const aContract = await seedContract(a.client, a.tenantId, "legacy-a");
		const bContract = await seedContract(b.client, b.tenantId, "legacy-b");

		const { error } = await a.client.rpc("generate_bills", { p_period: period });
		expect(error?.message ?? "", "a signed-in user must not execute generate_bills").toMatch(/permission denied/);

		const foreign = await a.client.rpc("generate_bills", { p_period: period, p_contract_id: bContract });
		expect(foreign.error, "nor with a foreign contract id").not.toBeNull();
		expect(await billCount(aContract), "no bill was written for anyone").toBe(0);
		expect(await billCount(bContract)).toBe(0);
	}, 60_000);

	// #157 reported "another owner generated next month and bills appeared in my
	// workspace". The seeded contract starts in 2020, so every one of these months
	// is inside its window and would gain a bill if the tenant filter were missing.
	it("leaves another workspace untouched for a past, current and future month", async () => {
		const a = await makeOwner("iso-a");
		const b = await makeOwner("iso-b");
		const aContract = await seedContract(a.client, a.tenantId, "iso-a");
		const bContract = await seedContract(b.client, b.tenantId, "iso-b");

		const cases = [
			{ label: "past", month: monthOffset(-2) },
			{ label: "current", month: monthOffset(0) },
			{ label: "future", month: monthOffset(1) },
		];

		let aBills = 0;
		for (const { label, month } of cases) {
			const { error } = await a.client.rpc("generate_bills_for_tenant", {
				p_period: month,
				p_tenant_id: a.tenantId,
			});
			expect(error, `A generating the ${label} month (${month}): ${error?.message}`).toBeNull();

			aBills += 1;
			expect(await billCount(aContract), `A has its own ${label} bill (${month})`).toBe(aBills);
			expect(await billCount(bContract), `B has no bill from A's ${label} generation (${month})`).toBe(0);
		}

		// The legacy signature stays unavailable, so no month can be billed through it.
		for (const { label, month } of cases) {
			const legacy = await a.client.rpc("generate_bills", { p_period: month });
			expect(legacy.error?.message ?? "", `legacy generate_bills (${label}): must be denied`).toMatch(
				/permission denied/,
			);
		}
		expect(await billCount(bContract), "B still has nothing").toBe(0);

		// And the other direction: B billing its own workspace must leave A alone.
		const future = monthOffset(1);
		const bOwn = await b.client.rpc("generate_bills_for_tenant", { p_period: future, p_tenant_id: b.tenantId });
		expect(bOwn.error, `B generating its own ${future}: ${bOwn.error?.message}`).toBeNull();
		expect(await billCount(bContract), "B billed only its own contract").toBe(1);
		expect(await billCount(aContract), "A's bills are unchanged by B's generation").toBe(aBills);
	}, 120_000);

	it("rejects a foreign contract id on the scoped RPC", async () => {
		const a = await makeOwner("a");
		const b = await makeOwner("b");
		const bContract = await seedContract(b.client, b.tenantId, "b");
		const { error } = await a.client.rpc("generate_bills_for_contract", {
			p_period: period,
			p_contract_id: bContract,
		});
		expect(error, "tenant A must not bill tenant B's contract").not.toBeNull();
		expect(await billCount(bContract)).toBe(0);
	}, 60_000);

	it("generates bills only for the caller's tenants", async () => {
		const a = await makeOwner("a2");
		const b = await makeOwner("b2");
		const aContract = await seedContract(a.client, a.tenantId, "a2");
		const bContract = await seedContract(b.client, b.tenantId, "b2");

		const { data, error } = await a.client.rpc("generate_bills_for_tenant", { p_period: period });
		expect(error, `generate_bills_for_tenant: ${error?.message}`).toBeNull();
		expect(data).toBe(1);
		expect(await billCount(aContract)).toBe(1);
		expect(await billCount(bContract)).toBe(0);
	}, 60_000);

	it("bills only the named workspace when p_tenant_id is supplied", async () => {
		const a = await makeOwner("workspace-a");
		const b = await makeOwner("workspace-b");
		const aContract = await seedContract(a.client, a.tenantId, "workspace-a");
		const bContract = await seedContract(b.client, b.tenantId, "workspace-b");

		const { data, error } = await a.client.rpc("generate_bills_for_tenant", {
			p_period: period,
			p_tenant_id: a.tenantId,
		});
		expect(error, `generate_bills_for_tenant with workspace: ${error?.message}`).toBeNull();
		expect(data).toBe(1);
		expect(await billCount(aContract)).toBe(1);
		expect(await billCount(bContract)).toBe(0);

		const foreign = await a.client.rpc("generate_bills_for_tenant", {
			p_period: period,
			p_tenant_id: b.tenantId,
		});
		expect(foreign.error, "a must not name b's workspace").not.toBeNull();
		expect(await billCount(bContract)).toBe(0);
	}, 60_000);

	it("keeps the no-JWT cron path global", async () => {
		const a = await makeOwner("cron-a");
		const b = await makeOwner("cron-b");
		const aContract = await seedContract(a.client, a.tenantId, "cron-a");
		const bContract = await seedContract(b.client, b.tenantId, "cron-b");

		const { data, error } = (await admin.rpc("generate_bills", { p_period: period })) as CronResult;
		expect(error, `cron generate_bills: ${error?.message}`).toBeNull();
		expect(data).toBeGreaterThanOrEqual(2);
		expect(await billCount(aContract)).toBe(1);
		expect(await billCount(bContract)).toBe(1);
	}, 60_000);

	// #201: one owner's departure must not stop the sweep for everyone else. This
	// variant deletes the workspace *before* the call, so it is deterministic; the
	// mid-sweep race the issue names is what the removed retry used to hide.
	it("bills the remaining tenants after one workspace is deleted", async () => {
		const gone = await makeOwner("gone");
		const kept = await makeOwner("kept");
		await seedContract(gone.client, gone.tenantId, "gone");
		const keptContract = await seedContract(kept.client, kept.tenantId, "kept");

		// Cascades the contract and any bill of that tenant, exactly like an owner
		// closing their boarding house.
		const { error: deleteErr } = await admin.from("tenants").delete().eq("id", gone.tenantId);
		expect(deleteErr, `delete the departed workspace: ${deleteErr?.message}`).toBeNull();

		const { data, error } = (await admin.rpc("generate_bills", { p_period: period })) as CronResult;
		expect(error, `cron generate_bills after a workspace deletion: ${error?.message}`).toBeNull();
		expect(data, "the departed workspace contributes no bill").toBeGreaterThanOrEqual(1);
		expect(await billCount(keptContract), "the remaining tenant is still billed").toBe(1);
	}, 60_000);

	it("does not expose the billing RPCs to anon", async () => {
		const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
		const attempts = [
			anon.rpc("generate_bills", { p_period: period }),
			anon.rpc("generate_bills_in_scope", { p_period: period }),
			anon.rpc("generate_bills_for_contract", {
				p_period: period,
				p_contract_id: "00000000-0000-0000-0000-000000000000",
			}),
			anon.rpc("generate_bills_for_tenant", { p_period: period }),
		];
		for (const attempt of attempts) {
			const { error } = await attempt;
			expect(error, "anon must not execute any billing RPC").not.toBeNull();
		}
	}, 60_000);
});
