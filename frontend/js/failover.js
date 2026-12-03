/**
 * Failover planning. No DOM access, so every rule can be tested directly.
 *
 * The chat layer asks this module what to do after a failure and then performs
 * the switch, insert or prompt. Providers without a key are never considered.
 */
export const FAILURE_KINDS = Object.freeze({
  SWITCH: "switch",
  KEY_REJECTED: "key_rejected",
  REQUEST_ERROR: "request_error",
});

export const COOLDOWN_REASONS = Object.freeze({
  rate_limit: "rate limit reached",
  quota: "quota used up",
  outage: "provider unavailable",
  timeout: "request timed out",
  network: "network error",
  cutoff: "stream stopped early",
  overload: "provider overloaded",
});

const QUOTA_WORDS = [
  "quota",
  "credit",
  "billing",
  "exhausted",
  "insufficient",
  "capacity",
  "overloaded",
  "usage limit",
];

export function providerLabel(provider, fallbackId = "provider") {
  if (provider && typeof provider === "object") {
    return provider.name || provider.id || fallbackId;
  }
  return typeof provider === "string" && provider ? provider : fallbackId;
}

/**
 * Turn a transport level failure into one of the three app kinds.
 * @param {{kind?: string, status?: number, message?: string}} failure
 */
export function classifyFailure(failure = {}) {
  const kind = failure.kind;
  if (kind === FAILURE_KINDS.KEY_REJECTED) {
    return { kind: FAILURE_KINDS.KEY_REJECTED, reason: "key rejected" };
  }
  if (kind === "content_policy") {
    return { kind: FAILURE_KINDS.REQUEST_ERROR, reason: "content policy" };
  }
  if (kind === FAILURE_KINDS.REQUEST_ERROR) {
    return { kind: FAILURE_KINDS.REQUEST_ERROR, reason: "request refused" };
  }
  if (kind === FAILURE_KINDS.SWITCH) {
    return { kind: FAILURE_KINDS.SWITCH, reason: reasonFromMessage(failure.message) };
  }
  const status = Number(failure.status);
  if (status === 401 || status === 403) {
    return { kind: FAILURE_KINDS.KEY_REJECTED, reason: "key rejected" };
  }
  if (status === 429) {
    return { kind: FAILURE_KINDS.SWITCH, reason: "rate limit reached" };
  }
  if (status === 402) {
    return { kind: FAILURE_KINDS.SWITCH, reason: "quota used up" };
  }
  if (status >= 500) {
    return { kind: FAILURE_KINDS.SWITCH, reason: "provider unavailable" };
  }
  if (status === 400) {
    const reason = reasonFromMessage(failure.message);
    if (reason !== "provider error") {
      return { kind: FAILURE_KINDS.SWITCH, reason };
    }
    return { kind: FAILURE_KINDS.REQUEST_ERROR, reason: "request refused" };
  }
  if (status === 0) {
    return { kind: FAILURE_KINDS.SWITCH, reason: "network error" };
  }
  return { kind: FAILURE_KINDS.REQUEST_ERROR, reason: "provider error" };
}

function reasonFromMessage(message) {
  const text = String(message || "").toLowerCase();
  if (!text) return "provider error";
  if (text.includes("timed out") || text.includes("timeout") || text.includes("did not answer")) {
    return "request timed out";
  }
  if (text.includes("cut off") || text.includes("stopped sending") || text.includes("finished")) {
    return "stream stopped early";
  }
  if (text.includes("overload")) return "provider overloaded";
  if (text.includes("network") || text.includes("reached")) return "network error";
  if (text.includes("quota") || QUOTA_WORDS.some((word) => text.includes(word))) {
    return "quota used up";
  }
  if (text.includes("rate limit")) return "rate limit reached";
  if (text.includes("unavailable") || text.includes("temporarily")) return "provider unavailable";
  return "provider error";
}

/**
 * A provider entry can be picked only when a key is stored and the key has not
 * been rejected.
 */
export function isUsable(entry) {
  if (!entry) return false;
  if (!entry.keyStored) return false;
  return entry.status !== "rejected";
}

