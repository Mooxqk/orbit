// Ziel einer angetippten Mitteilung abholen. Der Service Worker legt es im Cache ab (siehe sw.ts),
// damit es auch ankommt, wenn iOS die Seite eingefroren hatte und die Nachricht verpasst wurde.
import { navigate } from "./router";

const NAV_CACHE = "orbit-nav";
const NAV_KEY = "/__orbit-nav";
/** Älter als das ist kein frischer Tipp auf eine Mitteilung mehr */
const MAX_AGE_MS = 3 * 60_000;

export async function clearPendingNav() {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(NAV_CACHE);
    await cache.delete(NAV_KEY);
  } catch {
    // egal
  }
}

/** Liest das gemerkte Ziel, löscht es und wechselt dorthin. Gibt das Ziel zurück (oder null). */
export async function consumePendingNav(now = Date.now()): Promise<string | null> {
  if (typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(NAV_CACHE);
    const res = await cache.match(NAV_KEY);
    if (!res) return null;
    await cache.delete(NAV_KEY);
    const { url, at } = (await res.json()) as { url?: string; at?: number };
    if (!url || !url.startsWith("/") || typeof at !== "number" || now - at > MAX_AGE_MS) return null;
    if (`${location.pathname}${location.search}` !== url) navigate(url);
    return url;
  } catch {
    return null;
  }
}

export function setupPendingNav() {
  void consumePendingNav();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void consumePendingNav();
  });
  window.addEventListener("focus", () => void consumePendingNav());
}
