/**
 * Official pages for creating a key and for billing or usage.
 *
 * Only provider domains are allowed. The list is data so the settings page and
 * the tests read the same source. Unknown providers get no links.
 */

export const PROVIDER_HELP = Object.freeze({
  openai: {
    keyPage: "https://platform.openai.com/api-keys",
    billingPage: "https://platform.openai.com/settings/organization/billing/overview",
    hosts: ["platform.openai.com"],
  },
  anthropic: {
    keyPage: "https://console.anthropic.com/settings/keys",
    billingPage: "https://console.anthropic.com/settings/billing",
    hosts: ["console.anthropic.com"],
  },
  google: {
    keyPage: "https://aistudio.google.com/app/apikey",
    billingPage: "https://console.cloud.google.com/billing",
    hosts: ["aistudio.google.com", "console.cloud.google.com"],
  },
  mistral: {
    keyPage: "https://console.mistral.ai/api-keys",
    billingPage: "https://console.mistral.ai/billing",
    hosts: ["console.mistral.ai"],
  },
  groq: {
    keyPage: "https://console.groq.com/keys",
    billingPage: "https://console.groq.com/settings/billing",
    hosts: ["console.groq.com"],
  },
  openrouter: {
    keyPage: "https://openrouter.ai/keys",
    billingPage: "https://openrouter.ai/settings/credits",
    hosts: ["openrouter.ai"],
  },
  deepseek: {
    keyPage: "https://platform.deepseek.com/api_keys",
    billingPage: "https://platform.deepseek.com/top_up",
    hosts: ["platform.deepseek.com"],
  },
  xai: {
    keyPage: "https://console.x.ai",
    billingPage: "https://console.x.ai",
    hosts: ["console.x.ai"],
  },
  cerebras: {
    keyPage: "https://cloud.cerebras.ai",
    billingPage: "https://cloud.cerebras.ai",
    hosts: ["cloud.cerebras.ai"],
  },
});

export const ERROR_KINDS = Object.freeze(["key", "quota"]);

/**
 * Pick the page for an error. A rejected key links to the key page, a quota or
 * rate limit links to billing.
 */
export function helpForError(providerId, kind) {
  const entry = PROVIDER_HELP[providerId];
  if (!entry) return null;
  if (kind === "key") return { href: entry.keyPage, linkKey: "provider.help.keyPage" };
  if (kind === "quota") return { href: entry.billingPage, linkKey: "provider.help.billingPage" };
  return null;
}

/** Validate every entry: https, a known provider host, no credentials. */
export function validateHelpData(data = PROVIDER_HELP) {
  const problems = [];
  for (const [providerId, entry] of Object.entries(data)) {
    for (const field of ["keyPage", "billingPage"]) {
      const raw = entry[field];
      let url;
      try {
        url = new URL(raw);
      } catch (error) {
        problems.push(`${providerId}.${field} is not a URL`);
        continue;
      }
      if (url.protocol !== "https:") problems.push(`${providerId}.${field} is not https`);
      if (url.username || url.password) problems.push(`${providerId}.${field} has credentials`);
      if (!entry.hosts.includes(url.hostname)) {
        problems.push(`${providerId}.${field} host ${url.hostname} is not listed`);
      }
    }
  }
  return problems;
}
