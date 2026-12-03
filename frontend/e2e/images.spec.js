import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

test("images page toolbar and empty state render", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/studio");
  await expect(page.locator(".images-toolbar")).toBeVisible();
  await expect(page.locator("#images-search")).toBeVisible();
  await expect(page.locator("#images-model")).toBeVisible();
  await expect(page.locator("#images-select-all")).toBeVisible();
  await expect(page.getByText(/No images yet/)).toBeVisible();

  assertNoErrors(errors);
});
