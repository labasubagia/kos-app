import { test, expect } from "./support/fixtures";
import { dialog, expectStableFor, uniqueName } from "./support/harness";
import { gotoApp, setPageSize } from "./support/helpers";

/**
 * End-to-end wiring of the last-request-wins guard on the list loaders.
 *
 * The pure guard (a superseded response never touches `rows`, `loading` or the
 * page index) is pinned in `tests/unit/list-page.test.ts` without a browser. This
 * spec keeps the part a unit test cannot see: the pages really call `load()` per
 * fetch and hand it the newest response. The first list response is captured and
 * held until the test releases it, so the stale payload is delivered *after* the
 * create - a fixed sleep would race the insert instead.
 */
test("a late list response cannot overwrite a row created after it", async ({ page, own }) => {
	const name = uniqueName("Stale");
	const db = own.client;

	let held = false;
	let staleDelivered = false;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));

	await page.route("**/rest/v1/v_locations_list?*", async (route) => {
		if (route.request().method() !== "GET" || held) return route.continue();
		held = true;
		const stale = await route.fetch(); // snapshot taken before the insert
		await gate; // ... held until the test has created its row
		await route.fulfill({ response: stale });
		staleDelivered = true;
	});

	try {
		await gotoApp(page, "/locations");
		await setPageSize(page);
		await page.getByRole("button", { name: "Add location" }).click();
		await dialog(page).locator("input[placeholder]").fill(name);
		await dialog(page).getByRole("button", { name: "Create" }).click();

		const row = page.locator("tbody tr", { hasText: name });
		await expect(row).toHaveCount(1);

		// Hand the pre-create snapshot to the page only now, then keep asserting while
		// the client applies it: the row must still be there.
		release();
		await expect.poll(() => staleDelivered, { timeout: 15_000 }).toBe(true);
		await expectStableFor(row, 1_000);
		await expect(row).toHaveCount(1);
	} finally {
		release();
		await db.from("locations").delete().eq("name", name);
	}
});
