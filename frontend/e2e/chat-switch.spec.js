import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
  seedChats,
  twoChats,
} from "./helpers.js";

test("switching chats in the sidebar stays on the chat page", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/");
  await seedChats(page, twoChats());
  await page.goto("/app/chat");
  await dismissWalkthrough(page);

  await expect(page.locator("#chat-list")).toContainText(
    "Second chat about space",
  );
  await page
    .locator("#chat-list a", { hasText: "Second chat about space" })
    .click();

  // The regression: sidebar links used to point at / and drop the user
  // onto the landing page. Switching must stay in /app/chat.
  await expect(page).toHaveURL(/\/app\/chat\?chat=chat-two/);
  const url = new URL(page.url());
  expect(url.pathname).toBe("/app/chat");
  expect(url.searchParams.get("chat")).toBe("chat-two");
  await expect(page.locator("#chat-log")).toContainText(
    "Tell me about black holes.",
  );
  await expect(page.locator("#chat-log")).toContainText(
    "A black hole is a region where gravity is extreme.",
  );

  assertNoErrors(errors);
});
