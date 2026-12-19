// Service Worker for Three Things
// Caches external libraries and app assets

const CACHE_NAME = "three-things-v19";

// External libraries to cache
const EXTERNAL_LIBS = [
  "https://esm.sh/nostr-tools@2.7.2/pure",
  "https://esm.sh/nostr-tools@2.7.2/nip19",
  "https://esm.sh/nostr-tools@2.7.2/nip44",
  "https://esm.sh/nostr-tools@2.7.2/nip46",
  "https://esm.sh/applesauce-relay@4.0.0?bundle",
  "https://esm.sh/applesauce-core@4.0.0/helpers?bundle",
  "https://esm.sh/rxjs@7.8.1?bundle",
  "https://esm.sh/qrcode@1.5.3",
  // Dexie for IndexedDB
  "https://esm.sh/dexie@4.0.11",
  // Alpine.js for reactive UI
  "https://esm.sh/alpinejs@3.14.8",
];

// HTML page routes - NEVER cache these (they contain session state)
const HTML_ROUTES = ["/", "/daily", "/timers", "/measures", "/results"];

// Check if a path is an HTML route (including /daily/:date pattern)
function isHtmlRoute(pathname) {
  if (HTML_ROUTES.includes(pathname)) return true;
  // Match /daily/YYYY-MM-DD pattern
  if (/^\/daily\/\d{4}-\d{2}-\d{2}$/.test(pathname)) return true;
  return false;
}

// Local assets to cache (JS, CSS, images - NOT HTML pages)
const LOCAL_ASSETS = [
  "/app.js",
  "/app.css",
  "/auth.js",
  "/avatar.js",
  "/constants.js",
  "/credits.js",
  "/crypto.js",
  "/db.js",
  "/dom.js",
  "/entries.js",
  "/entryCrypto.js",
  "/nostr.js",
  "/pin.js",
  "/pullRefresh.js",
  "/sse.js",
  "/state.js",
  "/stores.js",
  "/tabs.js",
  "/timers.js",
  "/tracker.js",
  "/measures.js",
  "/results.js",
  "/charts.js",
  "/ui.js",
  "/favicon.png",
  "/manifest.webmanifest",
];

// Install - cache all assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache local assets
      await cache.addAll(LOCAL_ASSETS);

      // Cache external libs (don't fail install if one fails)
      for (const url of EXTERNAL_LIBS) {
        try {
          const response = await fetch(url, { mode: "cors" });
          if (response.ok) {
            await cache.put(url, response);
          }
        } catch (err) {
          console.warn("Failed to cache:", url, err);
        }
      }
    })
  );
  // Activate immediately
  self.skipWaiting();
});

// Activate - clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  // Take control immediately
  self.clients.claim();
});

// Known image hosts for profile pictures
const IMAGE_HOSTS = [
  "robohash.org",
  "nostr.build",
  "imgur.com",
  "i.imgur.com",
  "cdn.nostr.build",
  "image.nostr.build",
  "void.cat",
  "pbs.twimg.com",
  "avatars.githubusercontent.com",
  "pfp.nostr.build",
  "primal.b-cdn.net",
  "media.tenor.com",
  "i.nostr.build",
];

// Check if URL is an image
function isImageRequest(url) {
  const ext = url.pathname.split(".").pop()?.toLowerCase();
  const imageExts = ["jpg", "jpeg", "png", "gif", "webp", "svg", "ico"];
  return imageExts.includes(ext) || IMAGE_HOSTS.some((host) => url.hostname.includes(host));
}

// Fetch - serve from cache, fallback to network
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // For HTML page routes, ALWAYS use network (they contain session state)
  if (isHtmlRoute(url.pathname)) {
    return;
  }

  // For API calls (entries, auth, credits, tracking, sync), always use network
  if (
    url.pathname.startsWith("/entries") ||
    url.pathname.startsWith("/auth") ||
    url.pathname.startsWith("/api") ||
    url.pathname.startsWith("/tracking") ||
    url.pathname.startsWith("/events") ||
    url.pathname.startsWith("/sync")
  ) {
    return;
  }

  // For esm.sh requests, use cache-first strategy
  if (url.hostname === "esm.sh") {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          // Cache successful responses
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // For profile images, use cache-first with network fallback
  if (isImageRequest(url) && url.origin !== self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request, { mode: "cors", credentials: "omit" })
          .then((response) => {
            if (response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            }
            return response;
          })
          .catch(() => {
            // Return placeholder on network failure
            return new Response("", { status: 404 });
          });
      })
    );
    return;
  }

  // For local assets, use stale-while-revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const fetchPromise = fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
        return cached || fetchPromise;
      })
    );
  }
});
