/*
 * Switchyard service worker.
 *
 * Static shell only: pages, CSS, modules, fonts and locale files. It never
 * handles /api, so keys and message text never enter a cache. A new version
 * installs in the background and waits for the page to offer a reload.
 */
import { APP_VERSION } from "./js/version.js";

const CACHE = `switchyard-static-${APP_VERSION}`;
const OFFLINE_URL = "/offline";

const SHELL = [
  "/",
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/css/tokens.css",
  "/css/base.css",
  "/css/components.css",
  "/css/pages.css",
  "/js/theme-init.js",
  "/js/display-init.js",
  "/js/version.js",
  "/dist/app.js",
  "/dist/chat.js",
  "/dist/chats.js",
  "/dist/compare.js",
  "/dist/dashboard.js",
  "/dist/images-page.js",
  "/dist/landing.js",
  "/dist/settings.js",
  "/dist/whats-new.js",
  "/locales/en.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => null))
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("switchyard-static-") && name !== CACHE)
          .map((name) => caches.delete(name))
      );
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: "window" });
      for (const client of clients) client.postMessage({ type: "SW_READY", version: APP_VERSION });
    })()
  );
});

function isApi(url) {
  const parsed = new URL(url);
  return parsed.pathname === "/api" || parsed.pathname.startsWith("/api/");
}

function cacheable(url) {
  const parsed = new URL(url);
  if (parsed.origin !== self.location.origin) return false;
  if (isApi(url)) return false;
  const path = parsed.pathname;
  if (path === "/sw.js") return false;
  return (
    path === "/" ||
    path === OFFLINE_URL ||
    path === "/manifest.webmanifest" ||
    path.startsWith("/css/") ||
    path.startsWith("/js/") ||
    path.startsWith("/dist/") ||
    path.startsWith("/assets/") ||
    path.startsWith("/locales/")
  );
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = request.url;
  if (isApi(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          const cache = await caches.open(CACHE);
          cache.put(request, response.clone()).catch(() => null);
          return response;
        } catch (error) {
          const cache = await caches.open(CACHE);
          const cached = await cache.match(request);
          return cached || (await cache.match(OFFLINE_URL)) || new Response("Offline", { status: 503 });
        }
      })()
    );
    return;
  }

  if (!cacheable(url)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) {
        fetch(request)
          .then((response) => {
            if (response && response.ok) cache.put(request, response.clone());
          })
          .catch(() => null);
        return cached;
      }
      try {
        const response = await fetch(request);
        if (response && response.ok) cache.put(request, response.clone());
        return response;
      } catch (error) {
        return new Response("", { status: 504 });
      }
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SW_VERSION") {
    const clients = self.clients.matchAll({ type: "window" });
    clients.then((list) => list.forEach((client) => client.postMessage({ type: "SW_VERSION", version: APP_VERSION })));
  }
});
