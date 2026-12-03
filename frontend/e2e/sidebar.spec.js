import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
} from "./helpers.js";

async function sidebarWidth(page) {
  const columns = await page.evaluate(() =>
    getComputedStyle(document.querySelector(".chat-layout")).gridTemplateColumns
  );
  return Number.parseInt(columns.split(" ")[0], 10);
}

test("sidebar drag resizes the chat list and persists across reload", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat");
  await dismissWalkthrough(page);
  await expect(page.locator("#sidebar-resizer")).toBeVisible();

  const before = await sidebarWidth(page);
  const box = await page.locator("#sidebar-resizer").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const after = await sidebarWidth(page);
  expect(after).toBeGreaterThan(before + 40);

  await page.reload();
  await dismissWalkthrough(page);
  expect(await sidebarWidth(page)).toBe(after);

  assertNoErrors(errors);
});

test("sidebar keyboard resize steps, bounds, and reset work", async ({
  page,
}) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat");
  await dismissWalkthrough(page);
  await page.locator("#sidebar-resizer").focus();
  await page.keyboard.press("End");
  expect(await sidebarWidth(page)).toBe(420);
  await page.keyboard.press("Home");
  expect(await sidebarWidth(page)).toBe(200);
  await page.keyboard.press("ArrowRight");
  expect(await sidebarWidth(page)).toBe(216);
  await page.dblclick("#sidebar-resizer");
  expect(await sidebarWidth(page)).toBe(264);

  assertNoErrors(errors);
});

test("collapsed sidebar reopens from the toolbar toggle", async ({ page }) => {
  const errors = collectErrors(page);

  await page.goto("/app/chat");
  await dismissWalkthrough(page);

  // Collapse: the sidebar and its own collapse button disappear, and the
  // toolbar toggle becomes the only way back in.
  await page.locator("#sidebar-collapse").click();
  await expect(page.locator("#chat-sidebar")).toBeHidden();
  await expect(page.locator("#sidebar-toggle")).toBeVisible();

  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#chat-sidebar")).toBeVisible();
  await expect(page.locator("#sidebar-toggle")).toHaveAttribute(
    "aria-expanded",
    "true"
  );

  // The collapsed choice survives a reload, and the toggle still reopens it.
  await page.locator("#sidebar-collapse").click();
  await page.reload();
  await dismissWalkthrough(page);
  await expect(page.locator("#chat-sidebar")).toBeHidden();
  await expect(page.locator("#sidebar-toggle")).toBeVisible();
  await page.locator("#sidebar-toggle").click();
  await expect(page.locator("#chat-sidebar")).toBeVisible();

  assertNoErrors(errors);
});
