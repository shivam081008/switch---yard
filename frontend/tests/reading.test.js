import test from "node:test";
import assert from "node:assert/strict";
import { dayBucket, daysBetween, separatorLabel, startOfDay } from "../js/datetime.js";
import { buildDetails, detailRows, formatDuration, normalizeDetails } from "../js/details.js";
import { formatQuote, insertQuote, isQuotableSelection } from "../js/selection.js";
import { chatToText, chatsToHtml, chatsToText, exportFilename } from "../js/exports.js";
import {
  clampSidebarWidth,
  groupChats,
  normalizeSidebar,
  separatorValues,
  stepSidebarWidth,
  widthFromPointer,
} from "../js/sidebar.js";
import { edgeIndex, moveIndex, typeAheadIndex, typeAheadAdd } from "../js/listnav.js";
import { setLanguage } from "../js/i18n.js";

const t = (key, params = {}) => {
  const table = {
    "export.you": "You",
    "export.assistant": "Assistant",
    "export.note": "Note",
    "export.title": "Switchyard export",
    "details.autoSwitch": "Produced after an automatic switch",
    "export.format.html": "HTML",
    "export.includes": "Includes {count} chat(s) as {format}. Keys are never included.",
  };
  return (table[key] || key).replace(/\{(\w+)\}/g, (match, name) =>
    params[name] === undefined ? match : String(params[name])
  );
};

test("day buckets follow the local calendar across midnight", () => {
  const now = new Date(2026, 10, 24, 0, 5).getTime();
  const lateYesterday = new Date(2026, 10, 23, 23, 55).getTime();
  assert.equal(daysBetween(lateYesterday, now), 1);
  assert.equal(dayBucket(lateYesterday, now), "yesterday");
  assert.equal(dayBucket(now, now), "today");
  assert.equal(dayBucket(new Date(2026, 10, 20, 12).getTime(), now), "week");
  assert.equal(dayBucket(new Date(2026, 9, 1).getTime(), now), "older");
  assert.equal(startOfDay(now).getHours(), 0);
  assert.match(separatorLabel(now, now), /Today|today|Hoy|Heute|Hoje|आज|Aujourd/);
});

test("day bucket is stable for a timestamp late at night", () => {
  setLanguage("en", { persist: false });
  const now = new Date(2026, 0, 2, 23, 59).getTime();
  assert.equal(dayBucket(now, now), "today");
  const oneMinuteLater = new Date(2026, 0, 3, 0, 1).getTime();
  assert.equal(dayBucket(oneMinuteLater, oneMinuteLater), "today");
  assert.equal(dayBucket(now, oneMinuteLater), "yesterday");
});

test("response details keep only safe fields and format durations", () => {
  const details = buildDetails({
    provider: "openai",
    model: "gpt-4.1-mini",
    startedAt: 1000,
    firstTokenAt: 2500,
    finishedAt: 4500,
    promptText: "a".repeat(40),
    replyText: "b".repeat(40),
    autoSwitch: true,
  });
  assert.equal(details.firstTokenMs, 1500);
  assert.equal(details.totalMs, 3500);
  assert.ok(details.promptTokens > 0);
  assert.equal(details.autoSwitch, true);
  assert.equal(JSON.stringify(details).includes("key"), false);
  assert.equal(formatDuration(450), "450 ms");
  assert.equal(formatDuration(1500), "1.5 s");
  assert.equal(formatDuration(65000), "1:05");
  assert.equal(normalizeDetails({ provider: "x" }).model, null);
  const rows = detailRows(details);
  assert.ok(rows.some((row) => row.labelKey === "details.autoSwitch"));
});

test("quotes are formatted as a block and inserted without losing the draft", () => {
  assert.equal(formatQuote("a\nb"), "> a\n> b");
  assert.equal(formatQuote("   "), "");
  assert.equal(insertQuote("draft", "quote"), "draft\n\n> quote\n");
  assert.equal(insertQuote("", "quote"), "> quote\n");
  assert.equal(isQuotableSelection({ toString: () => "text" }, { withinReply: true }), true);
  assert.equal(isQuotableSelection({ toString: () => "text" }, { withinReply: false }), false);
  assert.equal(isQuotableSelection({ toString: () => "   " }, { withinReply: true }), false);
});

