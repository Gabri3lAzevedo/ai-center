/* AI Center v8.2 — Service Worker PWA (Precache Completo Offline + ETag Rápido + Cache-First Assets) */
const CACHE_NAME = "ai-center-shell-v82-1";
const CORE_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/tokens.css",
  "./css/layout.css",
  "./css/components.css",
  "./css/ailab.css",
  "./css/aiintel.css",
  "./css/chats.css",
  "./js/main.js",
  "./js/utils.js",
  "./js/env.js",
  "./js/state.js",
  "./js/prefs.js",
  "./js/ideas.js",
  "./js/chats.js",
  "./js/cloudSync.js",
  "./js/remoteSync.js",
  "./js/offlineCache.js",
  "./js/windowManager.js",
  "./js/modals.js",
  "./js/shortcuts.js",
  "./js/ailab.js",
  "./js/aiIntel.js",
  "./js/providerIcons.js",
  "./js/blueprint.js",
  "./js/brandIcons.js",
  "./js/dragReorder.js",
  "./js/localFsBridge.js",
  "./js/views/sidebarView.js",
  "./js/views/toolsView.js",
  "./js/views/chatsView.js",
  "./js/views/promptsView.js",
  "./js/views/workspacesView.js",
  "./js/views/prefsView.js",
  "./js/views/ailabView.js",
  "./js/views/ailabStage.js",
  "./js/views/aiIntelView.js",
  "./js/views/newsView.js",
  "./js/views/blueprintView.js",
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

  // Logos e ícones estáticos: Cache-First puro (renova automaticamente quando CACHE_NAME muda de versão)
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          return Response.error();
        }
      })
    );
    return;
  }

  // HTML, JS, CSS, JSON: Network-First com cache: "no-cache" (revalidação ETag imediata)
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      try {
        const netRes = await fetch(req.url, { cache: "no-cache", credentials: "same-origin" });
        if (netRes && netRes.ok && netRes.type === "basic") {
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
