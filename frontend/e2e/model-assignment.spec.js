import { expect, test } from "@playwright/test";
import { assertNoErrors, collectErrors } from "./helpers.js";

/*
 * Automatic model assignment: Test connection asks the provider for its
 * live model list first. A retired model name is replaced by a working
 * one and the test runs with the replacement; a typed model the provider
 * still lists is kept. The keys tab also carries a banner that says
 * testing is mandatory, above the provider cards.
 */

async function seedGroqConfig(page, model) {
  await page.goto("/");
  await page.evaluate((value) => {
    localStorage.setItem(
      "switchyard.providers",
      JSON.stringify({ groq: { model: value, contextWindow: 128000 } })
    );
    localStorage.setItem("switchyard.keys", JSON.stringify({ groq: "gsk-test" }));
  }, model);
}

async function interceptModelsAndTest(page, bodies) {
  await page.route("**/api/provider-models", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        models: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3-32b"],
        suggested: "openai/gpt-oss-20b",
        message: "The provider listed 3 chat models.",
      }),
    });
  });
  await page.route("**/api/test-key", async (route) => {
    bodies.push(JSON.parse(route.request().postData() || "{}"));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "valid",
        message: "The provider accepted this key.",
      }),
    });
  });
}

test("keys tab banner says testing is mandatory, above the cards", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto("/app/settings/keys");
  const banner = page.locator(".keys-required-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Test connection is mandatory");
  await expect(banner).toContainText("Save key");
  const beforeCards = await page.evaluate(() => {
    const bannerEl = document.querySelector(".keys-required-banner");
    const grid = document.querySelector("#provider-cards");
    const style = getComputedStyle(bannerEl);
    return {
      before:
        bannerEl.compareDocumentPosition(grid) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      background: style.backgroundColor,
    };
  });
  expect(beforeCards.before).toBeTruthy();
  expect(beforeCards.background).not.toBe("rgba(0, 0, 0, 0)");
  assertNoErrors(errors);
});

test("test connection replaces a retired Groq model with a live one", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const bodies = [];
  await interceptModelsAndTest(page, bodies);
  await seedGroqConfig(page, "llama-3.3-70b-versatile");

  await page.goto("/app/settings/keys");
  const card = page.locator('article[data-provider="groq"]');
  const modelInput = card.locator("#model-groq");
  await expect(modelInput).toHaveValue("llama-3.3-70b-versatile");
  await card.locator("#key-groq").fill("gsk-test");
  await card.getByRole("button", { name: "Test connection" }).click();

  await expect(modelInput).toHaveValue("openai/gpt-oss-20b");
  await expect(card.locator(".test-result")).toContainText(
    "Model set automatically to openai/gpt-oss-20b"
  );
  expect(bodies).toHaveLength(1);
  expect(bodies[0].model).toBe("openai/gpt-oss-20b");
  const options = await page.evaluate(() => {
    const list = document.querySelector("#models-groq");
    return [...list.querySelectorAll("option")].map((option) => option.value);
  });
  expect(options).toContain("qwen/qwen3-32b");
  assertNoErrors(errors);
});

test("test connection keeps a typed model the provider still lists", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const bodies = [];
  await interceptModelsAndTest(page, bodies);
  await seedGroqConfig(page, "qwen/qwen3-32b");

  await page.goto("/app/settings/keys");
  const card = page.locator('article[data-provider="groq"]');
  const modelInput = card.locator("#model-groq");
  await expect(modelInput).toHaveValue("qwen/qwen3-32b");
  await card.locator("#key-groq").fill("gsk-test");
  await card.getByRole("button", { name: "Test connection" }).click();

  await expect(modelInput).toHaveValue("qwen/qwen3-32b");
  await expect(card.locator(".test-result")).toContainText(
    "The provider accepted this key."
  );
  await expect(card.locator(".test-result")).not.toContainText(
    "Model set automatically"
  );
  expect(bodies).toHaveLength(1);
  expect(bodies[0].model).toBe("qwen/qwen3-32b");
  assertNoErrors(errors);
});
