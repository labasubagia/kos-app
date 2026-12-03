// Delete accounts a crashed worker left behind.
//
// Per-test tenants are disposed in the fixture's teardown, but a killed worker
// skips teardown: the account and its tenant stay. `--retries=2` and a timeout can
// leave a handful per run, and they accumulate in the "all tenants" sweep assertions
// of the cron tests. One hour of age is the guard: it is far longer than a run, so
// a concurrent job's fresh accounts are never touched.
import type { FullConfig } from "@playwright/test";
import { hasServiceCreds, serviceClient } from "../../tests/support/service";
import { wipeTenant } from "../../tests/support/tenant-reset";

const MAX_AGE_MS = 60 * 60 * 1000;

export default async function globalSetup(_config: FullConfig): Promise<void> {
	if (!hasServiceCreds()) return;
	const admin = serviceClient();
	const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
	if (error) throw new Error(`global setup: listUsers: ${error.message}`);

	const now = Date.now();
	const stale = (data?.users ?? []).filter(
		(u) => u.email?.endsWith("@test.dev") && now - Date.parse(u.created_at) > MAX_AGE_MS,
	);
	if (!stale.length) return;

	for (const user of stale) {
		const { data: memberships } = await admin.from("memberships").select("tenant_id").eq("user_id", user.id);
		for (const membership of memberships ?? []) {
			const tenantId = membership.tenant_id as string;
			// `contracts.room_id`/`renter_id` are ON DELETE RESTRICT, so the rows go
			// before the tenant; the service role bypasses RLS but still filters by
			// `tenant_id`, so no other owner's data is reachable.
			await wipeTenant(admin, tenantId);
			await admin.from("tenants").delete().eq("id", tenantId);
		}
		await admin.auth.admin.deleteUser(user.id);
	}
	console.log(`e2e: swept ${stale.length} stale test account(s)`);
}
