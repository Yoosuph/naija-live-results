const CACHE_VERSION = "pdp-shell-v3";

const PRECACHE_URLS = [
  "/",
  "/about",
  "/geo/nigeria-states.geojson",
  "/brand/logo.webp",
  "/manifest.webmanifest",
  "/agent.webmanifest",
  // Party logos beside the vote boxes on the result form.
  "/parties/aa.png",
  "/parties/adc.png",
  "/parties/adp.png",
  "/parties/apc.png",
  "/parties/apga.png",
  "/parties/apm.png",
  "/parties/app.png",
  "/parties/lp.png",
  "/parties/ndc.png",
  "/parties/nrm.png",
  "/parties/pdp.png",
  "/parties/prp.png",
  "/parties/sdp.png",
];

// The whole agent app is this one page; it and every script/style it references are
// cached at install so the app (all forms included) works offline after one online visit.
const AGENT_SHELL = "/agent";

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
    pathname.startsWith("/parties/") ||
    pathname.startsWith("/agent-icon/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/agent.webmanifest" ||
    pathname === "/icon" ||
    pathname === "/apple-icon"
  );
}

function isAgentPath(pathname) {
  return pathname === AGENT_SHELL || pathname.startsWith(`${AGENT_SHELL}/`);
}

async function precacheAgentShell(cache) {
  const res = await fetch(AGENT_SHELL, { cache: "no-cache" });
  if (!res.ok) return;
  const html = await res.clone().text();
  await cache.put(AGENT_SHELL, res);
  const assets = new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []);
  await Promise.allSettled(
    [...assets].map((url) =>
      fetch(url).then((assetRes) => (assetRes.ok ? cache.put(url, assetRes) : undefined))
    )
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) =>
        Promise.allSettled([
          ...PRECACHE_URLS.map((url) =>
            fetch(url, { cache: "no-cache" }).then((res) => {
              if (res.ok) return cache.put(url, res);
              return undefined;
            })
          ),
          precacheAgentShell(cache),
        ])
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
    // Network-first for HTML pages. Offline: the cached page, then the agent app shell
    // for any /agent URL, else the "/" shell.
    const agent = isAgentPath(url.pathname);
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        try {
          const res = await fetch(request);
          if (res && res.ok) {
            void cache.put(agent ? AGENT_SHELL : request, res.clone());
          }
          return res;
        } catch {
          const cachedPage = await cache.match(agent ? AGENT_SHELL : request);
          if (cachedPage) return cachedPage;
          const fallback = await cache.match(agent ? AGENT_SHELL : "/");
          if (fallback) return fallback;
          return new Response("Offline – cached shell unavailable", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
      })
    );
  }
});
