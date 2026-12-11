/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { clientsClaim } from "workbox-core";

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// App-Shell für alle Seiten (offline startbar)
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//] }));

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

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string })?.url ?? "/";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of all) {
        if ("focus" in c) {
          await (c as WindowClient).focus();
          (c as WindowClient).postMessage({ type: "navigate", url });
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
