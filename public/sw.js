/**
 * ORGANUM service worker (PWA, ROADMAP 0.4).
 *
 * Deliberately hand-written instead of Workbox/vite-plugin-pwa: the app
 * needs exactly two things (offline shell + cache-first hashed assets), and
 * the plugin's dependency tree carried moderate glob/minimatch advisories
 * for functionality we would not use. Zero dependencies here.
 *
 * Injected at build time by `scripts/build-sw.mjs`: VERSION (build id) and
 * PRECACHE (list of build output files to cache).
 */

const VERSION = "__ORGANUM_VERSION__";
const PRECACHE = "__ORGANUM_PRECACHE__";
/** Precache buckets are per build, so a deploy never mixes two versions. */
const CACHE_NAME = `organum-${VERSION}`;
const SHELL = "./index.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // `reload` bypasses the HTTP cache: a stale shell must never be
      // precached as "the new version".
      await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("organum-") && name !== CACHE_NAME)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Only our own origin: never proxy third-party or app-specific schemes.
  if (url.origin !== self.location.origin) return;

  // Navigations: network first (a fresh deploy wins), offline falls back to
  // the precached shell. The app keeps its graph in localStorage, so the
  // patch survives a reload with no network.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(CACHE_NAME);
          cache.put(SHELL, fresh.clone());
          return fresh;
        } catch {
          const cache = await caches.open(CACHE_NAME);
          const cached = (await cache.match(SHELL)) ?? (await cache.match("./"));
          return (
            cached ??
            new Response("<h1>ORGANUM</h1><p>Офлайн, оболочка не найдена.</p>", {
              status: 503,
              headers: { "content-type": "text/html; charset=utf-8" },
            })
          );
        }
      })(),
    );
    return;
  }

  // Hashed assets and icons: cache first, they are immutable per build.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: false });
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type === "basic") cache.put(request, response.clone());
      return response;
    })(),
  );
});
