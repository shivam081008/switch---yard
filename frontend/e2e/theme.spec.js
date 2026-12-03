import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
} from "./helpers.js";

test("theme toggle switches to dark and persists the choice", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.addInitScript(() => {
    localStorage.setItem("switchyard.theme", "light");
  });
  await page.goto("/app/chat");
  await dismissWalkthrough(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("#theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("switchyard.theme")))
    .toBe("dark");

  assertNoErrors(errors);
});
