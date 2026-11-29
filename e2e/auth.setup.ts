import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { test as setup } from "@playwright/test";
import { ensureCreds, login, storageStatePath } from "./support/harness";

ensureCreds();

// Signs in once per run; every spec project then starts with this session
// instead of re-typing credentials and waiting on Supabase auth each test.
setup("authenticate owner", async ({ page }) => {
	await login(page);
	mkdirSync(dirname(storageStatePath), { recursive: true });
	await page.context().storageState({ path: storageStatePath });
});
