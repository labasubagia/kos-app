import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { test as setup } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { formatCounts, resetTenant } from "../tests/support/tenant-reset";
import { ensureCreds, login, storageStatePath } from "./support/harness";

ensureCreds();

// Resets the owned tenant, then signs in once. Both steps live in one test on
// purpose: the config runs files fully parallel, so two tests here could race,
// and the reset must land before any spec reads the lists.
//
// The reset guarantees a clean slate: data left by a crashed run is cleared by
// the next one, failed tests can no longer accumulate rows, and list/aggregate
// assertions stop depending on what ran earlier. It wipes *all* data of the
// account in `.env` — see README, "E2E data".
setup("reset tenant and authenticate owner", async ({ page }) => {
	const { tenant, before } = await resetTenant(await dbClient());
	console.log(`e2e: cleared tenant "${tenant.name}" ${tenant.id} (${formatCounts(before)})`);

	await login(page);
	mkdirSync(dirname(storageStatePath), { recursive: true });
	await page.context().storageState({ path: storageStatePath });
});
