import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
} from "./helpers.js";

/*
 * Prompt library: the picker opens from the ?prompts=1 deep link and
 * from the composer button, starters with {{variables}} ask for values
 * before inserting, and a prompt created in the editor is stored and
 * inserts with its variables filled in.
 */

test("starter with a variable asks for the value and inserts into the composer", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat?prompts=1");
  await expect(page.locator(".prompts-dialog")).toBeVisible();
  await expect(page.locator(".prompt-row-main")).toHaveCount(4);

  await page
    .locator(".prompt-row-main", { hasText: "Explain simply" })
    .first()
    .click();
  await expect(page.locator("#prompts-var-topic")).toBeVisible();
  await page.fill("#prompts-var-topic", "black holes");
  await page
    .locator(".prompts-dialog")
    .getByRole("button", { name: "Insert" })
    .click();

  await expect(page.locator(".prompts-dialog")).toBeHidden();
  await expect(page.locator("#composer-input")).toHaveValue(
    /Explain black holes as if I am new to it/,
  );

  assertNoErrors(errors);
});

test("search filters the picker to the matching starter", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat?prompts=1");
  await expect(page.locator(".prompts-dialog")).toBeVisible();
  await page.fill("#prompts-search", "email");
  await expect(page.locator(".prompt-row-main")).toHaveCount(1);
  await expect(
    page.locator(".prompt-row-name").first(),
  ).toHaveText("Draft an email");

  assertNoErrors(errors);
});

test("a new prompt is saved and inserts with its variables filled", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat");
  await dismissWalkthrough(page);
  await page.locator("#prompts-button").click();
  await expect(page.locator(".prompts-dialog")).toBeVisible();

  await page
    .locator(".prompts-dialog")
    .getByRole("button", { name: "New prompt" })
    .click();
  await page.fill("#prompts-edit-name", "E2E welcome");
  await page.fill("#prompts-edit-body", "Hello {{name}}, welcome.");
  await page
    .locator(".prompts-dialog")
    .getByRole("button", { name: "Save" })
    .click();

  await expect(
    page.locator(".prompt-row-name", { hasText: "E2E welcome" }),
  ).toBeVisible();
  await page
    .locator(".prompt-row-main", { hasText: "E2E welcome" })
    .first()
    .click();
  await expect(page.locator("#prompts-var-name")).toBeVisible();
  await page.fill("#prompts-var-name", "Shivam");
  await page
    .locator(".prompts-dialog")
    .getByRole("button", { name: "Insert" })
    .click();

  await expect(page.locator("#composer-input")).toHaveValue(
    "Hello Shivam, welcome.",
  );

  // The saved prompt survives a reload of the picker.
  await page.locator("#prompts-button").click();
  await expect(
    page.locator(".prompt-row-name", { hasText: "E2E welcome" }),
  ).toBeVisible();

  assertNoErrors(errors);
});
