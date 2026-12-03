/**
 * Message versions, used by edit and regenerate.
 *
 * A message keeps every branch it has had. The visible branch is chosen by
 * index, which the Previous version and Next version controls move through.
 * Editing a user message appends a branch instead of overwriting history.
 */
export function ensureVersions(message) {
  if (!message) return message;
  if (!Array.isArray(message.versions) || !message.versions.length) {
    message.versions = [
      {
        content: String(message.content || ""),
        provider: message.provider || null,
        model: message.model || null,
        createdAt: Number(message.createdAt) || Date.now(),
      },
    ];
    message.versionIndex = 0;
  }
  const index = Number(message.versionIndex);
  message.versionIndex = Number.isInteger(index) && index >= 0 && index < message.versions.length ? index : 0;
  return message;
}

export function activeVersion(message) {
  ensureVersions(message);
  if (!message) return null;
  return message.versions[message.versionIndex];
}

export function visibleContent(message) {
  const version = activeVersion(message);
  return version ? String(version.content || "") : "";
}

export function addVersion(message, { content, provider = null, model = null, createdAt = Date.now() }) {
  ensureVersions(message);
  message.versions.push({ content: String(content || ""), provider, model, createdAt });
  message.versionIndex = message.versions.length - 1;
  message.content = visibleContent(message);
  message.provider = activeVersion(message).provider;
  message.model = activeVersion(message).model;
  return message;
}

export function selectVersion(message, index) {
  ensureVersions(message);
  const next = Number(index);
  if (!Number.isInteger(next) || next < 0 || next >= message.versions.length) return false;
  message.versionIndex = next;
  const version = message.versions[next];
  message.content = String(version.content || "");
  message.provider = version.provider || null;
  message.model = version.model || null;
  return true;
}

export function stepVersion(message, direction = 1) {
  ensureVersions(message);
  const next = message.versionIndex + (direction >= 0 ? 1 : -1);
  if (next < 0 || next >= message.versions.length) return false;
  return selectVersion(message, next);
}

export function hasBranches(message) {
  return Boolean(message && Array.isArray(message.versions) && message.versions.length > 1);
}

/**
 * Edit a user message and regenerate from that point. Messages after the edited
 * one are detached from the visible list but kept in the chat's branches map,
 * so nothing is destroyed. Returns the new message list to use.
 */
export function editUserMessage(chat, messageId, text) {
  if (!chat || !Array.isArray(chat.messages)) return null;
  const index = chat.messages.findIndex((message) => message.id === messageId);
  if (index === -1) return null;
  const message = chat.messages[index];
  if (message.role !== "user") return null;
  addVersion(message, { content: text });
  const head = chat.messages.slice(0, index + 1);
  const removed = chat.messages.slice(index + 1);
  if (removed.length) {
    chat.branches = chat.branches && typeof chat.branches === "object" ? chat.branches : {};
    chat.branches[message.id] = removed;
  }
  chat.messages = head;
  return head;
}

/** Restore the branch that was detached by an edit, for the version control. */
export function restoreBranch(chat, messageId) {
  if (!chat || !chat.branches || !chat.branches[messageId]) return false;
  chat.messages = [...chat.messages, ...chat.branches[messageId]];
  delete chat.branches[messageId];
  return true;
}
