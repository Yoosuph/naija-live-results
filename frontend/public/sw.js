const CACHE_VERSION = "nlr-shell-v1";

const PRECACHE_URLS = [
  "/",
  "/2027/presidential",
  "/about",
  "/geo/nigeria-states.geojson",
  "/brand/logo.webp",
  "/manifest.webmanifest",
];

function isNeverCachedPath(pathname) {
  return (
    pathname.startsWith("/admin") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/webpack-hmr")
  );
}

function isStaticOrGeoPath(pathname) {
  return (
    pathname.startsWith("/geo/") ||
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/brand/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/icon" ||
    pathname === "/apple-icon"
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            fetch(url, { cache: "no-cache" }).then((res) => {
              if (res.ok) return cache.put(url, res);
              return undefined;
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isNeverCachedPath(url.pathname)) return;

  if (isStaticOrGeoPath(url.pathname)) {
    // Cache-first with background refresh for GeoJSON boundaries and static shell assets
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((res) => {
            if (res && res.ok) {
              void cache.put(request, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          void networkPromise;
          return cached;
        }
        const net = await networkPromise;
        return net || new Response("Offline asset unavailable", { status: 503 });
      })
    );
    return;
  }

  if (request.mode === "navigate") {
    // Network-first for public HTML pages, falling back to cached page or "/" shell offline
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        try {
          const res = await fetch(request);
          if (res && res.ok) {
            void cache.put(request, res.clone());
          }
          return res;
        } catch {
          const cachedPage = await cache.match(request);
          if (cachedPage) return cachedPage;
          const cachedRoot = await cache.match("/");
          if (cachedRoot) return cachedRoot;
          return new Response("Offline – cached shell unavailable", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
      })
    );
  }
});
