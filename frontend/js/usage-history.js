/**
 * Usage history: token totals from stored chat details, spend estimates
 * from rates the user enters, and the spend alert.
 *
 * Token counts come from message details, which the app measures locally
 * with estimateTokens (providers count tokens with their own tokenizers,
 * so every number here is an estimate and is labelled as one). Spend is
 * never invented: it is computed only for providers the user has entered
 * a rate for, at that rate. Nothing here talks to a server.
 */
export const MAX_RATE_PER_MILLION_USD = 10000;
export const MAX_SPEND_ALERT_USD = 100000;

function positiveInt(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function rateValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(MAX_RATE_PER_MILLION_USD, number);
}

/** Rates keyed by provider id: { inputPerMillion, outputPerMillion } in USD. */
export function normalizeUsageRates(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  let count = 0;
  for (const [providerId, value] of Object.entries(raw)) {
    if (typeof providerId !== "string" || !providerId || providerId.length > 64) continue;
    if (!value || typeof value !== "object") continue;
    const input = rateValue(value.inputPerMillion ?? value.input);
    const output = rateValue(value.outputPerMillion ?? value.output);
    if (input === 0 && output === 0) continue;
    clean[providerId] = { inputPerMillion: input, outputPerMillion: output };
    count += 1;
    if (count >= 100) break;
  }
  return clean;
}

/** Monthly spend alert in USD; 0 means off. */
export function normalizeSpendAlert(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(MAX_SPEND_ALERT_USD, Math.round(number * 100) / 100);
}

function monthKey(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Aggregate estimated tokens across stored chats.
 *
 * Returns totals, per-provider breakdowns (with models and last use) and
 * per-month buckets. Messages without details contribute their message
 * count but no tokens; system notes are not replies and are skipped.
 */
export function summarizeUsage(chats, { now = Date.now() } = {}) {
  const summary = {
    total: { promptTokens: 0, replyTokens: 0, messages: 0, chats: 0 },
    byProvider: {},
    months: {},
    currentMonth: monthKey(now),
  };
  for (const chat of Array.isArray(chats) ? chats : []) {
    if (!chat || !Array.isArray(chat.messages)) continue;
    let chatHasReply = false;
    for (const message of chat.messages) {
      if (!message || message.role !== "assistant") continue;
      chatHasReply = true;
      const details = message.details && typeof message.details === "object" ? message.details : {};
      const provider = typeof details.provider === "string" && details.provider ? details.provider : "unknown";
      const model = typeof details.model === "string" && details.model ? details.model : null;
      const promptTokens = positiveInt(details.promptTokens);
      const replyTokens = positiveInt(details.replyTokens);
      const at = positiveInt(message.createdAt) || positiveInt(chat.updatedAt) || now;
      const entry = summary.byProvider[provider] || {
        provider,
        promptTokens: 0,
        replyTokens: 0,
        messages: 0,
        chats: 0,
        models: {},
        lastUsedAt: 0,
        chatIds: new Set(),
      };
      entry.promptTokens += promptTokens;
      entry.replyTokens += replyTokens;
      entry.messages += 1;
      if (chat.id !== undefined) entry.chatIds.add(chat.id);
      if (model) entry.models[model] = (entry.models[model] || 0) + 1;
      if (at > entry.lastUsedAt) entry.lastUsedAt = at;
      summary.byProvider[provider] = entry;
      const month = monthKey(at);
      if (month) {
        const bucket = summary.months[month] || { promptTokens: 0, replyTokens: 0, messages: 0 };
        bucket.promptTokens += promptTokens;
        bucket.replyTokens += replyTokens;
        bucket.messages += 1;
        summary.months[month] = bucket;
      }
      summary.total.promptTokens += promptTokens;
      summary.total.replyTokens += replyTokens;
      summary.total.messages += 1;
    }
    if (chatHasReply) summary.total.chats += 1;
  }
  for (const entry of Object.values(summary.byProvider)) {
    entry.chats = entry.chatIds.size;
    delete entry.chatIds;
  }
  return summary;
}

/** Estimated spend in USD from a summary and user-entered rates. */
export function estimateSpend(summary, rates = {}) {
  const cleanRates = normalizeUsageRates(rates);
  const byProvider = {};
  let totalUsd = 0;
  let rated = false;
  for (const entry of Object.values(summary ? summary.byProvider || {} : {})) {
    const rate = cleanRates[entry.provider];
    if (!rate) {
      byProvider[entry.provider] = { spendUsd: null, rated: false };
      continue;
    }
    rated = true;
    const spendUsd =
      (entry.promptTokens / 1_000_000) * rate.inputPerMillion +
      (entry.replyTokens / 1_000_000) * rate.outputPerMillion;
    byProvider[entry.provider] = { spendUsd, rated: true };
    totalUsd += spendUsd;
  }
  return { byProvider, totalUsd: rated ? totalUsd : null, rated };
}

/** "none" when no alert is set, "under" below the cap, "over" at/above it. */
export function spendAlertState(totalUsd, capUsd) {
  const cap = normalizeSpendAlert(capUsd);
  if (cap <= 0 || totalUsd === null || !Number.isFinite(Number(totalUsd))) return "none";
  return Number(totalUsd) >= cap ? "over" : "under";
}

/** Tokens for the current calendar month, for the dashboard headline. */
export function currentMonthTokens(summary) {
  if (!summary || !summary.currentMonth) return { promptTokens: 0, replyTokens: 0, messages: 0 };
  return summary.months[summary.currentMonth] || { promptTokens: 0, replyTokens: 0, messages: 0 };
}
