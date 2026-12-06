// The last-owner guard: a tenant that loses its final owner can never be managed
// again, so the trigger refuses the write instead of leaving a dead workspace.
//
// The guard is a trigger, not an RPC, so it is reached the way the app reaches it —
// through the `memberships` policies as the owner — plus one case with a second
// owner, which is the situation the message tells you to create.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOwnTenantCreds, ownTenantClient, type OwnTenant } from "../support/own-tenant";
import { serviceClient } from "../support/service";

describe.skipIf(!hasOwnTenantCreds())("memberships_guard_last_owner", () => {
	let own: OwnTenant;
	let c: SupabaseClient;
	/** The signed-in owner's own auth id: `OwnTenant` carries the tenant, not the user. */
	let me = "";
	const extraUserIds: string[] = [];

	beforeAll(async () => {
		own = await ownTenantClient("last-owner");
		c = own.client;
		const { data, error } = await c.auth.getUser();
		if (error || !data.user) throw new Error(`getUser: ${error?.message ?? "no user"}`);
		me = data.user.id;
	}, 60_000);

	afterAll(async () => {
		await own?.dispose();
		// The extra accounts are not part of `own`, so the fixture cannot delete them.
		const admin = serviceClient();
		for (const id of extraUserIds) await admin.auth.admin.deleteUser(id);
	}, 60_000);

	/** A second, confirmed account owned by the service role — no email is sent. */
	async function extraUser(): Promise<string> {
		const admin = serviceClient();
		const email = `last-owner-extra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}@test.dev`;
		const { data, error } = await admin.auth.admin.createUser({
			email,
			password: "test-pass-123",
			email_confirm: true,
		});
		if (error || !data.user) throw new Error(`createUser: ${error?.message ?? "no user"}`);
		extraUserIds.push(data.user.id);
		return data.user.id;
	}

	async function membershipOf(userId: string) {
		const { data, error } = await c
			.from("memberships")
			.select("user_id, role")
			.eq("tenant_id", own.tenantId)
			.eq("user_id", userId)
			.single();
		if (error) throw error;
		return data;
	}

	it("refuses to demote and to delete the only owner", async () => {
		const demote = await c
			.from("memberships")
			.update({ role: "admin" })
			.eq("tenant_id", own.tenantId)
			.eq("user_id", me);
		expect(demote.error?.message).toMatch(/must keep at least one owner/);

		const remove = await c.from("memberships").delete().eq("tenant_id", own.tenantId).eq("user_id", me);
		expect(remove.error?.message).toMatch(/must keep at least one owner/);

		// Still owner, so the workspace is still manageable — that is what the guard buys.
		const { data: roles } = await c.from("memberships").select("role").eq("tenant_id", own.tenantId);
		expect(roles?.map((m) => m.role)).toEqual(["owner"]);
	});

	it("allows the demotion once a second owner exists", async () => {
		const userId = await extraUser();
		const added = await c
			.from("memberships")
			.insert({ tenant_id: own.tenantId, user_id: userId, role: "owner" })
			.select("user_id, role")
			.single();
		expect(added.error, `insert second owner: ${added.error?.message}`).toBeNull();

		const demote = await c
			.from("memberships")
			.update({ role: "admin" })
			.eq("tenant_id", own.tenantId)
			.eq("user_id", me);
		expect(demote.error).toBeNull();
		expect((await membershipOf(me)).role).toBe("admin");
		expect((await membershipOf(userId)).role).toBe("owner");
	});
});
