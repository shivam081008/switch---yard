import test from "node:test";
import assert from "node:assert/strict";

import { searchChats } from "../js/global-search.js";

function chat(id, title, messages, updatedAt = 1000) {
  return { id, title, createdAt: 1, updatedAt, messages };
}

function message(id, role, content) {
  return { id, role, content, createdAt: 1 };
}

test("short queries return nothing", () => {
  const chats = [chat("c1", "Hello", [message("m1", "user", "hello world")])];
  assert.deepEqual(searchChats(chats, ""), []);
  assert.deepEqual(searchChats(chats, "h"), []);
  assert.deepEqual(searchChats(chats, "  "), []);
});

test("title matches come first with the title as the snippet", () => {
  const chats = [
    chat("c1", "Paris trip", [message("m1", "user", "something else")], 2000),
    chat("c2", "Other", [message("m2", "user", "we went to Paris")], 1000),
  ];
  const results = searchChats(chats, "paris");
  assert.equal(results.length, 2);
  assert.equal(results[0].chatId, "c1");
  assert.equal(results[0].titleMatch, true);
  assert.equal(results[0].snippet, "Paris trip");
  assert.equal(results[0].messageId, null);
  assert.equal(results[1].chatId, "c2");
  assert.equal(results[1].messageId, "m2");
});

test("message matches carry a snippet window with the match offset", () => {
  const content = "A".repeat(100) + " needle " + "B".repeat(100);
  const results = searchChats(
    [chat("c1", "T", [message("m1", "assistant", content)])],
    "needle"
  );
  assert.equal(results.length, 1);
  assert.ok(results[0].snippet.startsWith("…"));
  assert.ok(results[0].snippet.endsWith("…"));
  assert.equal(
    results[0].snippet.slice(results[0].matchStart, results[0].matchStart + results[0].matchLength),
    "needle"
  );
});

test("search ignores case and accents", () => {
  const chats = [chat("c1", "T", [message("m1", "user", "Visit the café today")])];
  assert.equal(searchChats(chats, "CAFE").length, 1);
  assert.equal(searchChats(chats, "café").length, 1);
});

test("system notes are skipped and matches cap per chat and overall", () => {
  const messages = [message("n1", "system-note", "needle note")];
  for (let index = 0; index < 5; index += 1) {
    messages.push(message(`m${index}`, "user", `needle ${index}`));
  }
  const chats = [chat("c1", "T", messages)];
  const results = searchChats(chats, "needle");
  assert.equal(results.length, 3);
  assert.ok(results.every((result) => result.role === "user"));

  const many = Array.from({ length: 30 }, (_, index) =>
    chat(`c${index}`, `Chat ${index}`, [message("m", "user", "needle here")], 5000 - index)
  );
  assert.equal(searchChats(many, "needle").length, 30);
  assert.ok(searchChats(many, "needle", { limit: 10 }).length <= 10);
});

test("most recently updated chats come first", () => {
  const chats = [
    chat("old", "T", [message("m1", "user", "needle")], 100),
    chat("new", "T", [message("m2", "user", "needle")], 900),
  ];
  const results = searchChats(chats, "needle");
  assert.equal(results[0].chatId, "new");
});

test("empty and malformed input never throws", () => {
  assert.deepEqual(searchChats(null, "needle"), []);
  assert.deepEqual(searchChats([{ id: "x" }], "needle"), []);
  assert.deepEqual(searchChats([], "needle"), []);
});
