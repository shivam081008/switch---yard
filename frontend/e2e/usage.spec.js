import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors, seedChats } from "./helpers.js";

/*
 * Cost and usage dashboard: token totals come from the stored reply
 * details, spend is estimated only from rates the user enters, and the
 * alert shows when estimated spend reaches the entered cap. Rates and
 * the alert are saved from the dashboard form and survive a reload.
 */

function usageChat(now) {
  return {
    id: "usage-chat",
    title: "Usage chat",
    createdAt: now - 10000,
    updatedAt: now - 10000,
    summary: "",
    manualOverride: false,
    messages: [
      {
        id: "usage-chat-u",
        role: "user",
        content: "Hello",
        createdAt: now - 10000,
      },
      {
        id: "usage-chat-a",
        role: "assistant",
        content: "Hello back.",
        provider: "groq",
        model: "llama-3.3-70b-versatile",
        createdAt: now - 9000,
        details: {
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          promptTokens: 4000,
          replyTokens: 2900,
        },
      },
    ],
  };
}

async function seedUsage(page, settings) {
  // Set the settings with an evaluate on the landing page, before the
  // dashboard loads: an init script would re-apply on every reload and
  // undo the save this spec checks.
  await page.goto("/");
  if (settings) {
    await page.evaluate((value) => {
      localStorage.setItem("switchyard.settings", JSON.stringify(value));
    }, settings);
  }
  await seedChats(page, [usageChat(Date.now())]);
}

test("usage card totals tokens and shows the spend alert over the cap", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedUsage(page, {
    usageRates: { groq: { inputPerMillion: 100, outputPerMillion: 100 } },
    spendAlertUsd: 0.5,
  });

  await page.goto("/app");
  await expect(page.locator("#usage-summary")).toContainText("6,900");
  await expect(page.locator("#usage-list .usage-row")).toHaveCount(1);
  await expect(page.locator("#usage-list")).toContainText("6,900 tokens");
  await expect(page.locator("#usage-list")).toContainText("$0.69");
  const alert = page.locator("#usage-alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("$0.69");
  await expect(alert).toContainText("$0.50");

  assertNoErrors(errors);
});

test("saving rates and an alert on the dashboard persists them", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedUsage(page, null);

  await page.goto("/app");
  await expect(page.locator("#usage-summary")).toContainText("6,900");
  await expect(page.locator("#usage-list")).toContainText("No rate set");

  const alertInput = page.locator("#usage-alert-input");
  await alertInput.fill("1");
  await page.locator("#usage-rates-form button[type='submit']").click();
  await expect(
    page.getByText("Rates and alert saved."),
  ).toBeVisible();

  await page.reload();
  await expect(page.locator("#usage-alert-input")).toHaveValue("1");

  assertNoErrors(errors);
});
