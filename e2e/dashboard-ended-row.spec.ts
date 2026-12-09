import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, seedFixtures } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// The dashboard row that passed its end date (#391).
//
// The month view keeps the stays that cover the month, so a stay that ended last
// month used to be invisible on the page the owner opens, while its room stayed
// locked. The row now stays in the list, it carries the reason, and it closes the
// stay with the dialog the Contracts page uses. A closed stay carries no badge.
test("an ended stay stays on the dashboard and closes from its row", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Ended room");
	const renter = uniqueName("Ended renter");
	const closedRoom = uniqueName("Closed room");
	const closedRenter = uniqueName("Closed renter");
	const soonRoom = uniqueName("Soon room");
	const soonRenter = uniqueName("Soon renter");

	await test.step("seed a stay that ended last month and still holds its room", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		await seedFixtures(c, {
			location: uniqueName("Ended loc"),
			building: uniqueName("Ended bld"),
			room,
			renter,
			rent: "750000",
			startDate: `${shiftPeriod(businessMonth, -3)}-15`,
			endDate: `${shiftPeriod(businessMonth, -1)}-15`,
		});
	});

	await test.step("seed a closed stay that covers this month, so its badge can be checked", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		const seeded = await seedFixtures(c, {
			location: uniqueName("Closed loc"),
			building: uniqueName("Closed bld"),
			room: closedRoom,
			renter: closedRenter,
			rent: "700000",
			startDate: `${shiftPeriod(businessMonth, -2)}-10`,
		});
		// A stay that closed today, so it still covers the current month.
		const { error } = await c
			.from("contracts")
			.update({ active: false, checked_out_on: today as string })
			.eq("id", seeded.contractId);
		expect(error).toBeNull();
	});

	await test.step("seed an open stay that ends inside this month", async () => {
		const { data: today } = await c.rpc("business_today");
		const day = Number((today as string).slice(8, 10));
		// Three days ahead stays inside this month for every day up to the 28th; the last
		// three days of a month borrow the next one, and the badge is 30 either way.
		const endDate = new Date(`${today as string}T00:00:00Z`);
		endDate.setUTCDate(endDate.getUTCDate() + 3);
		await seedFixtures(c, {
			location: uniqueName("Soon loc"),
			building: uniqueName("Soon bld"),
			room: soonRoom,
			renter: soonRenter,
			rent: "700000",
			startDate: `${shiftPeriod((today as string).slice(0, 7), -2)}-${String(day).padStart(2, "0")}`,
			endDate: endDate.toISOString().slice(0, 10),
		});
	});

	await test.step("the ended row is on the default month, with its reason and its action", async () => {
		await gotoApp(page, "/dashboard");
		const card = page.getByRole("region", { name: "Contracts" });
		const row = card.locator("li", { hasText: renter });
		await expect(row).toHaveCount(1);
		await expect(row).toContainText("ended");
		await expect(row).toContainText("room locked");
		await expect(row.getByRole("button", { name: "Close stay" })).toBeVisible();
	});

	await test.step("a closed stay carries no badge", async () => {
		const card = page.getByRole("region", { name: "Contracts" });
		const row = card.locator("li", { hasText: closedRenter });
		await expect(row).toHaveCount(1);
		await expect(row).not.toContainText("ended");
		await expect(row.getByRole("button", { name: "Close stay" })).toHaveCount(0);
	});

	await test.step("an open stay that ends soon counts its days from today", async () => {
		// The badge used to be measured against the last day of the selected month, so this
		// row read `ended` although the stay still runs. It now reads the days it has left.
		await page.reload();
		const row = page.getByRole("region", { name: "Contracts" }).locator("li", { hasText: soonRenter });
		await expect(row).toContainText("30d");
		await expect(row).not.toContainText("ended");
	});

	await test.step("all months counts the rooms the open stays hold", async () => {
		// The derived room state, not a column: two of the three rooms of this tenant hold
		// a stay that has started, and the third one closed (#396).
		await gotoApp(page, "/dashboard");
		await page.locator("[data-testid=month-filter]").first().click();
		await page.getByRole("button", { name: "All months" }).click();
		await expect(page.locator("[data-slot=card]", { hasText: "Occupancy" })).toContainText("2 / 3");
	});

	await test.step("the row closes the stay through the shared dialog", async () => {
		await page
			.getByRole("region", { name: "Contracts" })
			.locator("li", { hasText: renter })
			.getByRole("button", { name: "Close stay" })
			.click();
		await expect(dialog(page).getByText("Day the stay ends")).toBeVisible();

		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Check out" }).click();
		expect((await saved).ok()).toBe(true);
		await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Checked out" })).toBeVisible();
	});

	await test.step("the row leaves the month, the room frees, and a new stay can start", async () => {
		const { data: roomRow } = await c.from("v_rooms_list").select("status").eq("name", room).single();
		expect(roomRow?.status, "the room is free again").toBe("available");

		await page.reload();
		const card = page.getByRole("region", { name: "Contracts" });
		await expect(card.locator("li", { hasText: renter })).toHaveCount(0);

		// The point of the close: the room takes a renter again.
		const { data: rooms } = await c.from("rooms").select("id").eq("name", room).single();
		const { error } = await c.rpc("check_in_contract", {
			p_renter_id: (
				await c
					.from("renters")
					.insert({ tenant_id: await ownedTenant(c), name: uniqueName("Next"), phone: "081200000009" })
					.select("id")
					.single()
			).data?.id,
			p_room_id: rooms?.id,
			p_start_date: (await c.rpc("business_today")).data as string,
			p_end_date: null,
			p_monthly_rent: 750000,
			p_deposit: 750000,
			p_grace_days: 0,
			p_late_fee_per_period: 0,
		});
		expect(error, "the room accepts a new stay").toBeNull();
	});
});

/** The tenant of the signed-in owner. */
async function ownedTenant(c: Parameters<typeof seedFixtures>[0]): Promise<string> {
	const { data, error } = await c.from("memberships").select("tenant_id").limit(1).single();
	if (error) throw error;
	return data.tenant_id as string;
}
