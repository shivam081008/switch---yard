/**
 * Context handoff. Estimates size, trims old turns and builds the continuation
 * request used when a model fails in the middle of an answer.
 *
 * The estimate is deliberately rough: four characters per token. It is only
 * used to decide when to trim, never to bill or to count real provider usage.
 */
export const CHARS_PER_TOKEN = 4;
export const CONTEXT_SAFETY = 0.8;
export const MIN_RECENT_MESSAGES = 2;
export const CONTINUE_INSTRUCTION =
  "Continue the previous answer from the exact point where it stopped. Do not repeat text that is already written and do not add a greeting.";

export function estimateTokens(text) {
  const value = String(text || "");
  if (!value) return 0;
  return Math.ceil(value.length / CHARS_PER_TOKEN);
}

export function estimateMessagesTokens(messages = []) {
  return messages.reduce((total, message) => total + estimateTokens(message.content), 0);
}

/**
 * Split a conversation into what is sent and what should be summarized.
 * The newest messages and the system prompt are always kept.
 */
export function planHandoff({
  messages = [],
  contextWindow = 8000,
  systemPrompt = "",
  maxOutputTokens = 0,
}) {
  const windowSize = Math.max(1000, Number(contextWindow) || 8000);
  const budget = Math.max(
    256,
    Math.floor(windowSize * CONTEXT_SAFETY) - Math.max(0, Number(maxOutputTokens) || 0) -
      estimateTokens(systemPrompt)
  );
  const usable = messages.filter((message) => message.role !== "system-note");
  const totalTokens = estimateMessagesTokens(usable);

  if (totalTokens <= budget) {
    return {
      fits: true,
      messages: usable.slice(),
      trimmedCount: 0,
      needsSummary: false,
      messagesToSummarize: [],
      estimatedTokens: totalTokens,
      budgetTokens: budget,
    };
  }

  const kept = [];
  let used = 0;
  for (let index = usable.length - 1; index >= 0; index -= 1) {
    const message = usable[index];
    const cost = estimateTokens(message.content);
    const roomLeft = budget - used;
    const mustKeep = kept.length < MIN_RECENT_MESSAGES;
    if (!mustKeep && cost > roomLeft) break;
    kept.unshift(message);
    used += cost;
  }
  const trimmedCount = usable.length - kept.length;
  return {
    fits: trimmedCount === 0,
    messages: kept,
    trimmedCount,
    needsSummary: trimmedCount > 0,
    messagesToSummarize: trimmedCount > 0 ? usable.slice(0, trimmedCount) : [],
    estimatedTokens: used,
    budgetTokens: budget,
  };
}

/** Request body used to fold older turns into one system note. */
export function buildSummaryMessages(messages = []) {
  return messages.map((message) => ({
    role: message.role === "system-note" ? "user" : message.role,
    content: message.content,
  }));
}

/** Combine a stored summary with the messages kept for the next model. */
export function attachSummary(handoff, summary) {
  const text = String(summary || "").trim();
  if (!text) return { messages: handoff.messages, note: "" };
  return {
    messages: [
      { role: "system", content: `Summary of earlier messages: ${text}` },
      ...handoff.messages,
    ],
    note: text,
  };
}

/** Messages sent to the next model so it can finish a stopped answer. */
export function buildContinuation(messages = [], partialText = "") {
  const partial = String(partialText || "").trimEnd();
  return [
    ...messages.filter((message) => message.role !== "system-note"),
    { role: "assistant", content: partial },
    { role: "user", content: CONTINUE_INSTRUCTION },
  ];
}

/** Messages sent to the next model after a failed attempt that wrote nothing. */
export function buildRetryMessages(messages = []) {
  return messages.filter((message) => message.role !== "system-note");
}

export function handoffNote(trimmedCount, providerLabel, summaryUsed) {
  const base = `Trimmed the ${trimmedCount} oldest messages to fit the context window of ${providerLabel}.`;
  return summaryUsed ? `${base} A short summary replaced them.` : base;
}

export function contextUsage(estimatedTokens, contextWindow) {
  const windowSize = Math.max(1, Number(contextWindow) || 1);
  return Math.min(1, Math.max(0, estimatedTokens / windowSize));
}
