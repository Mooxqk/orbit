/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { CacheFirst, NetworkFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { clientsClaim } from "workbox-core";

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// App-Shell für alle Seiten (offline startbar)
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//] }));

// Profilbilder: die Adresse ändert sich mit jedem neuen Bild, also reicht der Cache
registerRoute(
  ({ url, request }) => url.pathname.startsWith("/api/profile/avatar/") && url.searchParams.has("v") && request.method === "GET",
  new CacheFirst({
    cacheName: "orbit-avatars",
    // ohne eigenes Plugin speichert Workbox nur Antworten mit Status 200
    plugins: [new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 90 * 24 * 3600 })],
  }),
);

// Lesende API-Aufrufe: erst Netz, sonst letzter Stand (offline lesbar)
registerRoute(
  ({ url, request }) => url.pathname.startsWith("/api/") && request.method === "GET" && !url.pathname.startsWith("/api/auth") && !url.pathname.includes("/download"),
  new NetworkFirst({
    cacheName: "orbit-api",
    networkTimeoutSeconds: 6,
    plugins: [new ExpirationPlugin({ maxEntries: 120, maxAgeSeconds: 7 * 24 * 3600 })],
  }),
);

interface PushData {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  badge?: number;
}

self.addEventListener("push", (event) => {
  let data: PushData = { title: "Orbit", body: "" };
  try {
    data = event.data?.json() as PushData;
  } catch {
    data = { title: "Orbit", body: event.data?.text() ?? "" };
  }
  const tasks: Promise<unknown>[] = [
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.tag,
      data: { url: data.url ?? "/" },
    }),
  ];
  const nav = self.navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  if (typeof data.badge === "number" && nav.setAppBadge) {
    tasks.push(data.badge > 0 ? nav.setAppBadge(data.badge) : nav.clearAppBadge?.() ?? Promise.resolve());
  }
  event.waitUntil(Promise.all(tasks));
});

// Ziel einer angetippten Mitteilung. Steht zusätzlich im Cache, weil iOS eine Seite im Hintergrund einfriert
// und die Nachricht dann verloren geht: Orbit schaut beim Sichtbarwerden selbst nach (lib/pendingNav.ts).
const NAV_CACHE = "orbit-nav";
const NAV_KEY = "/__orbit-nav";

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data as { url?: string })?.url ?? "/";
  const target = new URL(raw, self.location.origin);
  const path = target.origin === self.location.origin ? `${target.pathname}${target.search}` : "/";
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(NAV_CACHE);
        await cache.put(NAV_KEY, new Response(JSON.stringify({ url: path, at: Date.now() }), { headers: { "content-type": "application/json" } }));
      } catch {
        // ohne Cache bleibt die Nachricht unten
      }
      const all = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })) as WindowClient[];
      const client = all.find((c) => new URL(c.url).origin === self.location.origin);
      if (client) {
        try {
          const focused = (await client.focus()) ?? client;
          focused.postMessage({ type: "navigate", url: path });
          return;
        } catch {
          // focus() klappt nicht immer (z. B. iOS ohne Nutzergeste): dann neues Fenster
        }
      }
      await self.clients.openWindow(path);
    })(),
  );
});
