import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

test("compare page form renders", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/compare");
  await expect(page.locator("#compare-form")).toBeVisible();
  await expect(page.locator("#compare-prompt")).toBeVisible();
  await expect(page.locator("#compare-run")).toBeVisible();
  await expect(page.locator("#compare-empty")).toBeVisible();

  assertNoErrors(errors);
});
