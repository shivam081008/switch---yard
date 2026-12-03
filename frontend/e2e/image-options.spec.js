import { expect, test } from "@playwright/test";
import {
  assertNoErrors,
  collectErrors,
  dismissWalkthrough,
} from "./helpers.js";

/*
 * Image options panel, end to end: the aspect shapes are visible, picking
 * a ratio keeps the count already chosen, and the ratio and count reach
 * the generation request. Google carries the ratio (no size field);
 * OpenAI carries the size the ratio implies (its size field updates).
 */

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function seedKeys(page, keys) {
  await page.addInitScript((value) => {
    localStorage.setItem("switchyard.keys", JSON.stringify(value));
  }, keys);
}

async function openPanel(page) {
  await page.goto("/app/chat");
  await dismissWalkthrough(page);
  await page.locator('[data-mode="image"]').click();
  await expect(page.locator("#image-options")).toBeVisible();
  await page.locator(".image-options-summary").click();
  await expect(page.locator("#image-options-panel")).toBeVisible();
}

async function captureGenerate(page) {
  const bodies = [];
  await page.route("**/api/image/generate", async (route) => {
    bodies.push(JSON.parse(route.request().postData() || "{}"));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        images: [
          {
            data: TINY_PNG,
            mime: "image/png",
            width: 1,
            height: 1,
            seed: null,
            revisedPrompt: null,
          },
        ],
        usage: null,
      }),
    });
  });
  return bodies;
}

async function setCount(page, value) {
  await page.fill("#image-count", String(value));
  await page.evaluate(() => {
    document
      .querySelector("#image-count")
      .dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#image-count")).toHaveValue(String(value));
}

test("Google: aspect shapes show, ratio keeps the count, request carries ratio and count", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedKeys(page, { google: "dummy-google-key" });
  const bodies = await captureGenerate(page);
  await openPanel(page);

  const shapes = page.locator(".aspect-shape");
  await expect(shapes).toHaveCount(5);
  for (const shape of await shapes.all()) {
    const box = await shape.boundingBox();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
  }
  await expect(page.locator("#image-size")).toHaveCount(0);

  await setCount(page, 3);
  await page.locator(".aspect-button").nth(1).click();
  await expect(page.locator(".aspect-button").nth(1)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#image-count")).toHaveValue("3");

  await page.fill("#composer-input", "A red kite over a field");
  await page.click("#send-button");
  await expect
    .poll(() => bodies.length, { timeout: 15000 })
    .toBeGreaterThan(0);
  expect(bodies[0].aspect_ratio).toBe("16:9");
  expect(bodies[0].count).toBe(3);
  expect(bodies[0].size).toBeNull();
  await expect(page.locator("#chat-log img").first()).toBeVisible();

  assertNoErrors(errors);
});

test("OpenAI: picking a ratio updates the size field and the request carries size and count", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await seedKeys(page, { openai: "dummy-openai-key" });
  const bodies = await captureGenerate(page);
  await openPanel(page);

  await expect(page.locator("#image-size")).toHaveValue("1024x1024");
  await setCount(page, 2);
  await page.locator(".aspect-button").nth(3).click();
  await expect(page.locator("#image-size")).toHaveValue("1152x864");
  await expect(page.locator("#image-count")).toHaveValue("2");

  await page.fill("#composer-input", "A blue boat on a lake");
  await page.click("#send-button");
  await expect
    .poll(() => bodies.length, { timeout: 15000 })
    .toBeGreaterThan(0);
  expect(bodies[0].size).toBe("1152x864");
  expect(bodies[0].aspect_ratio).toBeNull();
  expect(bodies[0].count).toBe(2);
  await expect(page.locator("#chat-log img").first()).toBeVisible();

  assertNoErrors(errors);
});