const chat = {
  id: "c1",
  title: "Notes",
  createdAt: 1,
  updatedAt: 2,
  messages: [
    { role: "user", content: "<script>alert(1)</script>", createdAt: 10 },
    { role: "assistant", content: "**bold** and a line\nwith a break", createdAt: 11, details: { model: "m", provider: "p", autoSwitch: true } },
    { role: "system-note", content: "note", createdAt: 12 },
  ],
};

test("text export includes the chat and marks the role", () => {
  const text = chatToText(chat, t);
  assert.match(text, /Notes/);
  assert.match(text, /\[You\]/);
  assert.match(text, /\[Assistant\]/);
  assert.match(text, /<script>/);
  assert.match(text, /Produced after an automatic switch/);
  assert.match(chatsToText([chat, chat], t), /Notes/);
});

test("HTML export is self-contained, escaped and never includes keys", () => {
  const html = chatsToHtml([chat], t);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<style>/);
  assert.equal(html.includes("<script>alert"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.equal(html.includes("<script src"), false);
  assert.equal(html.includes("sk-"), false);
  const keyLike = "sk-" + "a".repeat(30);
  const leaky = { ...chat, messages: [{ role: "user", content: `key ${keyLike}` }] };
  assert.equal(chatsToHtml([leaky], t).includes(keyLike), true);
  assert.equal(chatsToHtml([leaky], t, { render: () => "<p>safe</p>" }).includes(keyLike), false);
});

test("export filenames are readable and date stamped", () => {
  const name = exportFilename({ title: "My chat / test" }, "html", new Date("2026-11-24T00:00:00Z"));
  assert.equal(name, "switchyard-My-chat-test-2026-11-24.html");
});

test("sidebar width stays inside its bounds", () => {
  assert.equal(clampSidebarWidth(10), 200);
  assert.equal(clampSidebarWidth(9999), 420);
  assert.equal(clampSidebarWidth("bad"), 264);
  assert.equal(stepSidebarWidth(200, -1), 200);
  assert.equal(stepSidebarWidth(300, 1), 316);
  assert.deepEqual(separatorValues(1000), { now: 420, min: 200, max: 420 });
  assert.equal(widthFromPointer(300, -500), 200);
  assert.deepEqual(normalizeSidebar({ width: 500, collapsed: 1 }), { width: 420, collapsed: true });
});

test("chat groups put pinned first and split by day", () => {
  const now = new Date(2026, 10, 24, 12).getTime();
  const chats = [
    { id: "a", title: "Today", pinned: false, updatedAt: now },
    { id: "b", title: "Pinned", pinned: true, updatedAt: new Date(2026, 9, 1).getTime() },
    { id: "c", title: "Yesterday", pinned: false, updatedAt: new Date(2026, 10, 23, 12).getTime() },
    { id: "d", title: "Old", pinned: false, updatedAt: new Date(2026, 8, 1).getTime() },
  ];
  const groups = groupChats(chats, now);
  assert.equal(groups[0].id, "pinned");
  assert.deepEqual(groups[0].chats.map((chat) => chat.id), ["b"]);
  assert.equal(groups.find((group) => group.id === "today").chats[0].id, "a");
  assert.equal(groups.find((group) => group.id === "yesterday").chats[0].id, "c");
  assert.equal(groups.at(-1).id, "older");
});

test("chat list navigation wraps only when asked", () => {
  assert.equal(moveIndex(0, 1, 3), 1);
  assert.equal(moveIndex(0, -1, 3), 0);
  assert.equal(moveIndex(0, -1, 3, { wrap: true }), 2);
  assert.equal(moveIndex(2, 1, 3), 2);
  assert.equal(moveIndex(-1, 1, 3), 0);
  assert.equal(edgeIndex("end", 3), 2);
  assert.equal(edgeIndex("start", 0), -1);
  assert.equal(typeAheadIndex("p", ["Project", "Notes", "pinned"]), 0);
  assert.equal(typeAheadIndex("n", ["Project", "Notes"]), 1);
  assert.equal(typeAheadIndex("zz", ["Project"]), -1);
  assert.equal(typeAheadAdd("", "P"), "p");
  assert.equal(typeAheadAdd("p", "ArrowUp"), "p");
});
