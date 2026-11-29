#!/usr/bin/env node
// Inspect (default) or wipe (--force) the e2e tenant from `.env`.
//
//   npm run e2e:reset            # read-only per-table row counts
//   npm run e2e:reset -- --force # delete every row of that tenant
//
// Same helper the Playwright setup/teardown projects use, so the CLI and the
// suite cannot drift apart.
import { E2E_EMAIL, dbClient, hasCreds } from "../tests/support/db.ts";
import {
	TENANT_TABLES,
	type TenantTable,
	resolveTenantId,
	resetTenant,
	tenantRowCounts,
	totalRows,
} from "../tests/support/tenant-reset.ts";

const force = process.argv.includes("--force");

function report(title: string, counts: Record<TenantTable, number>): void {
	console.log(title);
	for (const table of TENANT_TABLES) console.log(`  ${table.padEnd(10)} ${counts[table]}`);
	console.log(`  ${"total".padEnd(10)} ${totalRows(counts)}`);
}

if (!hasCreds()) {
	console.error(
		"missing env: E2E_EMAIL / E2E_PASS / PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY (see .env.example)",
	);
	process.exit(1);
}

const client = await dbClient();
console.log(`account: ${E2E_EMAIL}`);

if (!force) {
	const tenantId = await resolveTenantId(client);
	report(`tenant ${tenantId} (read-only; pass --force to wipe)`, await tenantRowCounts(client, tenantId));
	process.exit(0);
}

const { tenantId, before, after } = await resetTenant(client);
report(`tenant ${tenantId} before`, before);
report(`tenant ${tenantId} after`, after);
