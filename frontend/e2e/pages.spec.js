import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

test("dashboard loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  assertNoErrors(errors);
});

test("settings loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/settings/keys");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.locator("#tab-keys")).toBeVisible();

  assertNoErrors(errors);
});

test("chats page loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/chats");
  // A fresh profile has no chats, so the list stays hidden and the
  // empty state is what renders.
  await expect(page.locator("#chats-empty")).toBeVisible();
  await expect(page.locator("#chats-new")).toBeVisible();

  assertNoErrors(errors);
});

test("compare page loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/compare");
  await expect(page.locator("#compare-form")).toBeVisible();
  await expect(page.locator("#compare-prompt")).toBeVisible();
  await expect(page.locator("#compare-run")).toBeVisible();

  assertNoErrors(errors);
});

test("images page loads with no errors", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/studio");
  await expect(page.getByRole("heading", { name: "Images" })).toBeVisible();
  await expect(page.locator("#images-search")).toBeVisible();
  await expect(page.locator("#images-model")).toBeVisible();

  assertNoErrors(errors);
});
