import { expect, test } from "./support/fixtures";
import { dialog, selectOption, uniqueName } from "./support/harness";
import { gotoApp, pickDate, seedFixtures, setPageSize } from "./support/helpers";
import { isoDate, shiftPeriod } from "../tests/support/dates";

// A room that an ended stay held must come back and take a renter (#391).
//
// The dashboard row closes the stay, and the room is free. The question this spec
// answers is the one a person asks next: can the app rent it again? So it walks the
// whole way through the interface, finishes in the Check-in dialog, and reads the room
// list the owner actually sees.
test("a room freed by an ended stay shows up in the check-in room list", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Freed room");
	const renter = uniqueName("Ended renter");
	const nextRenter = uniqueName("Next renter");

	await test.step("seed an open stay that passed its end date and holds the room", async () => {
		const { data: today } = await c.rpc("business_today");
		const businessMonth = (today as string).slice(0, 7);
		const seeded = await seedFixtures(c, {
			location: uniqueName("Freed loc"),
			building: uniqueName("Freed bld"),
			room,
			renter,
			rent: "750000",
			startDate: `${shiftPeriod(businessMonth, -3)}-15`,
			endDate: `${shiftPeriod(businessMonth, -1)}-15`,
		});
		const { error: occupyErr } = await c.from("rooms").update({ status: "occupied" }).eq("id", seeded.roomId);
		expect(occupyErr).toBeNull();
		// A renter with no contract, so the check-in list offers somebody.
		const { error: renterErr } = await c
			.from("renters")
			.insert({ tenant_id: own.tenantId, name: nextRenter, phone: "081200000021" });
		expect(renterErr).toBeNull();
	});

	await test.step("the room is not offered while the ended stay is still open", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.getByRole("button", { name: "Check-in" }).click();
		await dialog(page).getByLabel("Room").click();
		await expect(
			page.locator("[role=option]", { hasText: room }),
			"an occupied room is not a room the check-in can use",
		).toHaveCount(0);
		await page.keyboard.press("Escape");
		await dialog(page).getByRole("button", { name: "Cancel" }).click();
	});

	await test.step("close the stay from the dashboard row", async () => {
		await gotoApp(page, "/dashboard");
		const row = page.getByRole("region", { name: "Contracts" }).locator("li", { hasText: renter });
		await expect(row).toHaveCount(1);
		await row.getByRole("button", { name: "Close stay" }).click();
		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/check_out_contract") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Check out" }).click();
		expect((await saved).ok()).toBe(true);

		const { data: roomRow } = await c.from("rooms").select("status").eq("name", room).single();
		expect(roomRow?.status, "the close frees the room").toBe("available");
	});

	await test.step("the room appears in the check-in room list", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		await page.getByRole("button", { name: "Check-in" }).click();
		await dialog(page).getByLabel("Room").click();
		await expect(
			page.locator("[role=option]", { hasText: room }),
			"a freed room must be a room the check-in can use",
		).toHaveCount(1);
		await page.keyboard.press("Escape");
		await dialog(page).getByRole("button", { name: "Cancel" }).click();
	});

	await test.step("the check-in through the dialog takes the room", async () => {
		await page.getByRole("button", { name: "Check-in" }).click();
		const dlg = dialog(page);
		await selectOption(page, "Renter", nextRenter);
		await selectOption(page, "Room", room);
		const [y, m, d] = isoDate().split("-").map(Number);
		await pickDate(page, dlg.locator("[data-slot=date-picker-trigger]").first(), new Date(y, m - 1, d, 12));
		await dlg.getByRole("button", { name: "Check in" }).click();

		await expect(page.locator("tbody tr", { hasText: nextRenter })).toContainText("Active");
		const { data: roomRow } = await c.from("rooms").select("status").eq("name", room).single();
		expect(roomRow?.status, "the room is taken again").toBe("occupied");
	});
});
