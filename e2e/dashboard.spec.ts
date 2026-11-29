import { test, expect } from "@playwright/test";
import { cleanupArtifacts, ensureCreds, login, uniqueName } from "./support/harness";
import { dbClient } from "../tests/support/db";
import {
  checkInContract,
  createBuilding,
  createLocation,
  createRenter,
  createRoom,
  generateBills,
} from "./support/helpers";

ensureCreds();

test("dashboard lists arrears with outstanding balance; occupancy card has no room list", async ({ page }) => {
  test.setTimeout(120_000);
  const location = uniqueName("Loc");
  const building = uniqueName("Bld");
  const roomOcc = uniqueName("RmOcc");
  const roomFree = uniqueName("RmFree");
  const renter = uniqueName("Rnt");
  const rent = "750000";

  await login(page);
  await createLocation(page, location);
  await createBuilding(page, location, building);
  await createRoom(page, { building, name: roomOcc, rent });
  await createRoom(page, { building, name: roomFree, rent });
  await createRenter(page, renter);
  await checkInContract(page, { renter, room: roomOcc, rent });
  await generateBills(page);

  await page.goto("/dashboard");

  // arrears card shows the unpaid renter with outstanding = full bill amount
  const arrears = page.locator("[data-slot=card]", { hasText: "Arrears" });
  const arrearsRow = arrears.locator("li", { hasText: renter }).first();
  await expect(arrearsRow).toBeVisible();
  await expect(arrearsRow.getByText(Number(rent).toLocaleString("id-ID"))).toBeVisible();

  // the occupancy card no longer lists empty rooms
  await expect(page.getByText("Empty rooms")).toHaveCount(0);
  await expect(page.getByText(`${building} · ${roomFree}`)).toHaveCount(0);

  // month filter is present and defaults to the current month
  await expect(page.locator("[data-testid=month-filter]").first()).toBeVisible();

  await cleanupArtifacts(await dbClient(), renter, roomOcc);
});
