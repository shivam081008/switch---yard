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
  const banner = page.locator("#panel-keys .keys-required-banner");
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

test("test connection assigns a custom API model and sets it up for images", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const bodies = [];
  await page.route("**/api/provider-models", async (route) => {
    bodies.push(JSON.parse(route.request().postData() || "{}"));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        models: ["custom-chat-1", "custom-image-1"],
        suggested: "custom-chat-1",
        message: "The provider listed 2 chat models.",
      }),
    });
  });
  await page.route("**/api/test-key", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "valid", message: "The provider accepted this key." }),
    });
  });

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "switchyard.customApis",
      JSON.stringify([
        {
          id: "custom:test1",
          name: "Test Gateway",
          baseUrl: "https://gateway.example.com/v1",
          model: "old-chat-model",
          contextWindow: 32000,
        },
      ])
    );
    localStorage.setItem("switchyard.keys", JSON.stringify({ "custom:test1": "key-test" }));
  });

  await page.goto("/app/settings/keys");
  const card = page.locator('article[data-provider="custom:test1"]');
  const modelInput = card.locator("#model-custom-test1");
  await expect(modelInput).toHaveValue("old-chat-model");
  await expect(card.locator("#base-custom-test1")).toHaveValue(
    "https://gateway.example.com/v1"
  );
  await card.locator("#key-custom-test1").fill("key-test");
  await card.getByRole("button", { name: "Test connection" }).click();

  await expect(modelInput).toHaveValue("custom-chat-1");
  expect(bodies).toHaveLength(1);
  expect(bodies[0].provider).toBe("custom");
  expect(bodies[0].base_url).toBe("https://gateway.example.com/v1");
  const imageModels = await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem("switchyard.settings") || "{}");
    return settings.imageModels || {};
  });
  expect(imageModels["custom:test1"]).toBe("custom-image-1");
  assertNoErrors(errors);
});

test("image test assigns the image model and sets the provider up for chat", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const imageBodies = [];
  await page.route("**/api/provider-models", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    const image = body.kind === "image";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        models: image ? ["gpt-image-1", "dall-e-3"] : ["gpt-4.1-mini"],
        suggested: image ? "gpt-image-1" : "gpt-4.1-mini",
        message: image
          ? "The provider listed 2 image models."
          : "The provider listed 1 chat models.",
      }),
    });
  });
  await page.route("**/api/image/test", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    imageBodies.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        body.confirm
          ? { status: "valid", message: "The provider accepted this key." }
          : {
              status: "cost",
              message: "Testing sends one small image and may use credits. Continue?",
            }
      ),
    });
  });

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("switchyard.keys", JSON.stringify({ openai: "sk-test" }));
    localStorage.setItem(
      "switchyard.settings",
      JSON.stringify({ imageModels: { openai: "old-image-model" } })
    );
  });

  await page.goto("/app/settings#images");
  const banner = page.locator("#panel-images .keys-required-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Test connection is mandatory");
  const card = page.locator('article[data-image-provider="openai"]');
  const modelInput = card.locator("#image-model-openai");
  await expect(modelInput).toHaveValue("old-image-model");
  await card.getByRole("button", { name: "Test connection" }).click();

  await expect(modelInput).toHaveValue("gpt-image-1");
  await page.getByRole("button", { name: "Test and use credits" }).click();
  await expect(card.locator(".test-result")).toContainText(
    "Image model set automatically to gpt-image-1"
  );
  expect(imageBodies).toHaveLength(2);
  expect(imageBodies[1].model).toBe("gpt-image-1");
  expect(imageBodies[1].confirm).toBe(true);
  const chatConfigs = await page.evaluate(() => {
    const configs = JSON.parse(localStorage.getItem("switchyard.providers") || "{}");
    return configs;
  });
  expect(chatConfigs.openai.model).toBe("gpt-4.1-mini");
  assertNoErrors(errors);
});
