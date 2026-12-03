import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

test("landing page loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /does not stop when one AI model/i }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /get started/i }).first()).toBeVisible();

  assertNoErrors(errors);
});
