import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

/*
 * Help and Architecture docs cover the prompt library, the usage and
 * cost card, and cross-chat search, in the page language.
 */

test("help page documents prompts, usage, and search", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/help");
  await expect(
    page.getByRole("heading", { name: "Prompt library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Usage and cost" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Searching chats" }),
  ).toBeVisible();
  await expect(page.locator("#prompts")).toBeVisible();
  await expect(page.locator("#usage")).toBeVisible();
  await expect(page.locator("#search")).toBeVisible();
  await expect(page.getByText(/four starter prompts/)).toBeVisible();
  await expect(page.getByText(/Spend is never guessed/)).toBeVisible();

  await page.goto("/how-it-works");
  await expect(
    page.getByRole("heading", { name: "The prompt library" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Usage totals and cross-chat search" }),
  ).toBeVisible();

  assertNoErrors(errors);
});

test("help headings follow the display language", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/settings#appearance");
  await page.selectOption("#display-language", "hi");
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");

  await page.goto("/help");
  await expect(
    page.getByRole("heading", { name: "प्रॉम्प्ट लाइब्रेरी" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "उपयोग और लागत" }),
  ).toBeVisible();

  assertNoErrors(errors);
});