export function coolingDown(providerId, cooldowns = {}, now = Date.now()) {
  const until = Number(cooldowns[providerId] || 0);
  return until > now;
}

export function startCooldown(cooldowns = {}, providerId, minutes, now = Date.now()) {
  const duration = Math.max(0, Number(minutes) || 0) * 60 * 1000;
  if (!providerId || duration <= 0) return { ...cooldowns };
  return { ...cooldowns, [providerId]: now + duration };
}

export function clearCooldown(cooldowns = {}, providerId) {
  const next = { ...cooldowns };
  delete next[providerId];
  return next;
}

/**
 * Ordered list of providers that may be tried, following the user ranking.
 * Entries missing from the ranking keep their configuration order at the end.
 */
export function rankedProviders(order = [], entries = []) {
  const byId = new Map(entries.map((entry) => [entry.providerId, entry]));
  const ranked = [];
  for (const providerId of order) {
    const entry = byId.get(providerId);
    if (entry) {
      ranked.push(entry);
      byId.delete(providerId);
    }
  }
  for (const entry of entries) {
    if (byId.has(entry.providerId)) {
      ranked.push(entry);
      byId.delete(entry.providerId);
    }
  }
  return ranked;
}

export function configuredProviders(entries = []) {
  return entries.filter((entry) => entry && entry.keyStored);
}

/**
 * Decide what happens after the active provider fails.
 *
 * Returns an action of "switch", "prompt" or "stop" with the reason text and,
 * when relevant, the provider to try next.
 */
export function planRecovery({
  failure,
  activeId,
  order = [],
  entries = [],
  cooldowns = {},
  now = Date.now(),
  autoSwitch = true,
}) {
  const classified = classifyFailure(failure);
  const activeEntry = entries.find((entry) => entry.providerId === activeId) || null;

  if (classified.kind === FAILURE_KINDS.REQUEST_ERROR) {
    return {
      action: "stop",
      kind: classified.kind,
      reason: classified.reason,
      message: "The request was refused. Nothing was retried.",
    };
  }

  const usable = rankedProviders(order, entries).filter(
    (entry) => entry.providerId !== activeId && isUsable(entry)
  );
  const totalConfigured = entries.filter((entry) => entry.keyStored).length;

  if (totalConfigured <= 1 || usable.length === 0) {
    return {
      action: "stop",
      kind: classified.kind,
      reason: classified.reason,
      message:
        totalConfigured <= 1
          ? "This is the only model you have configured."
          : "No other configured model can be tried.",
    };
  }

  const warm = usable.filter((entry) => !coolingDown(entry.providerId, cooldowns, now));
  if (warm.length === 0) {
    return {
      action: "stop",
      kind: classified.kind,
      reason: classified.reason,
      message: "Every other configured model is cooling down after a recent failure.",
    };
  }

  const next = warm[0];
  if (!autoSwitch) {
    return {
      action: "prompt",
      kind: classified.kind,
      reason: classified.reason,
      nextId: next.providerId,
      nextEntry: next,
      message: `Switch to ${providerLabel(next)}?`,
    };
  }
  return {
    action: "switch",
    kind: classified.kind,
    reason: classified.reason,
    nextId: next.providerId,
    nextEntry: next,
    previousId: activeId,
    previousEntry: activeEntry,
  };
}

/** Human readable line for the chat log after an automatic or manual switch. */
export function switchMessage(fromProvider, toProvider, reason) {
  const from = providerLabel(fromProvider, "the previous model");
  const to = providerLabel(toProvider, "the next model");
  const suffix = reason ? `: ${reason}` : "";
  return `Switched from ${from} to ${to}${suffix}`;
}

export function failureSummary(failures = []) {
  if (!failures.length) return "No model answered.";
  return failures
    .map((failure) => `${providerLabel(failure.provider, failure.providerId)}: ${failure.reason}`)
    .join(". ");
}

export function shouldCoolDown(kind, reason) {
  if (kind !== FAILURE_KINDS.SWITCH) return false;
  return reason === "rate limit reached" || reason === "quota used up";
}
