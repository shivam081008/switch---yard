import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
  seedChats,
  twoChats,
} from "./helpers.js";

/*
 * Cross-chat search: typing on the Chats page searches message bodies
 * as well as titles, shows the match highlighted in a snippet, and the
 * result link jumps to the exact message in the chat. The ?q= deep link
 * prefills the same search.
 */

const NOW = Date.now();

async function seedTwoChats(page) {
  await page.goto("/");
  await seedChats(page, twoChats(NOW));
}

test("searching message text shows a highlighted snippet and jumps to the message", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedTwoChats(page);

  await page.goto("/app/chats");
  await expect(page.locator("#chats-count")).toContainText("2 chats");
  await page.fill("#chats-search", "extreme");
  const row = page.locator(".chat-row-match").first();
  await expect(row).toBeVisible();
  await expect(row.locator(".chat-row-snippet mark")).toHaveText("extreme");
  await expect(page.locator("#chats-count")).toContainText("1 matches");

  await row.locator(".chat-row-title").click();
  await expect(page).toHaveURL(/chat=chat-two/);
  await expect(page).toHaveURL(/message=chat-two-a/);
  await expect(
    page.locator(".message-body", { hasText: "gravity is extreme" }),
  ).toBeVisible();
  await expect(page.locator(".message.is-found")).toBeVisible();
  await dismissWalkthrough(page);

  assertNoErrors(errors);
});

test("the ?q= link prefills the search with the same matches", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedTwoChats(page);

  await page.goto("/app/chats?q=gravity");
  await expect(page.locator("#chats-search")).toHaveValue("gravity");
  await expect(page.locator(".chat-row-match")).toHaveCount(1);
  await expect(
    page.locator(".chat-row-snippet mark"),
  ).toHaveText("gravity");

  assertNoErrors(errors);
});

test("a search with no matches shows the empty state", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedTwoChats(page);

  await page.goto("/app/chats");
  await expect(page.locator("#chats-count")).toContainText("2 chats");
  await page.fill("#chats-search", "zzzqqq");
  await expect(page.locator(".chats-no-matches")).toBeVisible();
  await expect(page.locator(".chat-row-match")).toHaveCount(0);

  assertNoErrors(errors);
});
