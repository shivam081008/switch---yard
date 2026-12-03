/**
 * Draft conversion: turn the text in the message box into a clearer prompt.
 *
 * This module never imports the chat store and never submits the form, so a
 * conversion cannot add a message or send one. It only decides when conversion
 * is allowed, walks configured providers when one fails, and swaps the text in
 * the message box with the original kept in memory for Undo.
 */
import {
  classifyFailure,
  failureSummary,
  planRecovery,
  shouldCoolDown,
  startCooldown,
} from "./failover.js";

const SWAP_MS = 200;
const HIGHLIGHT_MS = 700;

export class EnhanceFailure extends Error {
  constructor(message, { failures = [], cooldowns = {}, rejected = [] } = {}) {
    super(message);
    this.name = "EnhanceFailure";
    this.failures = failures;
    this.cooldowns = cooldowns;
    this.rejected = rejected;
  }
}

export function canConvert({ text = "", hasProvider = false, streaming = false, busy = false } = {}) {
  if (!hasProvider || streaming || busy) return false;
  return String(text).trim().length > 0;
}

export function prefersReducedMotion(matchMedia = globalThis.matchMedia) {
  try {
    if (typeof matchMedia !== "function") return false;
    return Boolean(matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (error) {
    return false;
  }
}

function abortedError() {
  const error = new Error("Conversion cancelled.");
  error.name = "AbortError";
  return error;
}

/**
 * Rewrite the draft with the active model, then with the next configured
 * model if the call fails in a switchable way. Returns the rewritten prompt
 * and the cooldowns and rejected providers the attempt produced.
 */
export async function convertDraft({
  entries = [],
  startId = null,
  order = [],
  cooldowns = {},
  cooldownMinutes = 5,
  text,
  request,
  signal = null,
  maxAttempts = 8,
}) {
  const failures = [];
  const rejected = [];
  const tried = new Set();
  let nextCooldowns = { ...cooldowns };
  let activeId = startId || (entries.find((entry) => entry.keyStored) || {}).providerId || null;

  for (let attempt = 0; attempt < maxAttempts && activeId; attempt += 1) {
    if (signal && signal.aborted) throw abortedError();
    const entry = entries.find((item) => item.providerId === activeId);
    if (!entry || tried.has(entry.providerId)) break;
    tried.add(entry.providerId);

    try {
      const prompt = await request(entry, text);
      const rewritten = String(prompt || "").trim();
      if (!rewritten) {
        const empty = new Error("The provider returned an empty prompt.");
        empty.kind = "switch";
        throw empty;
      }
      return { prompt: rewritten, entry, failures, cooldowns: nextCooldowns, rejected };
    } catch (error) {
      if (signal && signal.aborted) throw abortedError();
      const classified = classifyFailure({
        kind: error.kind,
        status: error.status,
        message: error.message,
      });
      failures.push({
        providerId: entry.providerId,
        provider: entry.name,
        reason: classified.reason,
      });
      if (classified.kind === "key_rejected") rejected.push(entry.providerId);
      if (shouldCoolDown(classified.kind, classified.reason)) {
        nextCooldowns = startCooldown(nextCooldowns, entry.providerId, cooldownMinutes);
      }
      const plan = planRecovery({
        failure: { kind: error.kind, status: error.status, message: error.message },
        activeId: entry.providerId,
        order,
        entries,
        cooldowns: nextCooldowns,
        autoSwitch: true,
      });
      if (plan.action !== "switch" || !plan.nextId) break;
      activeId = plan.nextId;
    }
  }

  throw new EnhanceFailure(failureSummary(failures), {
    failures,
    cooldowns: nextCooldowns,
    rejected,
  });
}

/**
 * Owns the message box text: remembers the original draft, swaps in the
 * rewritten prompt with a short cross-fade, and restores the original exactly.
 */
export class DraftConverter {
  constructor(input, { box = null, documentRef = null } = {}) {
    this.input = input;
    this.box = box || (input ? input.closest(".composer-box") : null);
    this.document = documentRef || (input ? input.ownerDocument : null);
    this.original = null;
    this.enhanced = null;
    this.ghost = null;
  }

  get current() {
    return this.input ? this.input.value : "";
  }

  canUndo() {
    return this.original !== null;
  }

  remember(text) {
    this.original = String(text);
    this.enhanced = null;
  }

  swap(text, { animate = true } = {}) {
    if (!this.input) return;
    const before = this.input.value;
    this.enhanced = String(text);
    const canAnimate = Boolean(animate && this.box && this.document);
    if (!canAnimate) {
      this.input.value = this.enhanced;
      this.flash();
      return;
    }

    this.clearGhost();
    const ghost = this.document.createElement("div");
    ghost.className = "composer-ghost";
    ghost.setAttribute("aria-hidden", "true");
    ghost.textContent = before;
    this.box.append(ghost);

    this.input.value = this.enhanced;

    const view = this.document.defaultView || globalThis;
    this.input.style.transition = "none";
    this.input.style.opacity = "0";
    const settle = () => {
      this.input.style.transition = "";
      this.input.style.opacity = "";
      this.clearGhost();
    };
    const start = () => {
      ghost.style.transition = `opacity ${SWAP_MS}ms ease`;
      ghost.style.opacity = "0";
      this.input.style.transition = `opacity ${SWAP_MS}ms ease`;
      this.input.style.opacity = "1";
      view.setTimeout(settle, SWAP_MS + 20);
    };
    this.flash(HIGHLIGHT_MS);
    if (typeof view.requestAnimationFrame === "function") view.requestAnimationFrame(start);
    else start();
  }

  flash(duration = HIGHLIGHT_MS) {
    if (!this.box) return;
    this.box.classList.add("is-highlight");
    const view = this.document ? this.document.defaultView : globalThis;
    view.setTimeout(() => this.box.classList.remove("is-highlight"), duration);
  }

  clearGhost() {
    if (this.ghost && this.ghost.parentNode) this.ghost.parentNode.removeChild(this.ghost);
    this.ghost = null;
    if (this.box) {
      const existing = this.box.querySelector(".composer-ghost");
      if (existing) existing.remove();
    }
  }

  undo() {
    if (this.original === null || !this.input) return false;
    this.input.value = this.original;
    this.original = null;
    this.enhanced = null;
    return true;
  }

  reset() {
    this.original = null;
    this.enhanced = null;
    this.clearGhost();
    if (this.input) {
      this.input.style.transition = "";
      this.input.style.opacity = "";
    }
    if (this.box) this.box.classList.remove("is-highlight");
  }
}
