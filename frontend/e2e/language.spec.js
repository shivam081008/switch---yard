import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
  seedChats,
} from "./helpers.js";

/*
 * The interface language must never rewrite chat content. The language
 * control lives on the Settings Appearance tab (there is no language
 * select in the app header), so this spec switches it there, then
 * re-opens the chat and compares the message body byte for byte.
 */
test("switching the UI language leaves message text byte-identical", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const hindiBody = "नमस्ते दुनिया, यह परीक्षण संदेश हिन्दी में लिखा गया है।";
  const now = Date.now();

  await page.goto("/");
  await seedChats(page, [
    {
      id: "hindi-chat",
      title: "Hindi chat",
      createdAt: now - 10000,
      updatedAt: now - 10000,
      summary: "",
      manualOverride: false,
      messages: [
        {
          id: "hindi-chat-u",
          role: "user",
          content: hindiBody,
          createdAt: now - 10000,
        },
        {
          id: "hindi-chat-a",
          role: "assistant",
          content: "यह उत्तर भी हिन्दी में है।",
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          createdAt: now - 9000,
        },
      ],
    },
  ]);

  await page.goto("/app/chat?chat=hindi-chat");
  await dismissWalkthrough(page);
  const before = await page
    .locator(".message-body")
    .first()
    .innerText();
  expect(before.trim()).toBe(hindiBody);

  await page.goto("/app/settings#appearance");
  await page.selectOption("#display-language", "hi");
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");

  await page.goto("/app/chat?chat=hindi-chat");
  await dismissWalkthrough(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "hi");
  const after = await page
    .locator(".message-body")
    .first()
    .innerText();
  expect(after.trim()).toBe(before.trim());
  expect(after.trim()).toBe(hindiBody);

  assertNoErrors(errors);
});
