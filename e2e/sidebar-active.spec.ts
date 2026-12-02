import { test, expect } from "@playwright/test";
import { ensureCreds, login } from "./support/harness";
import { gotoApp } from "./support/helpers";

ensureCreds();

// The sidebar must mark exactly the current page as active (`aria-current`).
// This regressed in production before: hrefs were built from
// `import.meta.env.BASE_URL`, which is the relative `./` in static builds, so
// the comparison against the absolute `page.url.pathname` never matched and no
// item was ever highlighted. Hrefs now come from `resolve()` ($app/paths),
// which returns the base-prefixed pathname in every deployment.
test("sidebar marks the current page as active", async ({ page }) => {
	await login(page);

	await gotoApp(page, "/bills");
	const active = page.locator("#app-sidebar a[aria-current=page]");
	await expect(active).toHaveCount(1);
	await expect(active).toHaveText(/Bills/);

	await gotoApp(page, "/dashboard");
	await expect(page.locator("#app-sidebar a[aria-current=page]")).toHaveText(/Dashboard/);
});
