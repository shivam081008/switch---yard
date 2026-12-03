/**
 * Service worker policy, kept in one module so it can be unit tested.
 *
 * The worker caches the app shell, locale files and a small offline page. It
 * never caches API traffic and never reads chat storage, so no key or message
 * can end up in a cache.
 */
import { APP_VERSION } from "./version.js";

export const CACHE_PREFIX = "switchyard-static";
export const CACHE_NAME = `${CACHE_PREFIX}-${APP_VERSION}`;
export const OFFLINE_URL = "/offline";

export function isApiRequest(url) {
  try {
    const parsed = new URL(url, "https://example.invalid");
    return parsed.pathname === "/api" || parsed.pathname.startsWith("/api/");
  } catch (error) {
    return true;
  }
}

/** Navigation requests are network first, falling back to the offline page. */
export function isNavigationRequest(request) {
  return Boolean(request && request.mode === "navigate");
}

const CACHEABLE_PREFIXES = ["/css/", "/js/", "/assets/", "/locales/"];

export function isCacheable(url) {
  let parsed;
  try {
    parsed = new URL(url, "https://example.invalid");
  } catch (error) {
    return false;
  }
  if (/^https?:/i.test(String(url))) {
    const here = typeof location === "undefined" ? "" : location.origin;
    if (!here || parsed.origin !== here) return false;
  }
  const path = parsed.pathname;
  if (isApiRequest(path)) return false;
  if (path === "/" || path === "/offline" || path === "/manifest.webmanifest") return true;
  return CACHEABLE_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    ["/sw.js", "/favicon.ico"].includes(path);
}

export function isStale(cachedVersion, currentVersion = APP_VERSION) {
  return String(cachedVersion || "") !== String(currentVersion || "");
}

export function cacheNameFor(version = APP_VERSION) {
  return `${CACHE_PREFIX}-${String(version || "dev")}`;
}

/** Only offer the reload notice when a stream is not running. */
export function canOfferReload({ waiting, streaming }) {
  return Boolean(waiting) && !streaming;
}

export function installState(event) {
  return event && event.prompt ? "available" : "unavailable";
}
