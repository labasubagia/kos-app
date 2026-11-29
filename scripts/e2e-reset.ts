#!/usr/bin/env node
// Inspect (default) or wipe (--force) the e2e tenant from `.env`.
//
//   npm run e2e:reset            # read-only per-table row counts
//   npm run e2e:reset -- --force # delete every row of that tenant
//
// Same helper the Playwright setup/teardown projects use, so the CLI and the
// suite cannot drift apart. Needs Node >= 22.18 for native TypeScript.
import { E2E_EMAIL, dbClient, hasCreds } from "../tests/support/db.ts";
import {
	TENANT_TABLES,
	type TenantRowCounts,
	formatCounts,
	resolveTenant,
	resetTenant,
	tenantRowCounts,
	totalRows,
} from "../tests/support/tenant-reset.ts";

const force = process.argv.includes("--force");

function report(title: string, counts: TenantRowCounts): void {
	console.log(`${title} (${totalRows(counts)} rows)`);
	for (const table of TENANT_TABLES) console.log(`  ${table.padEnd(10)} ${counts[table]}`);
}

if (!hasCreds()) {
	console.error(
		"missing env: E2E_EMAIL / E2E_PASS / PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY (see .env.example)",
	);
	process.exit(1);
}

const client = await dbClient();
const tenant = await resolveTenant(client);
console.log(`account: ${E2E_EMAIL}`);
console.log(`tenant:  "${tenant.name}" ${tenant.id}`);

if (!force) {
	report("current rows (read-only; pass --force to wipe)", await tenantRowCounts(client, tenant.id));
	process.exit(0);
}

const { before, after } = await resetTenant(client);
report("before", before);
report("after", after);
console.log(formatCounts(after));
