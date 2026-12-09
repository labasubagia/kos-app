import { expect, test } from "./support/fixtures";
import { dialog, uniqueName } from "./support/harness";
import { gotoApp, seedFixtures, setPageSize } from "./support/helpers";
import { shiftPeriod } from "../tests/support/dates";

// A booking for a later date can be cancelled (#392).
//
// The check-in accepts a stay that starts later: the room reads `upcoming` and the
// contract holds it. When the booking is wrong, the owner needs a way out, and the
// check-out is not one, because the stay has not started. This spec walks the way the
// owner walks it: the row action, the confirm, and then the two things that must be
// true afterwards — the contract is gone and the room is rentable again.
test("a booking that has not started cancels from its row and frees the room", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Booked room");
	const renter = uniqueName("Booked renter");
	const nextMonth = shiftPeriod(new Date().toISOString().slice(0, 7), 1);

	let contractId = "";
	await test.step("seed a booking for next month", async () => {
		({ contractId } = await seedFixtures(c, {
			location: uniqueName("Booked loc"),
			building: uniqueName("Booked bld"),
			room,
			renter,
			rent: "850000",
			startDate: `${nextMonth}-10`,
		}));
		const { data: roomRow } = await c.from("v_rooms_list").select("status").eq("name", room).single();
		expect(roomRow?.status, "a booking for a later date holds the room").toBe("upcoming");
	});

	await test.step("the row offers the cancel and the check-out", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tr", { hasText: renter });
		await expect(row).toHaveCount(1);
		await expect(row.getByRole("button", { name: "Cancel booking" })).toBeVisible();
	});

	await test.step("the confirm names the room and the start date", async () => {
		const row = page.locator("tr", { hasText: renter });
		await row.getByRole("button", { name: "Cancel booking" }).click();
		const dlg = dialog(page);
		await expect(dlg.getByRole("heading", { name: "Cancel this booking?" })).toBeVisible();
		await expect(dlg).toContainText(room);
		await expect(dlg).toContainText(`${nextMonth}-10`);
	});

	await test.step("the confirm removes the booking", async () => {
		const saved = page.waitForResponse(
			(r) => r.url().includes("/rpc/cancel_booking") && r.request().method() === "POST",
		);
		await dialog(page).getByRole("button", { name: "Cancel booking" }).click();
		expect((await saved).ok(), "the cancel answers without an error").toBe(true);

		await expect(page.locator("tr", { hasText: renter }), "the row leaves the list").toHaveCount(0);
		const { data: kept } = await c.from("contracts").select("id").eq("id", contractId);
		expect(kept, "the booking is gone from the database").toHaveLength(0);
	});

	await test.step("the room is free and rentable again", async () => {
		const { data: roomRow } = await c.from("v_rooms_list").select("status").eq("name", room).single();
		expect(roomRow?.status, "the cancel frees the room").toBe("available");

		await page.getByRole("button", { name: "Check-in", exact: true }).click();
		await dialog(page).getByLabel("Room").click();
		await expect(
			page.locator("[role=option]", { hasText: room }),
			"a cancelled room must be a room the check-in can use",
		).toHaveCount(1);
		await page.keyboard.press("Escape");
		await dialog(page).getByRole("button", { name: "Cancel" }).click();
	});
});

// A stay that started is not a booking: it leaves through the check-out (#392).
test("a stay that already started offers no cancel", async ({ page, own }) => {
	const c = own.client;
	const room = uniqueName("Started room");
	const renter = uniqueName("Started renter");
	const thisMonth = new Date().toISOString().slice(0, 7);
	const lastMonth = shiftPeriod(thisMonth, -1);

	await test.step("seed a stay that started last month", async () => {
		await seedFixtures(c, {
			location: uniqueName("Started loc"),
			building: uniqueName("Started bld"),
			room,
			renter,
			rent: "700000",
			startDate: `${shiftPeriod(lastMonth, -1)}-10`,
			endDate: `${lastMonth}-10`,
		});
	});

	await test.step("the row offers the check-out and no cancel", async () => {
		await gotoApp(page, "/contracts");
		await setPageSize(page);
		const row = page.locator("tr", { hasText: renter });
		await expect(row).toHaveCount(1);
		await expect(row.getByRole("button", { name: "Check out" })).toBeVisible();
		await expect(
			row.getByRole("button", { name: "Cancel booking" }),
			"a stay that started is closed with the check-out",
		).toHaveCount(0);
	});
});
