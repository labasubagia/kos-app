import { test } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { formatCounts, resetTenant } from "../tests/support/tenant-reset";
import { ensureCreds } from "./support/harness";

ensureCreds();

// Runs after the specs (see the `teardown` project in playwright.config.ts).
// Failing tests no longer decide whether their rows are removed, and the verify
// step turns leftover data into a red check instead of silent accumulation.
test("wipe e2e tenant and verify it is empty", async () => {
	const { tenant, before } = await resetTenant(await dbClient());
	console.log(`e2e: teardown cleared tenant "${tenant.name}" ${tenant.id} (${formatCounts(before)})`);
});
