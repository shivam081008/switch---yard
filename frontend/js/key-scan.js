/**
 * Local scan for credentials in a draft message.
 *
 * The scanner only reports the kind of match and where it starts. It never
 * returns, stores or logs the matched text, so a key that is pasted by mistake
 * cannot be copied into diagnostics or a log line. The pattern list lives here
 * and the UI reads the translated label from the returned key.
 */

export const KEY_PATTERNS = Object.freeze([
  { type: "openai", labelKey: "scan.type.openai", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g },
  { type: "anthropic", labelKey: "scan.type.anthropic", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: "groq", labelKey: "scan.type.groq", pattern: /\bgsk_[A-Za-z0-9]{20,}/g },
  { type: "google", labelKey: "scan.type.google", pattern: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { type: "openrouter", labelKey: "scan.type.openrouter", pattern: /\bsk-or-v1-[A-Za-z0-9]{20,}/g },
  { type: "xai", labelKey: "scan.type.xai", pattern: /\bxai-[A-Za-z0-9]{20,}/g },
  { type: "cerebras", labelKey: "scan.type.cerebras", pattern: /\bcsk-[A-Za-z0-9]{20,}/g },
  { type: "huggingface", labelKey: "scan.type.huggingface", pattern: /\bhf_[A-Za-z0-9]{20,}/g },
  { type: "github", labelKey: "scan.type.github", pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}/g },
  { type: "slack", labelKey: "scan.type.slack", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { type: "aws", labelKey: "scan.type.aws", pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: "stripe", labelKey: "scan.type.stripe", pattern: /\b[sr]k_live_[A-Za-z0-9]{20,}/g },
  {
    type: "private-key",
    labelKey: "scan.type.privateKey",
    pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g,
  },
  { type: "bearer", labelKey: "scan.type.bearer", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}/g },
]);

/* Tokens that are long and mixed but are ordinary code identifiers, hashes in
   prose, base64 of a word, or a well known placeholder. */
const PLACEHOLDER = /^(?:x{8,}|0{8,}|y{8,}|a{8,}|test{2,}|dummy|example|placeholder|changeme)$/i;
const HEX_ONLY = /^[0-9a-f]{24,}$/i;
const COMMON_WORDS = /^(?:[a-z]+[_-]){2,}[a-z]+$/i;

function shannonEntropy(value) {
  const counts = new Map();
  for (const character of value) counts.set(character, (counts.get(character) || 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

/* A long run of consecutive characters is a pattern, not a random key. */
function hasSequentialRun(token, length = 8) {
  let run = 1;
  for (let index = 1; index < token.length; index += 1) {
    const step = token.charCodeAt(index) - token.charCodeAt(index - 1);
    run = step === 1 || step === -1 ? run + 1 : 1;
    if (run >= length) return true;
  }
  return false;
}

export function looksHighEntropy(token) {
  if (token.length < 32 || token.length > 400) return false;
  if (PLACEHOLDER.test(token)) return false;
  if (HEX_ONLY.test(token)) return false;
  if (COMMON_WORDS.test(token)) return false;
  if (hasSequentialRun(token)) return false;
  const classes = [
    /[a-z]/.test(token),
    /[A-Z]/.test(token),
    /[0-9]/.test(token),
  ].filter(Boolean).length;
  if (classes < 2) return false;
  if (shannonEntropy(token) < 3.5) return false;
  /* Ordinary prose never reaches this length as a single token without a
     separator, and camelCase identifiers lack the digit class. */
  return true;
}

/**
 * Scan text and return matches without the matched value.
 * Each entry is { type, labelKey, start, length }.
 */
export function scanForSecrets(text) {
  const source = String(text == null ? "" : text);
  if (!source.trim()) return [];
  const found = [];
  const taken = [];
  const overlaps = (start, end) => taken.some((range) => start < range.end && end > range.start);
  for (const entry of KEY_PATTERNS) {
    entry.pattern.lastIndex = 0;
    let match = entry.pattern.exec(source);
    while (match) {
      const start = match.index;
      const end = start + match[0].length;
      if (!overlaps(start, end)) {
        found.push({ type: entry.type, labelKey: entry.labelKey, start, length: match[0].length });
        taken.push({ start, end });
      }
      match = entry.pattern.exec(source);
    }
  }
  const candidate = /[A-Za-z0-9_+/=-]{32,}/g;
  let match = candidate.exec(source);
  while (match) {
    const start = match.index;
    const end = start + match[0].length;
    if (!overlaps(start, end) && looksHighEntropy(match[0])) {
      found.push({ type: "high-entropy", labelKey: "scan.type.highEntropy", start, length: match[0].length });
      taken.push({ start, end });
    }
    match = candidate.exec(source);
  }
  return found.sort((left, right) => left.start - right.start);
}

/** Unique match types in reading order, used for the warning text. */
export function scanSummary(matches) {
  const seen = [];
  for (const match of Array.isArray(matches) ? matches : []) {
    if (!seen.includes(match.type)) seen.push(match.type);
  }
  return seen;
}

/** Remove every match from the draft without ever showing the value. */
export function removeMatches(text, matches) {
  const source = String(text == null ? "" : text);
  const list = (Array.isArray(matches) ? matches : []).slice().sort((a, b) => b.start - a.start);
  let next = source;
  for (const match of list) {
    next = next.slice(0, match.start) + next.slice(match.start + match.length);
  }
  return next.replace(/[ \t]{2,}/g, " ").trim();
}
