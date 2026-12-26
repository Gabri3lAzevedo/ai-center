/* AI Center v8.6 — Service Worker PWA (Instalação Atómica de Módulos Críticos + ETag + Cache-First Assets) */
const CACHE_NAME = "ai-center-shell-v86-1";
const CRITICAL_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/tokens.css",
  "./css/layout.css",
  "./css/components.css",
  "./css/ailab.css",
  "./css/aiintel.css",
  "./css/timeline.css",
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
  "./js/views/ideasTimeline.js",
  "./js/views/newsView.js",
  "./js/views/blueprintView.js",
];

const OPTIONAL_ASSETS = [
  "./assets/favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          CRITICAL_SHELL.map(async (url) => {
            const res = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
            if (!res || !res.ok || res.type !== "basic") {
              throw new Error(`Falha ao precachear módulo crítico: ${url}`);
            }
            await cache.put(url, res);
          })
        );
        await Promise.allSettled(
          OPTIONAL_ASSETS.map(async (url) => {
            const res = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
            if (res && res.ok && res.type === "basic") await cache.put(url, res);
          })
        );
      })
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

  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && res.ok && res.type === "basic") cache.put(req, res.clone());
          return res;
        } catch {
          return Response.error();
        }
      })
    );
    return;
  }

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
