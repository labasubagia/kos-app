import { test, expect } from "@playwright/test";
import { ensureCreds, login } from "./support/harness";

ensureCreds();

const outDir = "docs/screenshots/bento-ui";
const pages: { slug: string; path: string }[] = [
  { slug: "dashboard", path: "/dashboard" },
  { slug: "bills", path: "/bills" },
  { slug: "payments", path: "/payments" },
  { slug: "renters", path: "/renters" },
  { slug: "contracts", path: "/contracts" },
];

for (const [prefix, base] of [
  ["before", "http://localhost:5174"],
  ["after", "http://localhost:5173"],
] as const) {
  test.describe(prefix, () => {
    test.use({ baseURL: base });

    test(`capture ${prefix} screenshots`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await login(page);
      for (const p of pages) {
        await page.goto(p.path);
        await page.waitForLoadState("networkidle");
        await expect(page.locator("main")).toBeVisible();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${outDir}/${prefix}-${p.slug}-desktop.png` });
      }

      await page.setViewportSize({ width: 375, height: 812 });
      for (const p of pages.slice(0, 2)) {
        await page.goto(p.path);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${outDir}/${prefix}-${p.slug}-mobile.png` });
      }
    });
  });
}
