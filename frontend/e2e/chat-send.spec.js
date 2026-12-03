import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
} from "./helpers.js";

test("sending with an unreachable dummy key fails gracefully", async ({
  page,
}) => {
  // The dummy key cannot reach a real provider, so the send must end
  // in a visible failure note, not a crash. The network round trip can
  // take a while; give this spec a longer budget.
  test.setTimeout(60_000);
  const errors = collectErrors(page);

  await page.addInitScript(() => {
    localStorage.setItem(
      "switchyard.keys",
      JSON.stringify({ groq: "gsk_dummy" }),
    );
  });
  await page.goto("/app/chat");
  await dismissWalkthrough(page);

  await page.fill("#composer-input", "Hello from the end-to-end suite");
  await page.click("#send-button");

  await expect(
    page.locator(".error-panel, .system-note-text").first(),
  ).toBeVisible({ timeout: 45_000 });
  await expect(page.locator("#composer-input")).toBeEnabled();

  assertNoErrors(errors);
});
