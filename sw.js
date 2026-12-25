/* AI Center v7.12 — Service Worker PWA (Atualização Rápida via ETag + Fallback Offline) */
const CACHE_NAME = "ai-center-shell-v713";
const CORE_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/tokens.css",
  "./css/layout.css",
  "./css/components.css",
  "./css/ailab.css",
  "./css/chats.css",
  "./assets/favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_SHELL.map(async (url) => {
            const res = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
            if (res && res.ok) await cache.put(url, res);
          })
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
            .filter((k) => k.startsWith("ai-center-") && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/desafios/")) {
    return;
  }

  // Logos e ícones estáticos: Cache-First com revalidação silenciosa em background
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const netPromise = fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        return cached || (await netPromise) || Response.error();
      })
    );
    return;
  }

  // HTML, JS, CSS, JSON: Network-First com cache: "no-cache" (revalida sempre por ETag, ignorando max-age=600 do GitHub Pages)
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const netRes = await fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
        if (netRes && netRes.ok) {
          cache.put(req, netRes.clone());
        }
        return netRes;
      } catch {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === "navigate") {
          const idx = await cache.match("./index.html", { ignoreSearch: true });
          if (idx) return idx;
        }
        return Response.error();
      }
    })
  );
});
