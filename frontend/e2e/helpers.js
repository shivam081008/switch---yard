import { expect } from "@playwright/test";

/*
 * Shared helpers for the end-to-end suite. These only drive the public
 * UI and browser storage APIs; no application code is imported here.
 */

/** Attach pageerror/console-error collection to a page; returns the list. */
export function collectErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(`console: ${message.text()}`);
    }
  });
  return errors;
}

export function assertNoErrors(errors) {
  expect(errors, "expected no page or console errors").toEqual([]);
}

/**
 * Dismiss the first-run walkthrough if it is showing; a no-op otherwise.
 * The dialog appears asynchronously after the chat page initialises, so
 * the click waits for the button instead of racing it.
 */
export async function dismissWalkthrough(page) {
  const skip = page.getByRole("button", { name: "Skip the walkthrough" });
  try {
    await skip.click({ timeout: 8000 });
    await skip.waitFor({ state: "detached", timeout: 5000 });
  } catch {
    /* Walkthrough is not showing. */
  }
}

/**
 * Write chat records straight into the app's IndexedDB store.
 *
 * The store is database "switchyard" version 2, object store "chats"
 * (keyPath "id"); the app normalises records on read
 * (frontend/js/storage.js: normalizeChat), so only the fields the
 * normaliser requires are needed here: a non-empty title, a messages
 * array, and messages with a valid role ("user" | "assistant" |
 * "system-note") and string content. Missing fields get defaults.
 * The upgrade handler mirrors the app's own so a fresh profile ends up
 * with the same two stores.
 */
export async function seedChats(page, records) {
  await page.evaluate(async (chats) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open("switchyard", 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("chats")) {
          db.createObjectStore("chats", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("images")) {
          const images = db.createObjectStore("images", { keyPath: "id" });
          images.createIndex("byChat", "chatId", { unique: false });
          images.createIndex("byCreated", "createdAt", { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("chats", "readwrite");
        const store = tx.objectStore("chats");
        for (const record of chats) store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  }, records);
}

/** Two deterministic chats for the sidebar-switch spec. */
export function twoChats(now = Date.now()) {
  return [
    {
      id: "chat-one",
      title: "First chat about Paris",
      createdAt: now - 20000,
      updatedAt: now - 20000,
      summary: "",
      manualOverride: false,
      messages: [
        {
          id: "chat-one-u",
          role: "user",
          content: "What is the capital of France?",
          createdAt: now - 20000,
        },
        {
          id: "chat-one-a",
          role: "assistant",
          content: "Paris is the capital of France.",
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          createdAt: now - 19000,
        },
      ],
    },
    {
      id: "chat-two",
      title: "Second chat about space",
      createdAt: now - 10000,
      updatedAt: now - 10000,
      summary: "",
      manualOverride: false,
      messages: [
        {
          id: "chat-two-u",
          role: "user",
          content: "Tell me about black holes.",
          createdAt: now - 10000,
        },
        {
          id: "chat-two-a",
          role: "assistant",
          content: "A black hole is a region where gravity is extreme.",
          provider: "groq",
          model: "llama-3.3-70b-versatile",
          createdAt: now - 9000,
        },
      ],
    },
  ];
}
