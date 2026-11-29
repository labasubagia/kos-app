import { test, expect } from "@playwright/test";
import { dbClient } from "../tests/support/db";
import { cleanupArtifacts, ensureCreds, login, uniqueName } from "./support/harness";
import { MONTHS, gotoApp } from "./support/helpers";

ensureCreds();

const iso = (d: Date) => d.toISOString().slice(0, 10);
const period = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

test("dashboard evaluates occupancy, arrears and contracts as of the selected month", async ({ page }) => {
	test.setTimeout(180_000);
	const c = await dbClient();
	const { data: member } = await c.from("memberships").select("tenant_id").limit(1).single();
	const tenantId = member!.tenant_id as string;

	const loc = uniqueName("LocP");
	const bld = uniqueName("BldP");
	const room = uniqueName("RmP");
	const renter = uniqueName("RntP");
	const now = new Date();
	const start = new Date(now.getFullYear(), now.getMonth() - 2, 5);
	const end = new Date(now.getFullYear(), now.getMonth() - 1, 20);
	const billPeriod = period(start);

	const { data: location } = await c.from("locations").insert({ tenant_id: tenantId, name: loc }).select("id").single();
	const { data: building } = await c
		.from("buildings")
		.insert({ tenant_id: tenantId, location_id: location!.id, name: bld })
		.select("id")
		.single();
	const { data: roomRow } = await c
		.from("rooms")
		.insert({
			tenant_id: tenantId,
			building_id: building!.id,
			name: room,
			monthly_rent: 500000,
			status: "available",
		})
		.select("id")
		.single();
	const { data: renterRow, error: renterErr } = await c
		.from("renters")
		.insert({ tenant_id: tenantId, name: renter, phone: "081200000002" })
		.select("id")
		.single();
	if (renterErr) throw new Error(`renter: ${renterErr.message}`);
	const { data: contract, error: contractErr } = await c
		.from("contracts")
		.insert({
			tenant_id: tenantId,
			renter_id: renterRow!.id,
			room_id: roomRow!.id,
			start_date: iso(start),
			end_date: iso(end),
			monthly_rent: 500000,
			deposit: 0,
			due_day: 1,
			grace_days: 0,
			late_fee_per_period: 0,
			active: false,
		})
		.select("id")
		.single();
	if (contractErr) throw new Error(`contract: ${contractErr.message}`);
	await c.from("bills").insert({
		tenant_id: tenantId,
		contract_id: contract!.id,
		period: billPeriod,
		amount: 500000,
		due_date: `${billPeriod}-10`,
		status: "unpaid",
	});

	const pickMonth = async (target: Date) => {
		await page.locator("[data-testid=month-filter]").first().click();
		const content = page.locator("[data-slot=popover-content]");
		await expect(content).toBeVisible();
		for (let i = 0; i < 24; i++) {
			const shown = Number(await content.locator("span.text-sm.font-medium").textContent());
			if (shown === target.getFullYear()) break;
			await content.getByRole("button", { name: shown < target.getFullYear() ? "Next year" : "Previous year" }).click();
		}
		await content.getByRole("button", { name: MONTHS[target.getMonth()].slice(0, 3), exact: true }).click();
	};

	try {
		await login(page);
		await gotoApp(page, "/dashboard");
		// Wait for the first load to finish instead of sleeping: the skeletons are
		// rendered only while `loading` is true.
		await expect(page.locator("[data-slot=skeleton]")).toHaveCount(0);

		// the contract ran in that (past) month → the location counts 1/1
		await pickMonth(start);
		const occ = page.locator("[data-slot=card]", { hasText: "Occupancy" });
		await expect(occ.getByText(loc)).toBeVisible();
		await expect(occ.locator("li", { hasText: loc })).toContainText("1/1");
		await expect(
			occ.getByText(`Rooms with a contract in ${MONTHS[start.getMonth()]} ${start.getFullYear()}`),
		).toBeVisible();

		// arrears for that month include the bill
		const arrears = page.locator("[data-slot=card]", { hasText: "Arrears" });
		await expect(arrears.locator("li", { hasText: renter })).toBeVisible();
		await expect(
			arrears.getByText(`Unpaid bills for ${MONTHS[start.getMonth()]} ${start.getFullYear()} and earlier`),
		).toBeVisible();

		// the month before it: no occupancy, no arrears
		await pickMonth(new Date(now.getFullYear(), now.getMonth() - 3, 1));
		await expect(occ.locator("li", { hasText: loc })).toContainText("0/1");
		await expect(arrears.locator("li", { hasText: renter })).toHaveCount(0);

		// contracts card counts the contract for its month and marks it ended
		await pickMonth(start);
		const contractCard = page.locator("[data-slot=card]", { hasText: "Contracts covering" });
		await expect(contractCard.locator("li", { hasText: renter })).toBeVisible();
		// the stay ends within 30 days of that month's end
		await expect(contractCard.locator("li", { hasText: renter }).getByText("30d")).toBeVisible();

		// all months falls back to the live room status (room is available now)
		await page.locator("[data-testid=month-filter]").first().click();
		await page.getByRole("button", { name: "All months" }).click();
		await expect(occ.locator("li", { hasText: loc })).toContainText("0/1");
		await expect(occ.getByText("Current room status")).toBeVisible();
	} finally {
		await cleanupArtifacts(c, renter, room);
		await c.from("buildings").delete().eq("id", building!.id);
		await c.from("locations").delete().eq("id", location!.id);
	}
});
