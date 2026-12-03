import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
  seedChats,
} from "./helpers.js";

/*
 * Chat width: the column follows the Display chat-width setting. The
 * Gemini restyle once hardcoded a 768px column in the chat page
 * stylesheet, which shadowed the setting entirely, so Wide and Full
 * changed nothing. These specs pin the measured column width for the
 * default and wide choices at a 1440px viewport (sidebar 264px, so
 * the conversation area is 1176px wide).
 */

function widthChat(now) {
  return {
    id: "width-chat",
    title: "Width chat",
    createdAt: now - 10000,
    updatedAt: now - 10000,
    summary: "",
    manualOverride: false,
    messages: [
      {
        id: "width-chat-u",
        role: "user",
        content: "Hello",
        createdAt: now - 10000,
      },
      {
        id: "width-chat-a",
        role: "assistant",
        content: "Hello back, with a long enough reply to fill the column.",
        provider: "groq",
        model: "openai/gpt-oss-20b",
        createdAt: now - 9000,
      },
    ],
  };
}

async function openWidthChat(page, chatWidth) {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  // Seed the setting with an evaluate on the landing page: an init
  // script would re-apply on every reload. The version keeps the
  // settings migrations from resetting the choice.
  await page.evaluate((width) => {
    const settings = { version: 7 };
    if (width) settings.chatWidth = width;
    window.localStorage.setItem("switchyard.settings", JSON.stringify(settings));
  }, chatWidth);
  await seedChats(page, [widthChat(Date.now())]);
  await page.goto("/app/chat?chat=width-chat");
  await dismissWalkthrough(page);
  await page.waitForSelector(".message-assistant", { timeout: 15000 });
  return errors;
}

async function columnWidth(page) {
  return page.evaluate(() => {
    const body = document.querySelector(".message-assistant .message-body");
    const box = document.querySelector(".composer-box");
    return {
      body: Math.round(body.getBoundingClientRect().width),
      composer: Math.round(box.getBoundingClientRect().width),
    };
  });
}

test("the default chat width fills 880px of the conversation area", async ({
  page,
}) => {
  const errors = await openWidthChat(page, null);
  expect(await columnWidth(page)).toEqual({ body: 880, composer: 880 });
  assertNoErrors(errors);
});

test("the wide chat width fills 1024px of the conversation area", async ({
  page,
}) => {
  const errors = await openWidthChat(page, "wide");
  expect(await columnWidth(page)).toEqual({ body: 1024, composer: 1024 });
  assertNoErrors(errors);
});
